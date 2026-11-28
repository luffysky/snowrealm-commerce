'use server';

import { headers } from 'next/headers';
import { submitterHash } from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { submitSurvey, withdrawSurvey } from '@sr/market-radar';
import { getDb } from '@/lib/db.ts';

export type SurveyState =
  | { status: 'idle' }
  | { status: 'sent'; code: string }
  | { status: 'error'; message: string; errors?: Array<{ path: string; message: string }> };
export type WithdrawState = { status: 'idle' } | { status: 'done' } | { status: 'error'; message: string };

function salt(): string {
  const s = process.env.RESEARCH_SALT ?? process.env.COMMENT_SALT;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === 'production') throw new ProblemError('unavailable', 'research is not configured');
  return 'dev-only-research-salt';
}

async function sameSite() {
  const h = await headers();
  const origin = h.get('origin');
  const host = h.get('host');
  if (origin && host && new URL(origin).host !== host) throw new ProblemError('forbidden', '請從本站送出');
  return h;
}

/** Anonymous survey answer. Only a daily-rotating, salted key is kept for one-answer-per-person; no IP. */
export async function submitSurveyAction(_prev: SurveyState, form: FormData): Promise<SurveyState> {
  try {
    const h = await sameSite();
    if (String(form.get('website') ?? '')) return { status: 'sent', code: '-----' }; // honeypot
    const key = String(form.get('key') ?? '');
    const answers: Record<string, unknown> = {};
    for (const k of new Set(form.keys())) {
      if (!/^[a-z]\d{1,2}$/.test(k)) continue; // question ids only
      const all = form.getAll(k).map(String);
      answers[k] = all.length > 1 ? all : all[0];
    }
    const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'local';
    const r = await withPublic(await getDb(), (q) => submitSurvey(q, {
      key, answers, adult: form.get('adult') === 'on', consent: form.get('consent') === 'on', consentVersion: String(form.get('consent_version') ?? ''),
      submitter: submitterHash(`${key}|${ip}`, salt()),
    }));
    return { status: 'sent', code: r.withdraw_code };
  } catch (e) {
    if (e instanceof ProblemError) return { status: 'error', message: e.message, ...(e.errors ? { errors: e.errors } : {}) };
    console.error(e);
    return { status: 'error', message: '送出失敗，請稍後再試。' };
  }
}

export async function withdrawAction(_prev: WithdrawState, form: FormData): Promise<WithdrawState> {
  try {
    await sameSite();
    const ok = await withPublic(await getDb(), (q) => withdrawSurvey(q, String(form.get('code') ?? '')));
    return ok ? { status: 'done' } : { status: 'error', message: '找不到這組代碼，或已經撤回過了。' };
  } catch (e) {
    return { status: 'error', message: e instanceof ProblemError ? e.message : '操作失敗' };
  }
}

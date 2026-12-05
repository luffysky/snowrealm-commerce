import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { STEP_UP_MAX_AGE_MS } from '@sr/privacy';
import { emailStepUp } from '@sr/db';
import { getDb } from './db.ts';
import { AUTH_COOKIE, emailAuthConfigured } from './email-auth.ts';
import { devAuthEnabled } from './session.ts';

/**
 * Step-up proof for sensitive self-service actions (account deletion). A short-lived HMAC cookie bound
 * to the user id. In production this is issued after an OIDC re-login (prompt=login / max_age=0),
 * which is BLOCKED until SnowRealm Identity is connected (SR-002) — so deletion fails closed there.
 */
export const STEPUP_COOKIE = 'sr_stepup';

function secret(): string | null {
  const s = process.env.STEPUP_SECRET;
  if (s && s.length >= 32) return s;
  return devAuthEnabled() ? 'dev-only-step-up-secret-not-for-production' : null;
}
const sign = (key: string, payload: string) => createHmac('sha256', key).update(payload).digest('base64url');

export function stepUpAvailable(): boolean {
  return devAuthEnabled() || emailAuthConfigured();
}

export async function issueStepUp(userId: string, now = Date.now()): Promise<void> {
  const key = secret();
  if (!key || !devAuthEnabled()) throw new Error('step-up is not available');
  const payload = `${userId}.${now}`;
  (await cookies()).set(STEPUP_COOKIE, `${payload}.${sign(key, payload)}`, {
    httpOnly: true, sameSite: 'strict', path: '/', maxAge: Math.floor(STEP_UP_MAX_AGE_MS / 1000), secure: process.env.NODE_ENV === 'production',
  });
}

/** Returns when the step-up happened, if the cookie is valid for this user and recent enough. */
export async function readStepUp(userId: string, now = Date.now()): Promise<Date | null> {
  if (!devAuthEnabled()) {
    const token = (await cookies()).get(AUTH_COOKIE)?.value;
    return token && emailAuthConfigured() ? emailStepUp(await getDb(),token,userId,process.env.AUTH_SESSION_SECRET!) : null;
  }
  const key = secret();
  const raw = (await cookies()).get(STEPUP_COOKIE)?.value;
  if (!key || !raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const [uid, ts, mac] = parts as [string, string, string];
  const expected = Buffer.from(sign(key, `${uid}.${ts}`));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const at = Number(ts);
  if (uid !== userId || !Number.isFinite(at) || now - at > STEP_UP_MAX_AGE_MS || at > now + 60_000) return null;
  return new Date(at);
}

export async function clearStepUp(): Promise<void> {
  (await cookies()).delete(STEPUP_COOKIE);
}

export async function consumeStepUp(userId:string):Promise<Date|null> {
  if(devAuthEnabled()) { const at=await readStepUp(userId); if(at) await clearStepUp(); return at; }
  const token=(await cookies()).get(AUTH_COOKIE)?.value;
  return token && emailAuthConfigured() ? emailStepUp(await getDb(),token,userId,process.env.AUTH_SESSION_SECRET!,true) : null;
}

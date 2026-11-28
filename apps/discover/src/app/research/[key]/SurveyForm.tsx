'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { CheckCircle2, Copy } from 'lucide-react';
import type { Question } from '@sr/market-radar';
import { submitSurveyAction, type SurveyState } from '../actions.ts';

const SECTION: Record<string, string> = { need: '你的需求', willingness: '付費意願', profile: '購物習慣' };

export function SurveyForm({ surveyKey, consentVersion, consentText, questions }: { surveyKey: string; consentVersion: string; consentText: string; questions: Question[] }) {
  const [state, action, pending] = useActionState<SurveyState, FormData>(submitSurveyAction, { status: 'idle' });
  if (state.status === 'sent') {
    return (
      <div className="panel box stack" role="status">
        <p className="notice ok" style={{ margin: 0 }}><CheckCircle2 size={16} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-3px' }} /> 謝謝你的作答！</p>
        <p>如果之後想撤回，請保存這組代碼（只會顯示這一次）：</p>
        <p className="withdraw-code"><code>{state.code}</code>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => navigator.clipboard?.writeText(state.code)}><Copy size={14} aria-hidden="true" />複製</button></p>
        <p className="small muted">到 <Link href="/research/withdraw"><u>撤回作答</u></Link> 輸入代碼即可，你的答案會被刪除，也會從統計中移除。</p>
      </div>
    );
  }
  const err = (id: string) => (state.status === 'error' ? state.errors?.find((e) => e.path === id)?.message : undefined);
  const sections = ['need', 'willingness', 'profile'].filter((s) => questions.some((q) => q.section === s));
  return (
    <form action={action} className="stack survey-form">
      <input type="hidden" name="key" value={surveyKey} />
      <input type="hidden" name="consent_version" value={consentVersion} />
      <div className="hp" aria-hidden="true"><label>網站<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      {sections.map((sec) => (
        <fieldset key={sec} className="panel box survey-section">
          <legend>{SECTION[sec]}</legend>
          {questions.filter((q) => q.section === sec).map((q) => (
            <div key={q.id} className="survey-q" role="group" aria-labelledby={`${q.id}-l`}>
              <p id={`${q.id}-l`} className="survey-label">{q.label}<span className="tiny muted">（可略過）</span></p>
              {(q.type === 'single' || q.type === 'multi') && (
                <div className="survey-options">
                  {q.options.map((o) => (
                    <label key={o} className="chip-choice"><input type={q.type === 'single' ? 'radio' : 'checkbox'} name={q.id} value={o} />{o}</label>
                  ))}
                </div>
              )}
              {q.type === 'scale' && (
                <div className="survey-scale">
                  <span className="tiny muted">{q.low}</span>
                  {Array.from({ length: q.max - q.min + 1 }, (_, i) => q.min + i).map((n) => (
                    <label key={n} className="chip-choice"><input type="radio" name={q.id} value={n} aria-label={`${n} 分`} />{n}</label>
                  ))}
                  <span className="tiny muted">{q.high}</span>
                </div>
              )}
              {q.type === 'text' && <textarea name={q.id} rows={3} maxLength={500} aria-labelledby={`${q.id}-l`} placeholder="Email、電話等會自動移除" />}
              {err(q.id) && <span className="field-err">{err(q.id)}</span>}
            </div>
          ))}
        </fieldset>
      ))}
      <div className="panel box stack" style={{ gap: 8 }}>
        <p className="small">{consentText}</p>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" name="adult" required />我已年滿 18 歲</label>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" name="consent" required />我已閱讀並同意以上研究說明</label>
      </div>
      {state.status === 'error' && <p className="notice err" role="alert">{state.message}</p>}
      <div><button className="btn btn-ink" type="submit" disabled={pending}>{pending ? '送出中…' : '送出問卷'}</button></div>
    </form>
  );
}

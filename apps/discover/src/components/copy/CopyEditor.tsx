'use client';

import { useState, useTransition } from 'react';
import { Sparkles } from 'lucide-react';
import { AI_OPS, PLATFORMS, TONES, type AiOp, type PlatformId, type Tone } from '@sr/copy/catalog';
import type { AiResult } from '@sr/copy';
import { aiAssist, copyAction } from '@/app/admin/copy/actions.ts';

const TOOLBAR: AiOp[] = ['continue', 'rewrite', 'expand', 'shorten', 'titles', 'hashtags', 'cta', 'ideas', 'outline'];

/**
 * Copy editor (Markdown). Saving is a plain form (works without JavaScript); every save is a new version.
 * The AI buttons need JavaScript: the result is shown for review and only enters the text when the writer applies it.
 */
export function CopyEditor({ workspace, id, version, title, body, platform, modelReady }: {
  workspace: string; id: string; version: number; title: string; body: string; platform: PlatformId | null; modelReady: boolean;
}) {
  const [text, setText] = useState(body);
  const [name, setName] = useState(title);
  const [origin, setOrigin] = useState<{ origin: string; provider: string }>({ origin: 'human', provider: '' });
  const [result, setResult] = useState<AiResult | null>(null);
  const [error, setError] = useState('');
  const [tone, setTone] = useState<Tone>('casual');
  const [instruction, setInstruction] = useState('');
  const [pending, start] = useTransition();
  const dirty = text !== body || name !== title;

  const run = (op: AiOp) => start(async () => {
    setError('');
    const r = await aiAssist(workspace, { op, draftId: id, body: text, topic: name, instruction: instruction || undefined, tone: op === 'tone' ? tone : undefined, platform: platform ?? undefined });
    if (r.ok) setResult(r.result); else { setResult(null); setError(r.error); }
  });
  const apply = (how: 'replace' | 'append') => {
    if (!result) return;
    setText(how === 'replace' ? result.text : `${text.trimEnd()}\n\n${result.text.trim()}`);
    setOrigin({ origin: `ai:${result.op}`, provider: result.provider });
    setResult(null);
  };

  return (
    <div className="copy-editor">
      <form action={copyAction} className="stack">
        <input type="hidden" name="op" value="save" /><input type="hidden" name="workspace" value={workspace} />
        <input type="hidden" name="id" value={id} /><input type="hidden" name="base" value={version} />
        <input type="hidden" name="origin" value={origin.origin} /><input type="hidden" name="provider" value={origin.provider} />
        <label className="stack" style={{ gap: 4 }}><b className="small">標題</b>
          <input name="title" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required /></label>
        <label className="stack" style={{ gap: 4 }}>
          <b className="small">內容（Markdown：<code>## 小標</code>、<code>- 清單</code>、<code>**粗體**</code>）</b>
          <textarea name="body" value={text} onChange={(e) => setText(e.target.value)} rows={18} className="copy-textarea" spellCheck={false} />
        </label>
        <div className="row spread" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="tiny muted">{Array.from(text).length} 字{platform ? ` / ${PLATFORMS[platform].max}（${PLATFORMS[platform].label}）` : ''}・目前 v{version}{dirty ? '・有未儲存的變更' : ''}</span>
          <button className="btn btn-ink btn-sm" type="submit">儲存為新版本</button>
        </div>
      </form>

      <section className="panel box copy-ai" aria-labelledby="ai-h">
        <h2 id="ai-h" className="small" style={{ margin: 0 }}><Sparkles size={16} aria-hidden="true" /> AI 輔助
          <span className="tiny muted" style={{ fontWeight: 400 }}>{modelReady ? '（AI 模型，會使用點數）' : '（規則式：免費、不需要網路；接上 AI Gateway 金鑰後改用模型）'}</span></h2>
        <label className="stack" style={{ gap: 4 }}><span className="tiny muted">補充指示（選填，例如：給學生族群、強調輕巧）</span>
          <input value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={500} /></label>
        <div className="copy-ai-tools">
          {TOOLBAR.map((op) => <button key={op} type="button" className="btn btn-outline btn-sm" disabled={pending} onClick={() => run(op)}>{AI_OPS[op].label}</button>)}
          <span className="copy-tone">
            <select aria-label="語氣" value={tone} onChange={(e) => setTone(e.target.value as Tone)}>{Object.entries(TONES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <button type="button" className="btn btn-outline btn-sm" disabled={pending} onClick={() => run('tone')}>{AI_OPS.tone.label}</button>
          </span>
        </div>
        <p className="tiny muted" style={{ margin: 0 }}>AI 只會產生草稿，不會自動儲存或發布；數字與規格只能來自知識庫和商品資料，沒有的會標「待補」。</p>
        <div aria-live="polite">
          {pending && <p className="small muted">處理中…</p>}
          {error && <p className="notice err small" role="alert">{error}</p>}
          {result && (
            <div className="copy-result">
              <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
                <b>{AI_OPS[result.op].label}</b>
                <span className="tiny muted">{result.provider === 'rules' ? '規則式' : result.provider}・{result.points} 點</span>
              </div>
              <pre className="copy-result-text">{result.text}</pre>
              {result.notes.map((n) => <p key={n} className="tiny muted" style={{ margin: 0 }}>{n}</p>)}
              {result.warnings.map((w) => <p key={w} className="tiny" style={{ margin: 0, color: 'var(--danger)' }}>{w}</p>)}
              <div className="mod-actions">
                {result.mode === 'replace' && <button type="button" className="btn btn-ink btn-sm" onClick={() => apply('replace')}>取代內容</button>}
                {result.mode !== 'replace' && <button type="button" className="btn btn-ink btn-sm" onClick={() => apply('append')}>{result.mode === 'append' ? '接在後面' : '插入到最後'}</button>}
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setResult(null)}>捨棄</button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

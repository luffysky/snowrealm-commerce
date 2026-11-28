'use client';

import { useMemo, useState, useTransition } from 'react';
import { AlertTriangle, Bot, CheckCircle2, CircleHelp, Globe, ListChecks, Plus, Save, Send, Sparkles, Trash2, Undo2, Wand2 } from 'lucide-react';
import { checkSeo, displayWidth, score, type SeoFields } from '@sr/seo/fields';
import { aiDraftAction, publishSeoAction, saveSeoAction } from '../actions.ts';

interface Props {
  type: string; resKey: string; label: string; path: string; siteUrl: string;
  initial: SeoFields; version: number; published: boolean; hasUnpublished: boolean;
  defaults: { title: string; description: string };
  canPublish: boolean; aiModel: string | null; aiUsed: number; aiLimit: number;
  sourceFacts: Array<{ text: string; source: string }>;
}

type Msg = { kind: 'ok' | 'err' | 'ai'; text: string; list?: string[] } | null;

export function SeoEditor(p: Props) {
  const [f, setF] = useState<SeoFields>(p.initial);
  const [version, setVersion] = useState(p.version);
  const [published, setPublished] = useState(p.published);
  const [dirty, setDirty] = useState(false);
  const [unpublished, setUnpublished] = useState(p.hasUnpublished);
  const [aiProvider, setAiProvider] = useState<string | null>(null);
  const [aiUsed, setAiUsed] = useState(p.aiUsed);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();

  const checks = useMemo(() => checkSeo(f), [f]);
  const s = score(checks);
  const set = <K extends keyof SeoFields>(k: K, v: SeoFields[K]) => { setF((x) => ({ ...x, [k]: v })); setDirty(true); };

  const generate = (prefer: 'auto' | 'rules') => start(async () => {
    setMsg(null);
    const r = await aiDraftAction(p.type, p.resKey, prefer);
    if (!r.ok) { setMsg({ kind: 'err', text: r.message }); return; }
    setF({ ...r.fields, canonical_path: f.canonical_path, noindex: f.noindex });
    setAiProvider(r.provider);
    setAiUsed(r.used);
    setDirty(true);
    setMsg({ kind: 'ai', text: `${r.provider === 'rules' ? '規則式草稿' : `AI 草稿（${r.provider.replace('gateway:', '')}）`}已填入，尚未儲存。請逐項檢查後再儲存與發布。`,
      list: r.warnings.length ? r.warnings : undefined });
  });

  const save = () => start(async () => {
    const r = await saveSeoAction(p.type, p.resKey, version, f, aiProvider);
    if (!r.ok) { setMsg({ kind: 'err', text: r.message, list: r.errors?.map((e) => `${e.path}：${e.message}`) }); return; }
    setVersion(r.version); setDirty(false); setUnpublished(true);
    setMsg({ kind: 'ok', text: `已儲存草稿 v${r.version}。公開頁面仍是${published ? '上一個已發布版本' : '預設內容'}，發布後才會更新。` });
  });

  const publish = (un = false) => start(async () => {
    const r = await publishSeoAction(p.type, p.resKey, version, un);
    if (!r.ok) { setMsg({ kind: 'err', text: r.message }); return; }
    setPublished(!un); setUnpublished(un);
    setMsg({ kind: 'ok', text: un ? '已取消發布，頁面改用預設 SEO。' : `已發布 v${version}，公開頁面已更新。` });
  });

  const title = f.meta_title || p.defaults.title;
  const desc = f.meta_description || p.defaults.description;
  const url = `${p.siteUrl.replace(/^https?:\/\//, '')}${f.canonical_path || p.path}`;

  return (
    <div className="seo-editor">
      <div className="seo-main stack">
        {/* AI assist */}
        <section className="panel box seo-ai">
          <div className="row spread">
            <h2><Bot size={20} aria-hidden="true" />AI 輔助生成</h2>
            <span className="tiny muted">{p.aiModel ? `模型：${p.aiModel}・本月 ${aiUsed}/${p.aiLimit} 次` : '未設定 AI Gateway，使用規則式草稿（免費、離線）'}</span>
          </div>
          <p className="small muted">只根據右側「來源事實」產生標題、描述、重點摘要與問答。結果只會填入表單，不會自動儲存或發布；不在來源中的數字會被標出。</p>
          <div className="row">
            <button type="button" className="btn btn-gold" disabled={pending} onClick={() => generate('auto')}>
              <Sparkles size={16} aria-hidden="true" />{pending ? '生成中…' : p.aiModel ? '用 AI 生成草稿' : '生成草稿'}
            </button>
            {p.aiModel && <button type="button" className="btn btn-outline btn-sm" disabled={pending} onClick={() => generate('rules')}><Wand2 size={15} aria-hidden="true" />改用規則式草稿</button>}
          </div>
        </section>

        {msg && (
          <div className={`notice ${msg.kind === 'err' ? 'err' : msg.kind === 'ok' ? 'ok' : ''}`} role={msg.kind === 'err' ? 'alert' : 'status'}>
            {msg.text}
            {msg.list && <ul className="small" style={{ margin: '6px 0 0' }}>{msg.list.map((w) => <li key={w}><AlertTriangle size={13} style={{ display: 'inline', verticalAlign: '-2px' }} /> {w}</li>)}</ul>}
          </div>
        )}

        {/* SEO */}
        <section className="panel box stack">
          <h2><Globe size={20} aria-hidden="true" />SEO・搜尋結果</h2>
          <label>標題（建議 ≤ 60 字寬，目前 {displayWidth(f.meta_title)}）
            <input value={f.meta_title} maxLength={70} placeholder={p.defaults.title} onChange={(e) => set('meta_title', e.target.value)} />
          </label>
          <label>描述（建議 80–160 字寬，目前 {displayWidth(f.meta_description)}）
            <textarea rows={3} value={f.meta_description} maxLength={200} placeholder={p.defaults.description} onChange={(e) => set('meta_description', e.target.value)} />
          </label>
          <div className="form-grid">
            <label>Canonical 路徑（留空使用預設 {p.path}）
              <input value={f.canonical_path ?? ''} placeholder={p.path} onChange={(e) => set('canonical_path', e.target.value || null)} />
            </label>
            <label className="check-row"><input type="checkbox" checked={f.noindex} onChange={(e) => set('noindex', e.target.checked)} />不讓搜尋引擎收錄（noindex）</label>
          </div>
        </section>

        {/* GEO */}
        <section className="panel box stack">
          <h2><Sparkles size={20} aria-hidden="true" />GEO・重點摘要與事實</h2>
          <label>重點摘要（2–3 句，直接回答「這是什麼、多少錢、適合誰」；會顯示在頁面上）
            <textarea rows={4} value={f.answer_summary} maxLength={400} onChange={(e) => set('answer_summary', e.target.value)} />
          </label>
          <div className="stack" style={{ gap: 8 }}>
            <span className="small muted">重點事實（每條附來源）</span>
            {f.key_facts.map((k, i) => (
              <div key={i} className="pair">
                <input aria-label={`事實 ${i + 1}`} value={k.text} maxLength={160} onChange={(e) => set('key_facts', f.key_facts.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                <input aria-label={`事實 ${i + 1} 來源`} className="src" value={k.source ?? ''} maxLength={80} placeholder="來源" onChange={(e) => set('key_facts', f.key_facts.map((x, j) => (j === i ? { ...x, source: e.target.value || undefined } : x)))} />
                <button type="button" className="icon-btn" aria-label="刪除" onClick={() => set('key_facts', f.key_facts.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
              </div>
            ))}
            {f.key_facts.length < 10 && <button type="button" className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => set('key_facts', [...f.key_facts, { text: '', source: '' }])}><Plus size={14} />新增事實</button>}
          </div>
        </section>

        {/* AEO */}
        <section className="panel box stack">
          <h2><CircleHelp size={20} aria-hidden="true" />AEO・常見問答</h2>
          <p className="tiny muted">會顯示在頁面上，並輸出相同內容的 FAQPage 結構化資料。回答開頭先給結論。</p>
          {f.faqs.map((x, i) => (
            <div key={i} className="faq-edit">
              <div className="row spread"><b className="small">Q{i + 1}</b><button type="button" className="icon-btn" aria-label="刪除問答" onClick={() => set('faqs', f.faqs.filter((_, j) => j !== i))}><Trash2 size={15} /></button></div>
              <input aria-label={`問題 ${i + 1}`} value={x.q} maxLength={120} placeholder="問題" onChange={(e) => set('faqs', f.faqs.map((y, j) => (j === i ? { ...y, q: e.target.value } : y)))} />
              <textarea aria-label={`回答 ${i + 1}`} rows={3} value={x.a} maxLength={500} placeholder="回答" onChange={(e) => set('faqs', f.faqs.map((y, j) => (j === i ? { ...y, a: e.target.value } : y)))} />
            </div>
          ))}
          {f.faqs.length < 10 && <button type="button" className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => set('faqs', [...f.faqs, { q: '', a: '' }])}><Plus size={14} />新增問答</button>}
        </section>

        <div className="seo-actions panel">
          <span className="small">
            {dirty ? <b style={{ color: 'var(--warn)' }}>有未儲存的變更</b> : unpublished ? '已儲存，尚未發布' : published ? '已發布，與公開版本一致' : '尚未建立'}
            <span className="muted">・草稿 v{version}{published ? '・已發布' : ''}</span>
          </span>
          <div className="row">
            <button type="button" className="btn btn-outline" disabled={pending || !dirty} onClick={save}><Save size={16} />儲存草稿</button>
            {p.canPublish && <button type="button" className="btn btn-ink" disabled={pending || dirty || version === 0 || !unpublished} onClick={() => publish(false)}><Send size={16} />發布</button>}
            {p.canPublish && published && <button type="button" className="btn btn-outline btn-sm" disabled={pending} onClick={() => publish(true)}><Undo2 size={15} />取消發布</button>}
          </div>
        </div>
      </div>

      <aside className="seo-side stack">
        <section className="panel box">
          <h2>搜尋結果預覽</h2>
          <div className="serp">
            <span className="serp-url">{url}</span>
            <span className="serp-title">{title}</span>
            <span className="serp-desc">{desc}</span>
          </div>
        </section>
        <section className="panel box">
          <h2>AI 答案引擎預覽</h2>
          <div className="ai-answer">
            <Sparkles size={16} aria-hidden="true" />
            <p>{f.answer_summary || <span className="muted">（尚無重點摘要，AI 搜尋較難直接引用此頁）</span>}<br /><small className="muted">來源：{url}</small></p>
          </div>
        </section>
        <section className="panel box">
          <div className="row spread"><h2>檢查清單</h2><span className={`score ${s >= 80 ? 'good' : s >= 50 ? 'mid' : 'low'}`}>{s}</span></div>
          <ul className="checks">
            {checks.map((c) => (
              <li key={c.id + c.message} className={c.level}>
                {c.level === 'ok' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}<span><b>{c.group}</b> {c.message}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="panel box">
          <h2><ListChecks size={18} aria-hidden="true" />來源事實</h2>
          <p className="tiny muted">AI 只能使用這些資料。</p>
          <ul className="small source-facts">{p.sourceFacts.map((x, i) => <li key={i}>{x.text}<small>{x.source}</small></li>)}</ul>
        </section>
      </aside>
    </div>
  );
}

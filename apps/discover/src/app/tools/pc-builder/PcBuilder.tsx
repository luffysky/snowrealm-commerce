'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleHelp, Info, RotateCcw, XCircle } from 'lucide-react';
import { formatMinor } from '@sr/contracts/money'; // zod-free entry: keeps schemas out of the browser bundle

export type SlotOptions = Record<string, Array<{ variant_id: string; name: string; price_minor: string | null; currency: string | null; specs: string }>>;
type Slot = { slot: string; label: string; required: boolean };

interface Result {
  parts: Array<{ slot: string; name: string; product_id: string; offer: { merchant_name: string; price_minor: string; currency: string } | null; known_total_minor: string | null; unknown_fees: string[] }>;
  issues: Array<{ rule: string; level: 'ok' | 'error' | 'warn' | 'unknown' | 'info'; message: string; slots: string[] }>;
  summary: { errors: number; warnings: number; unknown: number; compatible: boolean | null };
  totals: { currency: string; known_total_minor: string; parts_with_unknown_fees: number; parts_without_offer: number } | null;
  rule_version: string; assumptions: string[];
}

const STORE = 'sr.pcbuild.v1';
const ICON = { ok: CheckCircle2, error: XCircle, warn: AlertTriangle, unknown: CircleHelp, info: Info } as const;

export function PcBuilder({ options, slots, ruleVersion }: { options: SlotOptions; slots: Slot[]; ruleVersion: string }) {
  const [sel, setSel] = useState<Record<string, string>>({});
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => { try { const v = localStorage.getItem(STORE); if (v) setSel(JSON.parse(v)); } catch { /* ignore */ } }, []);
  useEffect(() => {
    try { localStorage.setItem(STORE, JSON.stringify(sel)); } catch { /* ignore */ }
    const parts = Object.fromEntries(Object.entries(sel).filter(([, v]) => v));
    if (!Object.keys(parts).length) { setRes(null); return; }
    const ctl = new AbortController();
    setLoading(true);
    fetch('/v1/tools/pc/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ market: 'TW', parts }), signal: ctl.signal })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.detail ?? '檢查失敗'); setRes(j); setErr(null); })
      .catch((e) => { if (e.name !== 'AbortError') setErr(e.message); })
      .finally(() => setLoading(false));
    return () => ctl.abort();
  }, [sel]);

  const bySlot = useMemo(() => {
    const m: Record<string, 'error' | 'warn' | 'unknown' | 'ok'> = {};
    for (const i of res?.issues ?? []) for (const s of i.slots) {
      const rank = { error: 3, warn: 2, unknown: 1, ok: 0, info: -1 }[i.level];
      const cur = m[s] ? { error: 3, warn: 2, unknown: 1, ok: 0 }[m[s]!] : -1;
      if (rank > cur && i.level !== 'info') m[s] = i.level as 'error' | 'warn' | 'unknown' | 'ok';
    }
    return m;
  }, [res]);

  const verdict = !res ? null : res.summary.errors ? { cls: 'bad', text: `${res.summary.errors} 項不相容` }
    : res.summary.compatible === true ? { cls: 'good', text: res.summary.warnings ? `相容，但有 ${res.summary.warnings} 項提醒` : '全部相容' }
    : res.summary.unknown ? { cls: 'mid', text: `${res.summary.unknown} 項無法確認（來源缺規格）` } : { cls: 'mid', text: '尚未選齊必要零件' };

  return (
    <div className="pcb">
      <div className="pcb-slots panel">
        <div className="row spread" style={{ marginBottom: 8 }}>
          <h1 style={{ fontSize: 22 }}>選擇零件</h1>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setSel({})}><RotateCcw size={14} />清空</button>
        </div>
        {slots.map((s) => {
          const opts = options[s.slot] ?? [];
          const status = bySlot[s.slot];
          const chosen = opts.find((o) => o.variant_id === sel[s.slot]);
          return (
            <label key={s.slot} className={`pcb-slot ${status ?? ''}`}>
              <span className="pcb-slot-label">{s.label}{!s.required && <small>（選配）</small>}</span>
              <select value={sel[s.slot] ?? ''} onChange={(e) => setSel((x) => ({ ...x, [s.slot]: e.target.value }))}>
                <option value="">— 未選擇 —</option>
                {opts.map((o) => (
                  <option key={o.variant_id} value={o.variant_id}>
                    {o.name}{o.price_minor && o.currency ? `（${formatMinor(o.price_minor, o.currency)}）` : '（無報價）'}
                  </option>
                ))}
              </select>
              {chosen && <small className="pcb-specs">{chosen.specs}</small>}
            </label>
          );
        })}
        <p className="tiny muted">組合會存在這個瀏覽器，重新整理不會消失。規則版本 {res?.rule_version ?? ruleVersion}。</p>
      </div>

      <div className="pcb-result stack">
        <section className={`panel box pcb-verdict ${verdict?.cls ?? ''}`} aria-live="polite">
          <h2>{loading ? '檢查中…' : verdict ? verdict.text : '選擇零件後自動檢查相容性'}</h2>
          {err && <p className="notice err">{err}</p>}
          {res && (
            <ul className="pcb-issues">
              {res.issues.filter((i) => i.level !== 'ok').concat(res.issues.filter((i) => i.level === 'ok')).map((i) => {
                const I = ICON[i.level];
                return <li key={i.rule + i.message} className={i.level}><I size={16} aria-hidden="true" /><span>{i.message}</span></li>;
              })}
            </ul>
          )}
        </section>

        {res && res.parts.length > 0 && (
          <section className="panel box">
            <h2>估算總成本</h2>
            <table className="data">
              <thead><tr><th>零件</th><th>最低報價</th><th className="num">已知總成本</th></tr></thead>
              <tbody>
                {res.parts.map((p) => (
                  <tr key={p.slot}>
                    <td><Link href={`/products/${p.product_id}`}><u>{p.name}</u></Link></td>
                    <td className="small">{p.offer ? `${p.offer.merchant_name.replace('合成', '')} ${formatMinor(p.offer.price_minor, p.offer.currency)}` : <span className="unknown">無有效報價</span>}</td>
                    <td className="num">{p.known_total_minor && p.offer ? formatMinor(p.known_total_minor, p.offer.currency) : '—'}{p.unknown_fees.length ? <span className="unknown"> +未知</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {res.totals && (
              <div className="cost-total" style={{ marginTop: 12 }}>
                <b>{res.totals.parts_with_unknown_fees || res.totals.parts_without_offer ? '已知總成本' : '預估總成本'}</b>
                <strong>{formatMinor(res.totals.known_total_minor, res.totals.currency)}{res.totals.parts_with_unknown_fees ? ' +' : ''}</strong>
              </div>
            )}
            {res.totals?.parts_with_unknown_fees ? <p className="tiny muted" style={{ marginTop: 6 }}>{res.totals.parts_with_unknown_fees} 項零件有未知費用（例如來源未提供運費），不以 0 計算。</p> : null}
            <ul className="tiny muted" style={{ margin: '8px 0 0', paddingLeft: 18 }}>{res.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          </section>
        )}
      </div>
    </div>
  );
}

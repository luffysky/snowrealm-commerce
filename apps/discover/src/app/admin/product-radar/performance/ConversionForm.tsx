'use client';

import { useActionState } from 'react';
import { conversionImport, type ConversionImportState } from '../actions.ts';

/** Preview first, then confirm. A conversion report is written only when every row is valid. */
export function ConversionForm({ workspace, providers, headers }: { workspace: string; providers: Array<{ code: string; name: string }>; headers: string }) {
  const [state, action, pending] = useActionState<ConversionImportState, FormData>(conversionImport, { step: 'idle' });
  const pv = state.step === 'preview' ? state : null;
  const keepText = pv?.text ?? (state.step === 'error' ? state.text : undefined);
  const keepProvider = pv?.provider ?? (state.step === 'error' ? state.provider : undefined);
  return (
    <div className="stack">
      <form action={action} className="panel box stack" style={{ padding: 16 }} key={state.step === 'done' ? 'reset' : 'form'}>
        <input type="hidden" name="workspace" value={workspace} />
        <label className="stack" style={{ gap: 4 }}><b className="small">報表來自哪個平台（你自己的帳號）</b>
          <select name="provider" defaultValue={keepProvider ?? providers[0]?.code}>{providers.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></label>
        <label className="stack" style={{ gap: 4 }}><b className="small">成效報表 CSV</b>
          <textarea name="csv" rows={7} defaultValue={keepText} spellCheck={false} style={{ fontFamily: 'var(--font-mono)', fontSize: 13 }} placeholder={headers} /></label>
        <label className="small">或上傳檔案（.csv，512 KB 以內）<input type="file" name="file" accept=".csv,text/csv" /></label>
        <div className="mod-actions">
          <button className="btn btn-outline btn-sm" type="submit" name="op" value="preview" disabled={pending}>預覽</button>
          {pv && pv.rejected.length === 0 && pv.lines + pv.adjustments > 0 && (
            <button className="btn btn-ink btn-sm" type="submit" name="op" value="commit" disabled={pending}>確認匯入 {pv.lines + pv.adjustments} 列</button>
          )}
        </div>
      </form>
      <div aria-live="polite">
        {pending && <p className="small muted">處理中…</p>}
        {state.step === 'error' && <p className="notice err" role="alert">{state.message}</p>}
        {state.step === 'done' && <p className="notice ok" role="status">{state.message}</p>}
        {pv && (
          <div className="panel box stack" style={{ padding: 16 }}>
            <b className="small">預覽：共 {pv.total} 列，訂單 {pv.lines} 列、調整 {pv.adjustments} 列，錯誤 {pv.rejected.length} 列</b>
            {pv.rejected.length > 0 && <p className="tiny" style={{ margin: 0 }}>成效資料要整份正確才會寫入，請修正後重新預覽。</p>}
            {pv.sample.length > 0 && <ul className="tiny" style={{ margin: 0, paddingLeft: 18 }}>{pv.sample.map((s) => <li key={s}>{s}</li>)}</ul>}
            {pv.rejected.length > 0 && (
              <ul className="tiny" style={{ margin: 0, paddingLeft: 18, color: 'var(--danger)' }}>
                {pv.rejected.slice(0, 50).map((r) => <li key={r.line}>第 {r.line} 列：{r.reason}</li>)}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

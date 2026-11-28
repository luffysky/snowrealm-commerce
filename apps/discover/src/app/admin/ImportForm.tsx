'use client';

import { useActionState, useState } from 'react';
import { importAction, type ImportState } from './actions.ts';

export function ImportForm(props: {
  workspace: string;
  accounts: Array<{ id: string; external_ref: string; program: string }>;
  samples: Array<{ label: string; csv: string }>;
}) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importAction, { status: 'idle' });
  const [csv, setCsv] = useState(props.samples[0]?.csv ?? '');

  return (
    <form action={action} className="card stack">
      <input type="hidden" name="workspace" value={props.workspace} />
      <div className="row">
        <label htmlFor="account_id">聯盟帳號</label>
        <select id="account_id" name="account_id">
          {props.accounts.map((a) => <option key={a.id} value={a.id}>{a.program} · {a.external_ref}</option>)}
        </select>
        <label htmlFor="ps">期間</label>
        <input id="ps" type="date" name="period_start" defaultValue="2026-11-01" />
        <span className="muted">–</span>
        <input aria-label="期間結束" type="date" name="period_end" defaultValue="2026-11-30" />
      </div>
      {props.samples.length > 0 && (
        <div className="row small">
          <span className="muted">載入合成報表：</span>
          {props.samples.map((s) => <button key={s.label} type="button" className="btn btn-outline btn-sm" onClick={() => setCsv(s.csv)}>{s.label}</button>)}
        </div>
      )}
      <label htmlFor="report_csv">報表 CSV（mock-network-csv-v1）</label>
      <textarea id="report_csv" name="report_csv" rows={9} value={csv} onChange={(e) => setCsv(e.target.value)} spellCheck={false} />
      <div className="row">
        <button className="btn btn-ink" type="submit" disabled={pending}>{pending ? '匯入中…' : '匯入報表'}</button>
        <span className="tiny muted">同一檔案重複匯入不會重複計算；任一列錯誤則整份不匯入。</span>
      </div>
      <div aria-live="polite">
        {state.status === 'ok' && (
          <p className="notice ok">
            {state.result.duplicate_file
              ? '這份報表先前已匯入，未重複計算。'
              : `完成：${state.result.row_count} 列 · 新增 ${state.result.inserted} · 狀態更新 ${state.result.updated} · 重複略過 ${state.result.duplicates} · 退佣/調整 ${state.result.adjusted} · 未知歸因 ${state.result.unknown}`}
          </p>
        )}
        {state.status === 'error' && (
          <div className="notice err" role="alert">
            {state.message}
            {state.errors && <ul className="small" style={{ margin: '4px 0 0' }}>{state.errors.map((e) => <li key={e.path + e.message}>{e.path}：{e.message}</li>)}</ul>}
          </div>
        )}
      </div>
    </form>
  );
}

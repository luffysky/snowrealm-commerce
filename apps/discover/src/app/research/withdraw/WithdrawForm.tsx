'use client';

import { useActionState } from 'react';
import { withdrawAction, type WithdrawState } from '../actions.ts';

export function WithdrawForm() {
  const [state, action, pending] = useActionState<WithdrawState, FormData>(withdrawAction, { status: 'idle' });
  if (state.status === 'done') return <p className="notice ok" role="status">已撤回，你的答案已刪除。</p>;
  return (
    <form action={action} className="panel box stack" style={{ maxWidth: 420 }}>
      <label>撤回代碼<input name="code" required autoComplete="off" placeholder="XXXXX-XXXXX" pattern="[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}" /></label>
      {state.status === 'error' && <p className="notice err" role="alert" style={{ margin: 0 }}>{state.message}</p>}
      <div><button className="btn btn-ink btn-sm" type="submit" disabled={pending}>{pending ? '處理中…' : '撤回作答'}</button></div>
    </form>
  );
}

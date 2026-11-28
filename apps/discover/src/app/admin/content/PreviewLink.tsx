'use client';

import { useState, useTransition } from 'react';
import { Copy, Eye, Link2Off } from 'lucide-react';
import { previewLinkAction } from './actions.ts';

export function PreviewLink({ workspace, articleId, active }: { workspace: string; articleId: string; active: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [count, setCount] = useState(active);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (revoke: boolean) => start(async () => {
    const r = await previewLinkAction(workspace, articleId, revoke);
    if (!r.ok) { setMsg(r.message); return; }
    setCount(r.active); setMsg(null);
    setUrl(revoke ? null : `${location.origin}${r.url}`);
  });
  return (
    <div className="preview-link">
      <button type="button" className="btn btn-outline btn-sm" disabled={pending} onClick={() => run(false)}><Eye size={14} />預覽連結</button>
      {count > 0 && <button type="button" className="btn btn-outline btn-sm" disabled={pending} onClick={() => run(true)} title="撤銷所有預覽連結"><Link2Off size={14} />撤銷（{count}）</button>}
      {url && (
        <span className="preview-url">
          <input readOnly value={url} aria-label="預覽連結（48 小時有效）" onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="icon-btn" aria-label="複製連結" onClick={() => navigator.clipboard.writeText(url).catch(() => {})}><Copy size={14} /></button>
          <small className="muted">48 小時有效，只顯示這一次</small>
        </span>
      )}
      {msg && <small className="unknown">{msg}</small>}
    </div>
  );
}

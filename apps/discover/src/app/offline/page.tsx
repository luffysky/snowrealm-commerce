import { WifiOff } from 'lucide-react';

export const metadata = { title: '目前離線', robots: { index: false } };

/** Served by the service worker when a page can't be reached. Prices are never shown offline (they may be stale). */
export default function Offline() {
  return (
    <div className="wrap page-pad" style={{ textAlign: 'center' }}>
      <WifiOff size={40} style={{ margin: '0 auto', color: 'var(--moss)' }} aria-hidden="true" />
      <h1 style={{ marginTop: 12 }}>目前沒有網路連線</h1>
      <p className="muted" style={{ marginTop: 8 }}>恢復連線後再試一次。為避免顯示過期價格，離線時不提供商品價格。</p>
      <p style={{ marginTop: 16 }}><a className="btn btn-ink" href="/">重新整理</a></p>
    </div>
  );
}

'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="wrap" style={{ paddingTop: 48 }}>
      <h1>暫時無法載入</h1>
      <p className="muted">服務暫時不可用，請稍後再試。</p>
      <button className="btn btn-outline btn-sm" onClick={reset}>重試</button>
    </div>
  );
}

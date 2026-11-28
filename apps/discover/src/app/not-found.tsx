import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="wrap" style={{ paddingTop: 48 }}>
      <h1>找不到這個頁面</h1>
      <p className="muted">商品可能已下架，或連結有誤。</p>
      <Link className="btn btn-outline btn-sm" href="/">回首頁</Link>
    </div>
  );
}

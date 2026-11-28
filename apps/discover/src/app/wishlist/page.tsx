import { WishlistView } from './WishlistView.tsx';

export const metadata = { title: '願望清單' };

export default function WishlistPage() {
  return (
    <div className="wrap page-pad">
      <h1>願望清單</h1>
      <p className="muted" style={{ margin: '6px 0 20px' }}>訪客清單只存在這個瀏覽器，不會上傳。可以分享成連結，或匯出 CSV／JSON。登入後的跨裝置同步要等正式登入（Identity）上線。</p>
      <WishlistView />
    </div>
  );
}

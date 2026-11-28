'use client';

import Link from 'next/link';
import { useState } from 'react';
import { clearLocalLists, useCompareList, useWishlist } from '@/components/client/lists.tsx';

/** Data that only lives in this browser. Works without signing in. */
export function LocalData() {
  const wish = useWishlist();
  const cmp = useCompareList();
  const [done, setDone] = useState('');
  const clear = (w: 'wishlist' | 'compare' | 'all') => {
    clearLocalLists(w);
    setDone(w === 'all' ? '已清除這台裝置上的清單。' : w === 'wishlist' ? '已清除願望清單。' : '已清除比較清單。');
  };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <ul className="me-kv">
        <li><span>願望清單</span><b>{wish.length} 項</b><Link href="/wishlist" className="small"><u>查看</u></Link>
          <button type="button" className="btn btn-outline btn-sm" disabled={!wish.length} onClick={() => clear('wishlist')}>清除</button></li>
        <li><span>比較清單</span><b>{cmp.length} 項</b><Link href="/compare" className="small"><u>查看</u></Link>
          <button type="button" className="btn btn-outline btn-sm" disabled={!cmp.length} onClick={() => clear('compare')}>清除</button></li>
      </ul>
      <div className="row small" style={{ gap: 10, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-outline btn-sm" disabled={!wish.length && !cmp.length} onClick={() => clear('all')}>清除這台裝置上的所有清單</button>
        <span role="status" className="muted">{done}</span>
      </div>
    </div>
  );
}

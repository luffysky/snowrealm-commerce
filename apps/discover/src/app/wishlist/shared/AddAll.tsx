'use client';

import { useState } from 'react';
import { Heart } from 'lucide-react';
import { addToWishlist } from '@/components/client/lists.tsx';

export function AddAll({ ids }: { ids: string[] }) {
  const [added, setAdded] = useState<number | null>(null);
  return (
    <span className="row small">
      <button type="button" className="btn btn-ink btn-sm" onClick={() => setAdded(addToWishlist(ids))}>
        <Heart size={15} aria-hidden="true" />全部加入我的願望清單
      </button>
      <span role="status" className="muted">{added === null ? '' : added === 0 ? '都已經在你的清單裡了。' : `已加入 ${added} 項。`}</span>
    </span>
  );
}

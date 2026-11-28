'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyCode({ code }: { code: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="coupon" onClick={async () => {
      try { await navigator.clipboard.writeText(code); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard blocked */ }
    }} aria-label={`複製折價碼 ${code}`}>
      <span className="mono">{code}</span>{done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}<span className="small">{done ? '已複製' : '複製'}</span>
    </button>
  );
}

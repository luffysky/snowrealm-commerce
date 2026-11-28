'use client';

import { useEffect, useState } from 'react';
import { Check, Share2 } from 'lucide-react';

/** Thin progress bar for the article body (decorative; hidden from assistive tech). */
export function ReadingProgress({ targetId }: { targetId: string }) {
  const [p, setP] = useState(0);
  useEffect(() => {
    const el = document.getElementById(targetId);
    if (!el) return;
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const total = r.height - window.innerHeight * 0.6;
        setP(total <= 0 ? 1 : Math.min(1, Math.max(0, -r.top / total)));
      });
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => { window.removeEventListener('scroll', update); window.removeEventListener('resize', update); cancelAnimationFrame(raf); };
  }, [targetId]);
  return <div className="reading-progress" aria-hidden="true"><span style={{ transform: `scaleX(${p})` }} /></div>;
}

/** Native share sheet when available, otherwise copy the link. No third-party share scripts or trackers. */
export function ShareButton({ title }: { title: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn btn-outline btn-sm" onClick={async () => {
      const url = location.href.split('#')[0]!;
      try {
        if (navigator.share) await navigator.share({ title, url });
        else { await navigator.clipboard.writeText(url); setDone(true); setTimeout(() => setDone(false), 1500); }
      } catch { /* user cancelled */ }
    }}>
      {done ? <Check size={15} aria-hidden="true" /> : <Share2 size={15} aria-hidden="true" />}{done ? '已複製連結' : '分享'}
    </button>
  );
}

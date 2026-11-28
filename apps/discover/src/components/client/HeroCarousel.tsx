'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';

export interface HeroSlide {
  key: string;
  image?: string;           // /banners/hero-N.webp — omitted when the file is missing (illustrated scene shows instead)
  imageSmall?: string;      // 960px version for phones
  position?: string;        // CSS object-position for the photo
  eyebrow: string;
  title: string;
  sub: string;
  ctas: Array<{ label: string; href: string; primary?: boolean }>;
}

/**
 * Home hero banner carousel. Cross-fades between slides; the search bar (children) stays put.
 * Autoplay pauses on hover/focus, when the tab is hidden, and is off for prefers-reduced-motion.
 * Inactive slides are `inert` so keyboard and screen readers only reach the visible one.
 * Photos: the first slide's <img> is in the server HTML with high priority (it's the LCP element); phones
 * get a 960px file. The next slide is fetched after the page has loaded, the rest only when they come up.
 */
export function HeroCarousel({ slides, interval = 6500, backdrop, children }: { slides: HeroSlide[]; interval?: number; backdrop: ReactNode; children: ReactNode }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const [reduced, setReduced] = useState(false);
  const n = slides.length;
  const go = useCallback((k: number) => setI(((k % n) + n) % n), [n]);
  const [seen, setSeen] = useState<Set<number>>(() => new Set([0]));

  // warm the next slide once the page is idle, and every slide as soon as it becomes (or is about to become) active
  useEffect(() => {
    const add = (...ks: number[]) => setSeen((prev) => (ks.every((k) => prev.has(k)) ? prev : new Set([...prev, ...ks])));
    if (document.readyState === 'complete') add(i, (i + 1) % n);
    else { const on = () => add(i, (i + 1) % n); addEventListener('load', on, { once: true }); return () => removeEventListener('load', on); }
  }, [i, n]);

  useEffect(() => {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  useEffect(() => {
    if (paused || hover || reduced || n < 2) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') setI((x) => (x + 1) % n); }, interval);
    return () => clearInterval(t);
  }, [paused, hover, reduced, n, interval]);

  return (
    <section className="hero-carousel" aria-roledescription="carousel" aria-label="精選主題"
      onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
      onFocusCapture={() => setHover(true)} onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setHover(false); }}>
      <div className="hc-backdrop" aria-hidden="true">{backdrop}</div>
      {slides.map((s, k) => (
        <div key={s.key} className={`hc-slide ${k === i ? 'on' : ''}`} role="group" aria-roledescription="slide" aria-label={`${k + 1} / ${n}：${s.title}`}
          aria-hidden={k !== i} inert={k !== i}>
          {/* decorative photo; if the file is missing the illustrated backdrop shows through */}
          {s.image && seen.has(k) && (
            <picture className="hc-photo">
              {s.imageSmall && <source media="(max-width: 760px)" srcSet={s.imageSmall} />}
              <img src={s.image} alt="" decoding="async" fetchPriority={k === 0 ? 'high' : 'low'} style={{ objectPosition: s.position ?? 'center' }} />
            </picture>
          )}
          <div className="wrap hc-copy">
            <p className="hc-eyebrow">{s.eyebrow}</p>
            <h2 className="hc-title">{s.title}</h2>
            <p className="hc-sub">{s.sub}</p>
            <div className="hc-ctas">
              {s.ctas.map((c) => <Link key={c.href} href={c.href} className={`btn ${c.primary ? 'btn-gold' : 'btn-ghost-light'}`}>{c.label}</Link>)}
            </div>
          </div>
        </div>
      ))}
      <div className="wrap hc-search">{children}</div>
      {n > 1 && (
        <div className="hc-controls">
          <button type="button" aria-label="上一張" onClick={() => go(i - 1)}><ChevronLeft size={18} /></button>
          <div className="hc-dots">
            {slides.map((s, k) => <button key={s.key} type="button" aria-label={`第 ${k + 1} 張：${s.title}`} aria-current={k === i} className={k === i ? 'on' : ''} onClick={() => go(k)} />)}
          </div>
          <button type="button" aria-label="下一張" onClick={() => go(i + 1)}><ChevronRight size={18} /></button>
          {!reduced && <button type="button" aria-label={paused ? '繼續輪播' : '暫停輪播'} onClick={() => setPaused((p) => !p)}>{paused ? <Play size={14} /> : <Pause size={14} />}</button>}
        </div>
      )}
    </section>
  );
}

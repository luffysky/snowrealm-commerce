'use client';

import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';

/**
 * Auto-rotating card carousel.
 * - CSS scroll-snap track (works with touch/trackpad, no visible scrollbar)
 * - cards per view set in CSS via `--per` (responsive); one "page" = one viewport of cards
 * - autoplay pauses on hover, keyboard focus, hidden tab, and is off for prefers-reduced-motion
 */
export function Carousel({ children, label, interval = 5000, variant = 'cards' }: {
  children: ReactNode; label: string; interval?: number; variant?: 'cards' | 'wide';
}) {
  const track = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const [paused, setPaused] = useState(false);   // user toggled
  const [hovering, setHovering] = useState(false);
  const [reduced, setReduced] = useState(false);
  const count = Children.count(children);

  /** one page = visible width + one gap, so page N starts exactly on a slide edge */
  const step = (el: HTMLDivElement) => el.clientWidth + (parseFloat(getComputedStyle(el).columnGap) || 0);

  const measure = useCallback(() => {
    const el = track.current;
    if (!el) return;
    const p = Math.max(1, Math.ceil((el.scrollWidth - 1) / step(el)));
    setPages(p);
    setPage(Math.min(p - 1, Math.round(el.scrollLeft / step(el))));
  }, []);

  useEffect(() => {
    measure();
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const onScroll = () => {
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
      setPage(atEnd ? Math.max(0, Math.ceil((el.scrollWidth - 1) / step(el)) - 1) : Math.round(el.scrollLeft / step(el)));
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onMq = () => setReduced(mq.matches);
    mq.addEventListener('change', onMq);
    return () => { ro.disconnect(); el.removeEventListener('scroll', onScroll); mq.removeEventListener('change', onMq); };
  }, [measure, count]);

  const go = useCallback((p: number) => {
    const el = track.current;
    if (!el) return;
    const target = ((p % pages) + pages) % pages;
    el.scrollTo({ left: target * step(el), behavior: reduced ? 'auto' : 'smooth' });
  }, [pages, reduced]);

  const running = !paused && !hovering && !reduced && pages > 1;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => { if (document.visibilityState === 'visible') go(page + 1); }, interval);
    return () => clearInterval(id);
  }, [running, page, go, interval]);

  return (
    <div
      className={`carousel carousel-${variant}`}
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      onPointerEnter={() => setHovering(true)}
      onPointerLeave={() => setHovering(false)}
      onFocusCapture={() => setHovering(true)}
      onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setHovering(false); }}
    >
      <div className="carousel-viewport">
        <div ref={track} className="carousel-track no-scrollbar" aria-live={running ? 'off' : 'polite'}>
          {Children.map(children, (c, i) => (
            <div className="carousel-slide" role="group" aria-roledescription="slide" aria-label={`${i + 1} / ${count}`}>{c}</div>
          ))}
        </div>
        {pages > 1 && (
          <>
            <button type="button" className="carousel-arrow prev" aria-label="上一頁" onClick={() => go(page - 1)}><ChevronLeft size={22} /></button>
            <button type="button" className="carousel-arrow next" aria-label="下一頁" onClick={() => go(page + 1)}><ChevronRight size={22} /></button>
          </>
        )}
      </div>
      {pages > 1 && (
        <div className="carousel-controls">
          <div className="carousel-dots">
            {Array.from({ length: pages }, (_, i) => (
              <button key={i} type="button" aria-label={`第 ${i + 1} 頁`} aria-current={i === page} className={i === page ? 'on' : ''} onClick={() => go(i)} />
            ))}
          </div>
          {!reduced && (
            <button type="button" className="carousel-toggle" onClick={() => setPaused((v) => !v)} aria-label={paused ? '繼續輪播' : '暫停輪播'}>
              {paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

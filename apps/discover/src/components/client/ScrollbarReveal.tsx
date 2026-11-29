'use client';

import { useEffect, useRef, useState } from 'react';

/** How close (px) to the right edge the mouse must be before the scrollbar appears. */
const EDGE = 24;
const MIN_THUMB = 40;

/**
 * Overlay page scrollbar. The native one stays hidden (globals.css), so nothing shifts: this thin bar floats over the
 * right edge, appears while the mouse is there (or while dragging it), and fades out when the mouse moves away or
 * leaves the window. Drag the thumb, or click the rail to jump. Mouse only: touch, pen, wheel and keyboard scrolling
 * are unchanged, so it is aria-hidden (purely a pointer convenience).
 */
export function ScrollbarReveal() {
  const [show, setShow] = useState(false);
  const [geo, setGeo] = useState({ top: 0, height: 0, scrollable: false });
  const drag = useRef<{ startY: number; startScroll: number } | null>(null);

  useEffect(() => {
    const measure = () => {
      const doc = document.documentElement;
      const view = window.innerHeight, total = doc.scrollHeight;
      const scrollable = total > view + 1;
      const height = scrollable ? Math.max(MIN_THUMB, (view / total) * view) : 0;
      const top = scrollable ? (window.scrollY / (total - view)) * (view - height) : 0;
      setGeo({ top, height, scrollable });
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || drag.current) return;
      setShow(e.clientX >= window.innerWidth - EDGE);
    };
    const leave = (e: MouseEvent) => { if (!e.relatedTarget && !drag.current) setShow(false); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    window.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('mouseout', leave);
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      window.removeEventListener('pointermove', move);
      document.removeEventListener('mouseout', leave);
    };
  }, []);

  if (!geo.scrollable) return null;
  const ratio = () => {
    const doc = document.documentElement;
    return (doc.scrollHeight - window.innerHeight) / Math.max(1, window.innerHeight - geo.height);
  };
  return (
    <div className={`sb-rail ${show ? 'is-on' : ''}`} aria-hidden="true"
      onPointerDown={(e) => { // click on the rail: centre the thumb there
        if (e.target !== e.currentTarget) return;
        window.scrollTo({ top: (e.clientY - geo.height / 2) * ratio() });
      }}>
      <div className="sb-thumb" style={{ transform: `translateY(${geo.top}px)`, height: geo.height }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { startY: e.clientY, startScroll: window.scrollY };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          window.scrollTo({ top: drag.current.startScroll + (e.clientY - drag.current.startY) * ratio() });
        }}
        onPointerUp={(e) => { drag.current = null; setShow(e.clientX >= window.innerWidth - EDGE); }}
        onPointerCancel={() => { drag.current = null; }} />
    </div>
  );
}

'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

/** <details> dropdown that closes on navigation, outside click and Escape. */
export function NavMenu({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  const params = useSearchParams();

  useEffect(() => { if (ref.current) ref.current.open = false; }, [pathname, params]);

  useEffect(() => {
    const close = (e: Event) => {
      const d = ref.current;
      if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node)) {
        d.open = false;
        if (e instanceof KeyboardEvent) d.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);

  return (
    <details ref={ref} className="nav-menu" onClick={(e) => { if ((e.target as HTMLElement).closest('a') && ref.current) ref.current.open = false; }}>
      <summary>{summary}</summary>
      {children}
    </details>
  );
}

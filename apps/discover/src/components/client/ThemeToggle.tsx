'use client';

import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

/** Runs in <head> before first paint so a saved choice never flashes the other theme. No choice = follow the system. */
export const THEME_INIT = `try{var t=localStorage.getItem('sr-theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t}catch(e){}`;

/** Light / dark switch in the header. The choice is remembered in this browser only (localStorage). */
export function ThemeToggle() {
  const [dark, setDark] = useState<boolean | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const read = () => setDark(root.dataset.theme ? root.dataset.theme === 'dark' : mq.matches);
    read();
    mq.addEventListener('change', read);
    return () => mq.removeEventListener('change', read);
  }, []);
  const toggle = () => {
    const next = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('sr-theme', next); } catch { /* private mode: the switch still works for this page */ }
    setDark(!dark);
  };
  return (
    <button type="button" className="icon-link theme-toggle" onClick={toggle} aria-pressed={dark ?? false}
      aria-label={dark ? '切換為淺色模式' : '切換為深色模式'} title={dark ? '淺色模式' : '深色模式'} disabled={dark === null}>
      {dark ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
    </button>
  );
}

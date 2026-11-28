'use client';

import { useEffect } from 'react';

/** Registers the service worker in production only (dev serves a self-removing kill switch). */
export function RegisterSW() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* non-critical */ });
  }, []);
  return null;
}

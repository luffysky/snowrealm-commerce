'use client';

/**
 * Guest lists (SPEC §05: 訪客可暫存清單). Stored only in this browser; nothing is sent to the server.
 * Wishlist = product ids. Compare = variant ids (max 4, Free tier limit).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { GitCompareArrows, Heart, X } from 'lucide-react';

type CompareItem = { variantId: string; productId: string; name: string };
const WISH = 'sr.wishlist.v1';
const CMP = 'sr.compare.v1';
const EVT = 'sr:lists';
export const COMPARE_MAX = 4;

function read<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function write(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode: lists simply don't persist */ }
  window.dispatchEvent(new Event(EVT));
}

const cache = new Map<string, { raw: string | null; val: unknown }>();
function useStored<T>(key: string, fallback: T): T {
  return useSyncExternalStore(
    (cb) => { window.addEventListener(EVT, cb); window.addEventListener('storage', cb); return () => { window.removeEventListener(EVT, cb); window.removeEventListener('storage', cb); }; },
    () => {
      let raw: string | null = null;
      try { raw = localStorage.getItem(key); } catch { /* ignore */ }
      const c = cache.get(key);
      if (c && c.raw === raw) return c.val as T;
      const val = raw ? read<T>(key, fallback) : fallback;
      cache.set(key, { raw, val });
      return val;
    },
    () => fallback,
  );
}

const EMPTY_WISH: string[] = [];
const EMPTY_CMP: CompareItem[] = [];

export function WishButton({ productId, label = false }: { productId: string; label?: boolean }) {
  const list = useStored(WISH, EMPTY_WISH);
  const on = list.includes(productId);
  return (
    <button type="button" className={`icon-btn ${on ? 'on' : ''} ${label ? 'with-label' : ''}`} aria-pressed={on}
      aria-label={on ? '從願望清單移除' : '加入願望清單'}
      onClick={() => write(WISH, on ? list.filter((x) => x !== productId) : [...list, productId].slice(-100))}>
      <Heart size={18} fill={on ? 'currentColor' : 'none'} aria-hidden="true" />
      {label && <span>{on ? '已加入願望清單' : '加入願望清單'}</span>}
    </button>
  );
}

export function WishCount() {
  const n = useStored(WISH, EMPTY_WISH).length;
  return n ? <span className="count-dot" aria-label={`${n} 項`}>{n}</span> : null;
}

export function CompareToggle({ variantId, productId, name, label = '加入比較' }: CompareItem & { label?: string }) {
  const list = useStored(CMP, EMPTY_CMP);
  const on = list.some((x) => x.variantId === variantId);
  const full = !on && list.length >= COMPARE_MAX;
  return (
    <label className={`cmp-toggle ${full ? 'disabled' : ''}`} title={full ? `最多比較 ${COMPARE_MAX} 項` : undefined}>
      <input type="checkbox" checked={on} disabled={full}
        onChange={() => write(CMP, on ? list.filter((x) => x.variantId !== variantId) : [...list, { variantId, productId, name }])} />
      <span>{label}</span>
    </label>
  );
}

export function CompareButton(props: CompareItem) {
  const list = useStored(CMP, EMPTY_CMP);
  const on = list.some((x) => x.variantId === props.variantId);
  const full = !on && list.length >= COMPARE_MAX;
  return (
    <button type="button" className="btn btn-outline" disabled={full} aria-pressed={on}
      onClick={() => write(CMP, on ? list.filter((x) => x.variantId !== props.variantId) : [...list, props])}>
      <GitCompareArrows size={18} aria-hidden="true" />{on ? '已加入比較' : '加入比較'}
    </button>
  );
}

export function CompareTray() {
  const list = useStored(CMP, EMPTY_CMP);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || list.length === 0) return null;
  const href = `/compare?${list.map((x) => `v=${x.variantId}`).join('&')}`;
  return (
    <aside className="cmp-tray" aria-label="比較清單">
      <div className="cmp-tray-inner">
        <strong className="cmp-tray-title"><GitCompareArrows size={18} aria-hidden="true" /> 比較清單 {list.length}/{COMPARE_MAX}</strong>
        <ul>
          {list.map((x) => (
            <li key={x.variantId}>
              <span>{x.name}</span>
              <button type="button" aria-label={`移除 ${x.name}`} onClick={() => write(CMP, list.filter((y) => y.variantId !== x.variantId))}><X size={14} /></button>
            </li>
          ))}
        </ul>
        <div className="cmp-tray-actions">
          <button type="button" className="link-btn" onClick={() => write(CMP, [])}>清除</button>
          {list.length >= 2 ? <a className="btn btn-gold" href={href}>開始比較</a> : <span className="muted small">再選 1 項即可比較</span>}
        </div>
      </div>
    </aside>
  );
}

export function useWishlist() { return useStored(WISH, EMPTY_WISH); }

/** Merges ids into the guest wishlist (keeps existing order, caps at 100). Returns how many were new. */
export function addToWishlist(ids: readonly string[]): number {
  const cur = read<string[]>(WISH, []);
  const add = ids.filter((id) => !cur.includes(id));
  if (add.length) write(WISH, [...cur, ...add].slice(-100));
  return add.length;
}

export function useCompareList() { return useStored(CMP, EMPTY_CMP); }
/** Clears the guest lists kept in this browser. */
export function clearLocalLists(which: 'wishlist' | 'compare' | 'all') {
  if (which !== 'compare') write(WISH, []);
  if (which !== 'wishlist') write(CMP, []);
}

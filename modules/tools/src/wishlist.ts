/**
 * T08 wishlist helpers. Pure functions with no server deps, so the browser can import them directly
 * (`@sr/tools/wishlist`).
 *
 * Sharing puts only product ids in the URL: no names, no account, nothing personal. Each id is 16 bytes,
 * base64url-packed (22 chars), so 30 items is about 660 characters.
 */

export const SHARE_MAX = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const toB64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromB64Url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch { return null; }
}

/** Packs valid, de-duplicated product ids (first SHARE_MAX, in order). */
export function encodeShare(ids: readonly string[]): string {
  const uniq = [...new Set(ids.map((i) => i.toLowerCase()).filter((i) => UUID.test(i)))].slice(0, SHARE_MAX);
  const bytes = new Uint8Array(uniq.length * 16);
  uniq.forEach((id, n) => {
    const hex = id.replace(/-/g, '');
    for (let i = 0; i < 16; i++) bytes[n * 16 + i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  });
  return toB64Url(bytes);
}

/** Returns [] for anything malformed rather than throwing: share links come from untrusted input. */
export function decodeShare(s: string | null | undefined): string[] {
  if (!s || s.length > 1000) return [];
  const bytes = fromB64Url(s);
  if (!bytes || bytes.length === 0 || bytes.length % 16 !== 0 || bytes.length / 16 > SHARE_MAX) return [];
  const out: string[] = [];
  for (let n = 0; n < bytes.length; n += 16) {
    const h = Array.from(bytes.subarray(n, n + 16), (b) => b.toString(16).padStart(2, '0')).join('');
    out.push(`${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`);
  }
  return [...new Set(out)];
}

export interface WishlistRow {
  id: string; brand: string; name: string; url: string;
  /** null = no current offer (shown as empty, never 0) */
  price: string | null; currency: string | null; merchant: string | null;
}

/** Spreadsheets run cells that start with = + - @ (or tab/CR) as formulas; prefix them so they stay text. */
function cell(v: string | null): string {
  let s = v ?? '';
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with a UTF-8 BOM so Excel opens Chinese text correctly. */
export function wishlistCsv(rows: readonly WishlistRow[]): string {
  const head = ['品牌', '商品', '最低價', '幣別', '商店', '連結', '商品 ID'];
  const lines = rows.map((r) => [r.brand, r.name, r.price, r.currency, r.merchant, r.url, r.id].map(cell).join(','));
  return '﻿' + [head.join(','), ...lines].join('\r\n') + '\r\n';
}

export function wishlistJson(rows: readonly WishlistRow[], exportedAt = new Date()): string {
  return JSON.stringify({ format: 'snowrealm-wishlist', version: 1, exported_at: exportedAt.toISOString(), items: rows }, null, 2);
}

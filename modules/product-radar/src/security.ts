import { ProblemError } from '@sr/contracts';

/**
 * PR-010 security helpers for Product Radar.
 *
 * SSRF: the server NEVER fetches a member- or provider-supplied URL (source links, commission evidence, policy
 * evidence). They are stored and shown as plain outbound links only (rel="nofollow noopener noreferrer"). Even so, a
 * URL is accepted only when it is plain public https: no credentials, no IP literal, no internal host names, default
 * port — so a stored link can never point a future fetcher (or a reader's browser) at an internal address.
 *
 * CSV injection: exported cells that a spreadsheet would run as a formula are prefixed with a quote.
 * Prompt injection: text from outside (offer titles, brands, drafts) is flattened to one line and its angle brackets are
 * replaced, so it cannot close a <facts>/<draft> wrapper or start a new instruction line.
 */
const INTERNAL_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|home\.arpa|localdomain)$/i;
const METADATA_HOST = /^(metadata(\.google\.internal)?|instance-data|169\.254\.169\.254)$/i;

export function isSafeExternalUrl(raw: string): boolean {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 500 || /[\s\u0000-\u001F\u007F]/.test(s)) return false;
  let u: URL;
  try { u = new URL(s); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  if (u.port && u.port !== '443') return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host.startsWith('[') || host.includes(':')) return false;            // IPv6 literal
  if (/^\d+(\.\d+){0,3}$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return false;   // IPv4 literal / numeric forms
  if (!host.includes('.') || INTERNAL_HOST.test(host) || METADATA_HOST.test(host)) return false;
  if (!/^[a-z0-9.-]+$/.test(host) && !/^xn--/.test(host)) return false;              // ASCII (punycode) host names only
  if (!/\.[a-z]{2,63}$/.test(host) && !/\.xn--[a-z0-9-]+$/.test(host)) return false; // a real top-level domain
  return true;
}

/** Throws a user-facing error unless the URL is a plain public https link (empty → null). */
export function safeUrlOrNull(raw: string | null | undefined, what: string): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (!isSafeExternalUrl(s)) throw new ProblemError('bad_request', `${what}只接受公開的 https 網址（不能有帳號密碼、IP 位址、內部主機或非 443 埠）`);
  return s;
}

/** A spreadsheet treats a cell starting with these as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  s = s.replace(/\r\n?/g, '\n');
  if (FORMULA_START.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export function toCsv(header: string[], rows: unknown[][]): string {
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** External text that goes into a draft or a model prompt: one line, no control / bidi characters, no tags. */
export function asDataLine(s: string | null | undefined, max = 200): string {
  return Array.from(String(s ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩]/g, ' ')
    .replace(/</g, '‹').replace(/>/g, '›')
    .replace(/^[#>\-*+\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim()).slice(0, max).join('');
}

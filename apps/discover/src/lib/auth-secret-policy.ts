import { timingSafeEqual } from 'node:crypto';

// Validate 256-bit key material. Keep original ENV strings as HMAC inputs
// for compatibility with existing sessions; decoding is only for validation.
export function decodeAuthSecret(value: string | undefined): Buffer | null {
  if (!value) return null;
  if (/^[a-f0-9]{64}$/i.test(value)) return Buffer.from(value, 'hex');
  if (!/^(?:[A-Za-z0-9+/]{43}=?|[A-Za-z0-9_-]{43}=?)$/.test(value)) return null;
  const canonical = value.replace(/-/g, '+').replace(/_/g, '/').replace(/=$/, '');
  const decoded = Buffer.from(canonical, 'base64');
  return decoded.length === 32 && decoded.toString('base64').replace(/=$/, '') === canonical ? decoded : null;
}
export function validAuthSecrets(otp: string | undefined, session: string | undefined): boolean {
  const a = decodeAuthSecret(otp), b = decodeAuthSecret(session);
  return a !== null && b !== null && !timingSafeEqual(a,b);
}

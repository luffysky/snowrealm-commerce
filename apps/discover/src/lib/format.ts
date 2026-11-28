import { formatMinor } from '@sr/contracts/money'; // zod-free entry: keeps schemas out of the browser bundle

export const money = (minor: string | bigint, currency: string) => formatMinor(minor, currency);

/** Time always shown with its zone (SPEC §27). */
export function when(iso: string | Date, tz = 'Asia/Taipei'): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return new Intl.DateTimeFormat('zh-TW', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) + ' (台北)';
}

export function specValue(v: unknown, unit: string | null): string | null {
  if (v === null || v === undefined) return null;
  return unit ? `${String(v)} ${unit}` : String(v);
}

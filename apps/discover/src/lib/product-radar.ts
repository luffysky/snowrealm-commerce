import 'server-only';
import { ProblemError } from '@sr/contracts';
import { mockAdapter, type AffiliateAdapter } from '@sr/product-radar';

/** Provider adapters. Only the mock exists; real platforms need the owner's own account and written authorisation first. */
export function radarAdapters(): Record<string, AffiliateAdapter> {
  return { mock_tw: mockAdapter() };
}

/** Money in minor units is a bigint inside the module; JSON carries it as a string (exact, no float rounding). */
export function jsonSafe<T>(v: T): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)));
}

/** A report period from YYYY-MM-DD strings (Asia/Taipei days, `to` inclusive); default: the last 30 days. At most 366 days. */
export function reportPeriod(fromRaw: string | null | undefined, toRaw: string | null | undefined, now = new Date()): { from: Date; to: Date; fromDay: string; toDay: string } {
  const day = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
  const ok = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00+08:00`)) ? s : null);
  const toDay = ok(toRaw) ?? day(now);
  const fromDay = ok(fromRaw) ?? day(new Date(Date.parse(`${toDay}T00:00:00+08:00`) - 29 * 86_400_000));
  const from = new Date(`${fromDay}T00:00:00+08:00`), to = new Date(Date.parse(`${toDay}T00:00:00+08:00`) + 86_400_000);
  if (to <= from || to.getTime() - from.getTime() > 366 * 86_400_000) throw new ProblemError('bad_request', '期間不正確（最多 366 天）');
  return { from, to, fromDay, toDay };
}

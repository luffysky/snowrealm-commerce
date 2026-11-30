import 'server-only';
import { mockAdapter, type AffiliateAdapter } from '@sr/product-radar';

/** Provider adapters. Only the mock exists; real platforms need the owner's own account and written authorisation first. */
export function radarAdapters(): Record<string, AffiliateAdapter> {
  return { mock_tw: mockAdapter() };
}

/** Money in minor units is a bigint inside the module; JSON carries it as a string (exact, no float rounding). */
export function jsonSafe<T>(v: T): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)));
}

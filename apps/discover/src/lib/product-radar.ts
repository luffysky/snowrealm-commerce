import 'server-only';
import { mockAdapter, type AffiliateAdapter } from '@sr/product-radar';

/** Provider adapters. Only the mock exists; real platforms need the owner's own account and written authorisation first. */
export function radarAdapters(): Record<string, AffiliateAdapter> {
  return { mock_tw: mockAdapter() };
}

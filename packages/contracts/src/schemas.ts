import { z } from 'zod';

export const MarketId = z.string().regex(/^[A-Z]{2}$/);
export const Uuid = z.string().uuid();

export const CompareRequest = z.object({
  variant_ids: z.array(Uuid).min(2).max(20),
  market: MarketId,
  currency: z.string().length(3).optional(),
});
export type CompareRequest = z.infer<typeof CompareRequest>;

export const TotalCostRequest = z.object({
  offer_ids: z.array(Uuid).min(1).max(20),
  market: MarketId,
});
export type TotalCostRequest = z.infer<typeof TotalCostRequest>;

export const ClickEventRequest = z.object({
  link_id: Uuid,
  placement: z.string().regex(/^[a-z0-9_-]{1,32}$/),
  market: MarketId,
  consent: z.enum(['granted', 'denied', 'not_required']).default('not_required'),
});
export type ClickEventRequest = z.infer<typeof ClickEventRequest>;

export const AffiliateImportRequest = z.object({
  account_id: Uuid,
  period_start: z.iso.date(),
  period_end: z.iso.date(),
  /** Raw CSV text of the provider report (synthetic fixtures only in P0). */
  report_csv: z.string().min(1).max(2_000_000),
});
export type AffiliateImportRequest = z.infer<typeof AffiliateImportRequest>;

export const ProductListQuery = z.object({
  q: z.string().max(100).optional(),
  category: z.string().max(64).optional(),
  market: MarketId.default('TW'),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ProductListQuery = z.infer<typeof ProductListQuery>;

/** Zod issues → problem `errors` array. */
export function zodErrors(err: z.ZodError): Array<{ path: string; message: string }> {
  return err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

/**
 * Provider adapter contract (Addendum V1.2.1 §6). Every capability is authorised separately; an adapter that cannot do
 * something says so with a code instead of guessing. No adapter may invent endpoints or use a seller API in place of an
 * affiliate API. Only the mock exists; its rows are synthetic and can never become links, public offers or commission.
 */
export type ProviderErrorCode = 'UNSUPPORTED' | 'AUTH_REQUIRED' | 'RATE_LIMITED' | 'STALE_DATA' | 'DISABLED';
export class ProviderError extends Error {
  constructor(public readonly code: ProviderErrorCode, message: string) { super(message); }
}

export interface ProductQuery { market: string; keywords: string; currency?: string | null; maxResults: number }
export interface RawOffer {
  provider_item_id: string; title: string; brand: string | null; model: string | null; market: string;
  price_minor: bigint | null; currency: string | null; price_observed_at: string | null;
  stock_status: 'unknown' | 'in_stock' | 'out_of_stock'; commission_rate: number | null; source_url: string | null;
}

export interface AffiliateAdapter {
  provider: string;
  search(query: ProductQuery): Promise<RawOffer[]>;
  getOffer(externalId: string): Promise<RawOffer>;
  createLink(externalId: string, placementId: string): Promise<never>;
  importFeed(): Promise<never>;
  fetchConversions(): Promise<never>;
}

/** Fixed synthetic catalogue for the six research seeds (PR-SEED-001..006). Names say 合成; prices are not real. */
const FIXTURES: Array<RawOffer & { words: string[] }> = [
  ...[['A', 1290, 0.06], ['B', 1890, null], ['C', 2490, 0.045]].map(([s, p, c], i) => ({ words: ['螢幕掛燈', 'monitor light bar', '屏幕挂灯', '掛燈'], provider_item_id: `mock-light-${i + 1}`,
    title: `（合成）螢幕掛燈 ${s}`, brand: '合成品牌', model: `ML-${s}`, market: 'TW', price_minor: BigInt(Number(p) * 100), currency: 'TWD',
    price_observed_at: '2026-11-29T00:00:00Z', stock_status: 'in_stock' as const, commission_rate: c as number | null, source_url: null })),
  ...[['A', 690, 0.05], ['B', 1290, null]].map(([s, p, c], i) => ({ words: ['筆電支架', 'laptop stand', '笔记本电脑支架', '支架'], provider_item_id: `mock-stand-${i + 1}`,
    title: `（合成）筆電支架 ${s}`, brand: '合成品牌', model: `LS-${s}`, market: 'TW', price_minor: BigInt(Number(p) * 100), currency: 'TWD',
    price_observed_at: '2026-11-29T00:00:00Z', stock_status: 'unknown' as const, commission_rate: c as number | null, source_url: null })),
  ...[['65W', 990, 0.04], ['100W', 1690, 0.04], ['140W', null, null]].map(([s, p, c], i) => ({ words: ['氮化鎵充電器', 'gan charger', '氮化镓充电器', '充電器'], provider_item_id: `mock-gan-${i + 1}`,
    title: `（合成）氮化鎵充電器 ${s}`, brand: '合成品牌', model: `GAN-${s}`, market: 'TW', price_minor: p === null ? null : BigInt(Number(p) * 100), currency: p === null ? null : 'TWD',
    price_observed_at: p === null ? null : '2026-11-29T00:00:00Z', stock_status: 'unknown' as const, commission_rate: c as number | null, source_url: null })),
  ...[['75%', 2390, 0.03], ['TKL', 2990, null]].map(([s, p, c], i) => ({ words: ['機械鍵盤', 'mechanical keyboard', '机械键盘', '鍵盤'], provider_item_id: `mock-kb-${i + 1}`,
    title: `（合成）機械鍵盤 ${s}`, brand: '合成品牌', model: `KB-${i + 1}`, market: 'TW', price_minor: BigInt(Number(p) * 100), currency: 'TWD',
    price_observed_at: '2026-11-29T00:00:00Z', stock_status: 'in_stock' as const, commission_rate: c as number | null, source_url: null })),
  ...[['2L', 1590, 0.05]].map(([s, p, c], i) => ({ words: ['寵物飲水機', 'pet water fountain', '宠物智能饮水机', '飲水機'], provider_item_id: `mock-pet-${i + 1}`,
    title: `（合成）寵物智慧飲水機 ${s}`, brand: '合成品牌', model: `PF-${s}`, market: 'TW', price_minor: BigInt(Number(p) * 100), currency: 'TWD',
    price_observed_at: '2026-11-29T00:00:00Z', stock_status: 'unknown' as const, commission_rate: c as number | null, source_url: null })),
  ...[['理線槽', 290, null], ['桌下收納架', 590, 0.07]].map(([s, p, c], i) => ({ words: ['桌面理線收納', 'desk cable management', '桌面理线收纳', '理線', '收納'], provider_item_id: `mock-desk-${i + 1}`,
    title: `（合成）${s}`, brand: '合成品牌', model: null, market: 'TW', price_minor: BigInt(Number(p) * 100), currency: 'TWD',
    price_observed_at: '2026-11-29T00:00:00Z', stock_status: 'unknown' as const, commission_rate: c as number | null, source_url: null })),
];

export function mockAdapter(): AffiliateAdapter {
  const strip = ({ words: _w, ...o }: (typeof FIXTURES)[number]): RawOffer => o;
  return {
    provider: 'mock_tw',
    async search(q) {
      const kw = q.keywords.toLowerCase().split(/[\s,，、]+/).filter(Boolean);
      return FIXTURES.filter((f) => f.market === q.market && kw.some((k) => f.words.some((w) => w.includes(k) || k.includes(w)) || f.title.toLowerCase().includes(k)))
        .slice(0, q.maxResults).map(strip);
    },
    async getOffer(id) {
      const f = FIXTURES.find((x) => x.provider_item_id === id);
      if (!f) throw new ProviderError('STALE_DATA', 'offer not found');
      return strip(f);
    },
    async createLink() { throw new ProviderError('UNSUPPORTED', '模擬平台不能轉鏈'); },
    async importFeed() { throw new ProviderError('UNSUPPORTED', '模擬平台沒有 Feed'); },
    async fetchConversions() { throw new ProviderError('UNSUPPORTED', '模擬平台不計佣金'); },
  };
}

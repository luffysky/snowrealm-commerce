/** Catalog search: filters, facets, honest ordering, no commission influence. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { relatedProducts, searchCatalog } from '@sr/catalog';
import { IDS, withPublic, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('searchCatalog', () => {
  it('filters by category and reports facets excluding their own dimension', async () => {
    const r = await withPublic(db, (q) => searchCatalog(q, { market: 'TW', category: 'laptops' }));
    expect(r.total).toBe(8);
    expect(r.items.every((i) => i.category_slug === 'laptops')).toBe(true);
    // category facet ignores the category filter so users can switch
    expect(r.facets.categories.length).toBeGreaterThan(5);
    expect(r.facets.brands.reduce((n, b) => n + b.count, 0)).toBe(8);
  });

  it('price range applies to the cheapest valid offer and sorts ascending', async () => {
    const r = await withPublic(db, (q) => searchCatalog(q, { market: 'TW', minMinor: 2000000n, maxMinor: 4000000n, sort: 'price_asc', perPage: 48 }));
    const prices = r.items.map((i) => BigInt(i.best_price_minor!));
    expect(prices.every((p) => p >= 2000000n && p <= 4000000n)).toBe(true);
    expect([...prices].sort((a, b) => (a < b ? -1 : 1))).toEqual(prices);
    // Kestrel Go 13: expired 23,900 offer must not count → best is 24,900
    expect(r.items.find((i) => i.model === 'GO13')?.best_price_minor).toBe('2490000');
  });

  it('returns up to 4 platform offers, cheapest first, and spec chips', async () => {
    const r = await withPublic(db, (q) => searchCatalog(q, { market: 'TW', q: 'Blade' }));
    const blade = r.items[0]!;
    expect(blade.offer_count).toBe(5);
    expect(blade.offers.map((o) => o.price_minor)).toEqual(['4590000', '4690000', '4690000', '4720000']);
    expect(blade.specs.length).toBe(4);
  });

  it('paginates and clamps out-of-range pages', async () => {
    const r = await withPublic(db, (q) => searchCatalog(q, { market: 'TW', perPage: 10, page: 99 }));
    expect(r.page).toBe(r.pages);
    expect(r.total).toBe(27);
  });

  it('escapes LIKE wildcards in queries', async () => {
    const r = await withPublic(db, (q) => searchCatalog(q, { market: 'TW', q: '_' }));
    expect(r.total).toBe(0);
  });

  it('related products stay in category and exclude self', async () => {
    const r = await withPublic(db, (q) => relatedProducts(q, IDS.product(7), 'TW'));
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((i) => i.category_slug === 'laptops' && i.id !== IDS.product(7))).toBe(true);
  });
});

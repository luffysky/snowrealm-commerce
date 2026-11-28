/** T08 wishlist: share link packing, untrusted decode, CSV/JSON export. */
import { describe, expect, it } from 'vitest';
import { minorToDecimal } from '@sr/contracts';
import { decodeShare, encodeShare, SHARE_MAX, wishlistCsv, wishlistJson } from '@sr/tools/wishlist';

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

describe('share links', () => {
  it('round-trips ids in order, de-duplicated, 22 chars per id', () => {
    const ids = [id(3), id(1), id(3), id(255)];
    const s = encodeShare(ids);
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(s.length).toBe(Math.ceil((3 * 16 * 4) / 3));
    expect(decodeShare(s)).toEqual([id(3), id(1), id(255)]);
  });
  it('drops invalid ids and caps the list', () => {
    const many = Array.from({ length: SHARE_MAX + 5 }, (_, i) => id(i + 1));
    expect(decodeShare(encodeShare(['not-a-uuid', ...many]))).toHaveLength(SHARE_MAX);
  });
  it('rejects malformed input without throwing', () => {
    for (const bad of [null, '', '!!!', 'abc', 'A'.repeat(23), 'A'.repeat(2000), '<script>']) expect(decodeShare(bad)).toEqual([]);
  });
});

describe('export', () => {
  const rows = [
    { id: id(1), brand: 'Acme', name: '筆電, 14 吋 "Pro"', url: 'https://x.test/p/1', price: minorToDecimal('3299000', 'TWD'), currency: 'TWD', merchant: '合成商店' },
    { id: id(2), brand: '=HYPERLINK("http://evil")', name: '-2+3', url: 'https://x.test/p/2', price: null, currency: null, merchant: null },
  ];
  it('CSV: BOM, quoting, unknown price stays empty, formula injection neutralised', () => {
    const csv = wishlistCsv(rows);
    expect(csv.startsWith('﻿品牌,商品,最低價')).toBe(true);
    const lines = csv.slice(1).trim().split('\r\n');
    expect(lines[1]).toBe(`Acme,"筆電, 14 吋 ""Pro""",32990.00,TWD,合成商店,https://x.test/p/1,${id(1)}`);
    expect(lines[2]).toBe(`"'=HYPERLINK(""http://evil"")",'-2+3,,,,https://x.test/p/2,${id(2)}`);
  });
  it('JSON is versioned', () => {
    const j = JSON.parse(wishlistJson(rows, new Date('2026-11-29T00:00:00Z')));
    expect(j).toMatchObject({ format: 'snowrealm-wishlist', version: 1, exported_at: '2026-11-29T00:00:00.000Z' });
    expect(j.items[1].price).toBeNull();
  });
  it('minorToDecimal never uses floats', () => {
    expect(minorToDecimal('5', 'TWD')).toBe('0.05');
    expect(minorToDecimal(-12345n, 'USD')).toBe('-123.45');
    expect(minorToDecimal('1500', 'JPY')).toBe('1500');
  });
});

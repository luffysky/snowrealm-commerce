/** Product Radar PR-009: conversion reports (dedupe, status changes, adjustments, rollback), FX snapshots, performance report. */
import { beforeEach, describe, expect, it } from 'vitest';
import { createCopyDraft } from '@sr/copy';
import {
  addFxSnapshot, CONVERSION_HEADERS, CSV_HEADERS, importConversions, importOfferCsv, listOffers, parseConversionCsv, performanceReport, rollbackConversionImport,
} from '@sr/product-radar';
import { IDS, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const H = CONVERSION_HEADERS.join(',');
const csv = (...rows: string[]) => [H, ...rows].join('\n');
const tx = (order: string, item: string, sub: string, amount: string, cur: string, commission: string, status: string, at = '2030-03-10T04:00:00Z', line = '1') =>
  `transaction,${order},${line},${item},${sub},${at},${amount},${cur},${commission},${status},,`;
const adj = (order: string, id: string, delta: string, reason: string, cur = 'TWD') => `adjustment,${order},1,,,2030-03-12T04:00:00Z,,${cur},${delta},,${id},${reason}`;
const PERIOD = { from: new Date('2030-03-01T00:00:00Z'), to: new Date('2030-04-01T00:00:00Z') };

describe('PR-009 conversion reports', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('parsing: unknown commission stays null; formulas refused but negative adjustments allowed; bad rows reported', () => {
    const pv = parseConversionCsv(csv(
      tx('A1', 'sp-1', '', '1200', 'TWD', '', 'pending'),
      adj('A1', 'R1', '-60', 'refund'),
      tx('A2', '', '', '-5', 'TWD', '10', 'confirmed'),
      tx('A3', '', '', '100', 'TWD', '=1+1', 'confirmed'),
      tx('A4', '', '', '100', 'TWD', '5', 'shipped'),
      tx('A1', 'sp-1', '', '1200', 'TWD', '', 'pending'),
      tx('A5', '', '', '100', 'TWD', '5', 'confirmed', '2030-03-10 04:00'),
    ));
    expect(pv.valid.map((v) => v.kind)).toEqual(['line', 'adjustment']);
    expect(pv.valid[0]).toMatchObject({ commission: null, amount: 120000n });
    expect(pv.valid[1]).toMatchObject({ delta: -6000n, reason: 'refund' });
    expect(pv.rejected.map((r) => r.line)).toEqual([4, 5, 6, 7, 8]);
    expect(pv.rejected[1]!.reason).toMatch(/公式/);
    expect(() => parseConversionCsv(CSV_HEADERS.join(','))).toThrow(/欄位要依序/);
  });

  it('imports dedupe lines, update status, add adjustments, attribute only what exists here, and roll back in order', async () => {
    await withTenant(db, B, (q) => importOfferCsv(q, B, 'shopee_tw', `${CSV_HEADERS.join(',')}\nsp-1,掛燈,北極光,LX-1,TW,1200,TWD,2030-03-01T00:00:00Z,in_stock,5%,`));
    const offerId = (await withTenant(db, B, (q) => listOffers(q))).items[0]!.id;
    const draftId = await withTenant(db, B, (q) => createCopyDraft(q, B, { kind: 'product', title: '掛燈推薦', body: '內容', origin: 'human' }));
    const first = csv(tx('A1', 'sp-1', draftId, '1200', 'TWD', '60', 'pending'), tx('A2', 'nope', 'not-a-draft', '800', 'TWD', '', 'pending'));
    expect(await withTenant(db, B, (q) => importConversions(q, B, 'shopee_tw', first))).toMatchObject({ inserted: 2, updated: 0, adjusted: 0 });
    await expect(withTenant(db, B, (q) => importConversions(q, B, 'shopee_tw', first))).rejects.toThrow(/已經匯入過/);
    const rows = (await withTenant(db, B, (q) => q.query<{ order_id: string; offer_id: string | null; copy_draft_id: string | null; commission_minor: number | null }>(
      `select order_id, offer_id, copy_draft_id, commission_minor from pr_conversions order by order_id`))).rows;
    expect(rows).toEqual([{ order_id: 'A1', offer_id: offerId, copy_draft_id: draftId, commission_minor: 6000 }, { order_id: 'A2', offer_id: null, copy_draft_id: null, commission_minor: null }]);

    // a later report: A1 confirmed (status only), A2 again unchanged, a refund on A1
    const second = csv(tx('A1', 'sp-1', draftId, '1200', 'TWD', '60', 'confirmed'), tx('A2', 'nope', '', '800', 'TWD', '', 'pending'), adj('A1', 'R1', '-60', 'refund'));
    const r2 = await withTenant(db, B, (q) => importConversions(q, B, 'shopee_tw', second));
    expect(r2).toMatchObject({ inserted: 0, updated: 1, duplicates: 1, adjusted: 1 });
    // one bad row → nothing written; an adjustment for an unknown order → nothing written
    await expect(withTenant(db, B, (q) => importConversions(q, B, 'shopee_tw', csv(tx('A9', '', '', '1', 'TWD', '', 'pending'), tx('A8', '', '', 'x', 'TWD', '', 'pending'))))).rejects.toThrow(/整份都沒有匯入/);
    await expect(withTenant(db, B, (q) => importConversions(q, B, 'shopee_tw', csv(adj('ZZ', 'R9', '-1', 'cancel'))))).rejects.toThrow(/不存在/);
    expect((await withTenant(db, B, (q) => q.query(`select 1 from pr_conversions where order_id in ('A9','A8')`))).rows).toEqual([]);
    // the mock provider never produces commission
    await expect(withTenant(db, B, (q) => importConversions(q, B, 'mock_tw', first))).rejects.toThrow(/模擬平台/);

    // rollback order: the first import cannot go while a later one is active
    const imports = (await withTenant(db, B, (q) => q.query<{ id: string }>(`select id from pr_conversion_imports where state = 'completed' order by created_at`))).rows;
    await expect(withTenant(db, B, (q) => rollbackConversionImport(q, B, imports[0]!.id))).rejects.toThrow(/最新的一份/);
    expect(await withTenant(db, B, (q) => rollbackConversionImport(q, B, imports[1]!.id))).toEqual({ removed: 0, restored: 1 });
    expect((await withTenant(db, B, (q) => q.query<{ status: string; n: number }>(
      `select c.status, (select count(*)::int from pr_conversion_adjustments a where a.conversion_id = c.id) as n from pr_conversions c where order_id = 'A1'`))).rows[0]).toEqual({ status: 'pending', n: 0 });
    expect(await withTenant(db, B, (q) => rollbackConversionImport(q, B, imports[0]!.id))).toEqual({ removed: 2, restored: 0 });

    // isolation and immutability of amounts
    expect((await withTenant(db, OFF, (q) => q.query(`select * from pr_conversions`))).rows).toEqual([]);
    await expect(withTenant(db, B, (q) => q.query(`update pr_conversions set order_amount_minor = 1`))).rejects.toThrow(/permission denied/);
  });

  it('report: per currency, unknown commission counted, adjustments netted, conversion only with FX snapshots, small groups hidden', async () => {
    await withTenant(db, B, (q) => importOfferCsv(q, B, 'shopee_tw', `${CSV_HEADERS.join(',')}\nsp-1,掛燈,北極光,LX-1,TW,1200,TWD,2030-03-01T00:00:00Z,in_stock,5%,`));
    const lines = [1, 2, 3, 4, 5].map((i) => tx(`T${i}`, 'sp-1', '', '1000', 'TWD', i === 5 ? '' : '50', 'confirmed'));
    await withTenant(db, B, (q) => importConversions(q, B, 'shopee_tw', csv(...lines, tx('U1', '', '', '20.50', 'USD', '1.25', 'pending'),
      tx('X1', '', '', '999', 'TWD', '9', 'rejected'), adj('T1', 'R1', '-50', 'refund'))));
    let r = await withTenant(db, B, (q) => performanceReport(q, PERIOD));
    expect(r.totals).toEqual([
      { currency: 'TWD', orders: 5, amount_minor: 500000n, commission_minor: 20000n, unknown_commission: 1, adjustments_minor: -5000n },
      { currency: 'USD', orders: 1, amount_minor: 2050n, commission_minor: 125n, unknown_commission: 0, adjustments_minor: 0n },
    ]);
    expect(r.rejected_orders).toBe(1);
    expect(r.converted).toMatchObject({ currency: 'TWD', amount_minor: null, commission_minor: null, missing: ['USD'] });
    expect(r.by_offer).toEqual([expect.objectContaining({ key: expect.any(String), label: '掛燈', orders: 5 })]);
    expect(r.suppressed.offer).toBe(0);

    await expect(withTenant(db, B, (q) => addFxSnapshot(q, B, { from: 'USD', to: 'TWD', rate: '32.5', source: '銀行牌告', sourceUrl: 'https://10.0.0.1/', observedAt: '2026-03-20T00:00:00Z' }))).rejects.toThrow(/公開的 https/);
    await expect(withTenant(db, B, (q) => addFxSnapshot(q, B, { from: 'USD', to: 'TWD', rate: '0', source: '銀行牌告', sourceUrl: null, observedAt: '2020-03-20T00:00:00Z' }))).rejects.toThrow(/大於 0/);
    await withTenant(db, B, (q) => addFxSnapshot(q, B, { from: 'USD', to: 'TWD', rate: '32.5', source: '銀行牌告即期賣出', sourceUrl: null, observedAt: '2026-03-20T00:00:00Z' }));
    r = await withTenant(db, B, (q) => performanceReport(q, PERIOD));
    // 5000.00 + 20.50 × 32.5 = 5000.00 + 666.25 TWD; commission 200.00 − 50.00 + 1.25 × 32.5 = 150.00 + 40.625 → 40.62 (truncated)
    expect(r.converted).toMatchObject({ amount_minor: 566625n, commission_minor: 19062n, missing: [] });
    expect(r.converted.snapshots.map((s) => s.source)).toEqual(['銀行牌告即期賣出']);
    // a snapshot after the period is not used
    const early = await withTenant(db, B, (q) => performanceReport(q, { from: PERIOD.from, to: new Date('2029-01-01T00:00:00Z') }));
    expect(early.totals).toEqual([]);
  });
});

/** QA-06: T03 PC Builder compatibility rules and T02 budget plans. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, withPublic, type Db } from '@sr/db';
import { checkPc, evaluatePc, planBudget, type PartInfo, type Slot } from '@sr/tools';
import { freshDb } from './helpers.ts';

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

const v = (productNo: number) => IDS.variant(productNo + 94);
const GOOD = { cpu: v(28), motherboard: v(31), memory: v(34), storage: v(37), gpu: IDS.variant(5), cooler: v(44), psu: v(40), case: v(41) };
const part = (slot: Slot, specs: Record<string, unknown>): PartInfo => ({ slot, variant_id: slot, product_id: slot, name: slot, specs });

describe('T03 rule engine (pure)', () => {
  it('flags each class of incompatibility', () => {
    const issues = evaluatePc({
      cpu: part('cpu', { socket: 'SR-A5', tdp_w: 105, memory_type: 'DDR5' }),
      motherboard: part('motherboard', { socket: 'SR-N18', form_factor: 'ATX', memory_type: 'DDR5', memory_slots: 2, max_memory_gb: 96, m2_slots: 0 }),
      memory: part('memory', { memory_type: 'DDR4', capacity_gb: 128, modules: 4 }),
      storage: part('storage', { interface: 'M.2 NVMe' }),
      gpu: part('gpu', { length_mm: 300, tdp_w: 285 }),
      cooler: part('cooler', { sockets: 'SR-N18', height_mm: 160, tdp_rating_w: 90 }),
      psu: part('psu', { wattage_w: 450 }),
      case: part('case', { form_factors: 'ITX', max_gpu_length_mm: 280, max_cooler_height_mm: 70 }),
    });
    const errors = issues.filter((i) => i.level === 'error').map((i) => i.rule).sort();
    expect(errors).toEqual(['case.cooler_height', 'case.form_factor', 'case.gpu_length', 'cooler.socket', 'memory.capacity', 'memory.cpu',
      'memory.slots', 'memory.type', 'psu.wattage', 'socket.cpu_board', 'storage.m2'].sort());
    expect(issues.some((i) => i.rule === 'cooler.tdp' && i.level === 'warn')).toBe(true);
  });
  it('missing specs are unknown, never a pass', () => {
    const issues = evaluatePc({ gpu: part('gpu', { length_mm: 285 }), case: part('case', { form_factors: 'ATX' }) });
    const r = issues.find((i) => i.rule === 'case.gpu_length')!;
    expect(r.level).toBe('unknown');
    expect(r.message).toContain('顯示卡限長');
  });
  it('PSU headroom: enough → ok, tight → warn', () => {
    const base = { cpu: part('cpu', { tdp_w: 105 }), gpu: part('gpu', { tdp_w: 220 }) };
    expect(evaluatePc({ ...base, psu: part('psu', { wattage_w: 850 }) }).find((i) => i.rule === 'psu.wattage')!.level).toBe('ok');
    expect(evaluatePc({ ...base, psu: part('psu', { wattage_w: 450 }) }).find((i) => i.rule === 'psu.wattage')!.level).toBe('warn');
    expect(evaluatePc({ ...base, psu: part('psu', { wattage_w: 350 }) }).find((i) => i.rule === 'psu.wattage')!.level).toBe('error');
  });
});

describe('T03 against the catalog', () => {
  it('a sensible build is compatible and priced with known totals', async () => {
    const r = await withPublic(db, (q) => checkPc(q, { parts: GOOD, market: 'TW' }));
    expect(r.summary).toEqual({ errors: 0, warnings: 0, unknown: 0, compatible: true });
    expect(r.parts.length).toBe(8);
    expect(r.totals?.currency).toBe('TWD');
    expect(BigInt(r.totals!.known_total_minor)).toBeGreaterThan(0n);
    expect(r.rule_version).toBe('pc-2026.11.0');
  });
  it('ITX case + ATX board + long GPU + tall cooler is caught', async () => {
    const r = await withPublic(db, (q) => checkPc(q, { parts: { ...GOOD, case: v(42) }, market: 'TW' }));
    expect(r.summary.compatible).toBe(false);
    expect(r.issues.filter((i) => i.level === 'error').map((i) => i.rule).sort()).toEqual(['case.cooler_height', 'case.form_factor', 'case.gpu_length']);
  });
  it('a case with unsourced dimensions yields unknown, not compatible', async () => {
    const r = await withPublic(db, (q) => checkPc(q, { parts: { ...GOOD, motherboard: v(32), case: v(43) }, market: 'TW' }));
    expect(r.summary.compatible).toBeNull();
    expect(r.issues.filter((i) => i.level === 'unknown').map((i) => i.rule).sort()).toEqual(['case.cooler_height', 'case.gpu_length']);
  });
  it('wrong part in a slot is rejected', async () => {
    await expect(withPublic(db, (q) => checkPc(q, { parts: { cpu: v(34) }, market: 'TW' }))).rejects.toMatchObject({ code: 'rule_violation' });
  });
  it('unknown shipping is surfaced in totals, not zeroed', async () => {
    const r = await withPublic(db, (q) => checkPc(q, { parts: { ...GOOD, case: v(43), motherboard: v(32) }, market: 'TW' }));
    expect(r.totals!.parts_with_unknown_fees).toBeGreaterThan(0); // Northwind Box M is sold only by 合成商城 B (shipping unknown)
  });
});

describe('T02 budget plans', () => {
  it('returns distinct plans; premium stays within budget and save is cheapest', async () => {
    const r = await withPublic(db, (q) => planBudget(q, { budget_minor: 6000000n, currency: 'TWD', market: 'TW',
      items: [{ category: 'laptops', quantity: 1 }, { category: 'audio', quantity: 1 }] }));
    const save = r.plans.find((p) => p.key === 'save')!;
    const premium = r.plans.find((p) => p.key === 'premium')!;
    expect(BigInt(save.known_total_minor) <= BigInt(premium.known_total_minor)).toBe(true);
    expect(premium.within_budget).toBe(true);
    expect(new Set(r.plans.map((p) => p.lines.map((l) => l.product_id).join())).size).toBe(r.plans.length);
  });
  it('quantity multiplies and over-budget is explicit', async () => {
    const r = await withPublic(db, (q) => planBudget(q, { budget_minor: 100000n, currency: 'TWD', market: 'TW', items: [{ category: 'memory', quantity: 2 }] }));
    const save = r.plans[0]!;
    expect(save.lines[0]!.line_known_minor).toBe((BigInt(save.lines[0]!.unit_known_minor) * 2n).toString());
    expect(save.within_budget).toBe(false);
    expect(BigInt(save.over_by_minor)).toBeGreaterThan(0n);
    expect(r.notes.join()).toContain('超出預算');
  });
  it('items with unknown shipping are counted, not zeroed', async () => {
    const r = await withPublic(db, (q) => planBudget(q, { budget_minor: 9000000n, currency: 'TWD', market: 'TW', items: [{ category: 'laptops', quantity: 1 }] }));
    const withUnknown = r.plans.flatMap((p) => p.lines).filter((l) => l.unknown_fees.length);
    expect(withUnknown.length).toBeGreaterThan(0); // Kestrel Campus 15 cheapest at 合成商城 B
  });
  it('validates input', async () => {
    await expect(withPublic(db, (q) => planBudget(q, { budget_minor: 0n, currency: 'TWD', market: 'TW', items: [{ category: 'audio', quantity: 1 }] }))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(withPublic(db, (q) => planBudget(q, { budget_minor: 100n, currency: 'TWD', market: 'TW', items: [{ category: 'nope', quantity: 1 }] }))).rejects.toMatchObject({ code: 'not_found' });
  });
});

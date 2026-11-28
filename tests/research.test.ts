/** Market Radar research: competitors stay hypotheses, opportunities need licensed evidence, experiments are pre-registered. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  approveOpportunity, closeExperiment, createExperiment, createOpportunity, listCompetitors, listExperiments, listOpportunities, markCompetitorTested,
  opportunityScore, recordResult, registerExperiment, rejectOpportunity, submitOpportunity, updateCompetitor, updateOpportunity, type ExperimentPlan,
} from '@sr/market-radar';
import { IDS, RADAR_IDS, seedResearch, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const A = { tenantId: IDS.tenants.official, userId: IDS.users.official, permissions: new Set(['radar:edit', 'radar:manage']) };
const EDITOR = { ...A, permissions: new Set(['radar:edit']) };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB, permissions: new Set(['radar:edit', 'radar:manage']) };
const opp1 = '00000000-0000-4000-8000-000000000001'.replace(/^00000000/, 'f0000007');
const opp2 = opp1.replace(/1$/, '2');

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('competitors', () => {
  it('seeds the SPEC candidates as hypotheses; "tested" needs evidence', async () => {
    const c = await withTenant(db, A, (q) => listCompetitors(q));
    expect(c.length).toBe(9);
    expect(c.every((x) => x.claim_status === 'hypothesis')).toBe(true);
    expect(await seedResearch(db)).toBe(false);
    const pcpp = c.find((x) => x.name === 'PCPartPicker')!;
    await expect(withTenant(db, A, (q) => updateCompetitor(q, EDITOR, pcpp.id, { features: '相容性檢查', observed_on: '' }))).rejects.toMatchObject({ code: 'bad_request' });
    await withTenant(db, A, (q) => updateCompetitor(q, EDITOR, pcpp.id, { features: '相容性檢查、組裝清單', observed_on: '2026-11-28' }));
    await expect(withTenant(db, A, (q) => markCompetitorTested(q, EDITOR, pcpp.id, 'https://example.org/report'))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(withTenant(db, A, (q) => q.query(`update competitors set claim_status = 'tested' where id = $1`, [pcpp.id]))).rejects.toThrow(); // DB check
    await withTenant(db, A, (q) => markCompetitorTested(q, A, pcpp.id, 'https://example.org/report'));
    expect((await withTenant(db, A, (q) => listCompetitors(q))).find((x) => x.id === pcpp.id)?.claim_status).toBe('tested');
    expect(await withTenant(db, B, (q) => listCompetitors(q))).toEqual([]);
  });
});

describe('opportunities', () => {
  it('score formula is transparent', () => {
    expect(opportunityScore({ demand: 4, fit: 5, effort: 2, risk: 2 })).toBe(14);
    expect(opportunityScore({ demand: 1, fit: 1, effort: 5, risk: 5 })).toBe(-6);
  });

  it('approval needs every cited observation verified and licensed (fail closed)', async () => {
    const list = await withTenant(db, A, (q) => listOpportunities(q));
    const camping = list.find((o) => o.id === opp2)!;
    expect(camping.evidence[0]).toMatchObject({ usable: false }); // Google Trends draft, licence pending
    await withTenant(db, A, (q) => submitOpportunity(q, EDITOR, opp2, camping.version));
    await expect(withTenant(db, A, (q) => approveOpportunity(q, A, opp2, camping.version))).rejects.toMatchObject({ code: 'rule_violation' });
    await withTenant(db, A, (q) => rejectOpportunity(q, A, opp2, '證據來源授權未確認'));

    const none = await withTenant(db, A, (q) => createOpportunity(q, EDITOR, { title: '沒證據的點子', hypothesis: '我覺得大家會想要這個功能。', market_id: 'TW', evidence_refs: [], demand: 5, fit: 5, effort: 1, risk: 1 }));
    await withTenant(db, A, (q) => submitOpportunity(q, EDITOR, none.id, 1));
    await expect(withTenant(db, A, (q) => approveOpportunity(q, A, none.id, 1))).rejects.toMatchObject({ code: 'rule_violation' });
  });

  it('approval is bound to the version; any edit drops it; event carries ids only', async () => {
    const laptop = (await withTenant(db, A, (q) => listOpportunities(q))).find((o) => o.id === opp1)!;
    expect(laptop.evidence.every((e) => e.usable)).toBe(true);
    await withTenant(db, A, (q) => submitOpportunity(q, EDITOR, opp1, 1));
    await expect(withTenant(db, A, (q) => approveOpportunity(q, EDITOR, opp1, 1))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(withTenant(db, A, (q) => approveOpportunity(q, A, opp1, 2))).rejects.toMatchObject({ code: 'conflict' });
    await withTenant(db, A, (q) => approveOpportunity(q, A, opp1, 1, '證據充分'));
    const ev = (await db.query<{ payload: Record<string, unknown> }>(`select payload from outbox where type = 'market.opportunity_approved.v1' and aggregate_id = $1`, [opp1])).rows[0]!;
    expect(ev.payload).toEqual({ opportunity_id: opp1, version: 1 });

    await withTenant(db, A, (q) => updateOpportunity(q, EDITOR, opp1, 1, {
      title: laptop.title, hypothesis: laptop.hypothesis + '（補充）', market_id: 'TW', category_slug: 'laptops', evidence_refs: laptop.evidence_refs,
      demand: 4, fit: 5, effort: 3, risk: 2, cost_note: laptop.cost_note, affiliate_status: 'approved' }));
    const after = (await withTenant(db, A, (q) => listOpportunities(q))).find((o) => o.id === opp1)!;
    expect(after).toMatchObject({ state: 'draft', version: 2, approved_hash: null, score: 13 });
    await expect(withTenant(db, A, (q) => q.query(`update research_opportunities set state = 'approved' where id = $1`, [opp1]))).rejects.toThrow(); // DB check: hash must match
  });

  it('another tenant cannot cite or approve official evidence', async () => {
    const o = await withTenant(db, B, (q) => createOpportunity(q, B, { title: 'B 的點子試試', hypothesis: '引用官方的已驗證資料看看會怎樣。', market_id: 'TW',
      evidence_refs: [RADAR_IDS.observation(1)], demand: 3, fit: 3, effort: 3, risk: 3 }));
    await withTenant(db, B, (q) => submitOpportunity(q, B, o.id, 1));
    await expect(withTenant(db, B, (q) => approveOpportunity(q, B, o.id, 1))).rejects.toMatchObject({ code: 'rule_violation' });
    expect((await withTenant(db, B, (q) => listOpportunities(q)))[0]!.evidence[0]!.usable).toBe(false);
  });
});

describe('experiments', () => {
  const plan: ExperimentPlan = {
    key: 'deal-badge-test', hypothesis: '在商品卡顯示「有效優惠」標籤會提高外連點擊率。', audience: '台灣成年訪客，搜尋頁瀏覽者', market_id: 'TW',
    variants: ['對照組', '優惠標籤'], primary_metric: '外連點擊率', min_sample_per_variant: 100, starts_on: '2026-12-01', ends_on: '2026-12-20',
    stop_rule: '任一組錯誤率超過 1% 或跳出率高於對照組 20% 就停止', budget_minor: 0n, currency: 'TWD',
  };

  it('rejects sensitive audiences, a single variant, tiny samples and missing stop rules', async () => {
    await expect(withTenant(db, A, (q) => createExperiment(q, EDITOR, { ...plan, key: 'bad-1', audience: '國中生與兒童家長' }))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(withTenant(db, A, (q) => createExperiment(q, EDITOR, { ...plan, key: 'bad-2', variants: ['只有一組'], min_sample_per_variant: 5, stop_rule: '看情況' })))
      .rejects.toMatchObject({ errors: expect.arrayContaining([expect.objectContaining({ path: 'variants' }), expect.objectContaining({ path: 'min_sample_per_variant' }), expect.objectContaining({ path: 'stop_rule' })]) });
  });

  it('registration must happen before the start and freezes the plan', async () => {
    const { id } = await withTenant(db, A, (q) => createExperiment(q, EDITOR, plan));
    await expect(withTenant(db, A, (q) => registerExperiment(q, A, id, '2026-12-02'))).rejects.toMatchObject({ code: 'rule_violation' });
    await withTenant(db, A, (q) => registerExperiment(q, A, id, '2026-11-29'));
    await expect(withTenant(db, A, (q) => q.query(`update experiments set primary_metric = '跳出率' where id = $1`, [id]))).rejects.toThrow(/frozen/);
    await expect(withTenant(db, A, (q) => q.query(`update experiments set min_sample_per_variant = 30 where id = $1`, [id]))).rejects.toThrow(/frozen/);
    const e = (await withTenant(db, A, (q) => listExperiments(q))).find((x) => x.id === id)!;
    expect(e.state).toBe('registered');
    expect(e.plan_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('results need an interval; no early winner; negative results are kept', async () => {
    const id = (await withTenant(db, A, (q) => listExperiments(q))).find((x) => x.key === 'deal-badge-test')!.id;
    await expect(withTenant(db, A, (q) => recordResult(q, EDITOR, id, { variant: '優惠標籤', sample_n: 50, value: '0.05', ci_low: '0.06', ci_high: '0.07' }))).rejects.toMatchObject({ code: 'bad_request' });
    await withTenant(db, A, (q) => recordResult(q, EDITOR, id, { variant: '對照組', sample_n: 60, value: '0.040', ci_low: '0.020', ci_high: '0.060' }));
    await withTenant(db, A, (q) => recordResult(q, EDITOR, id, { variant: '優惠標籤', sample_n: 60, value: '0.090', ci_low: '0.050', ci_high: '0.130' }));
    // looks like a winner, but it's before the end date and below the sample → refused
    await expect(withTenant(db, A, (q) => closeExperiment(q, A, id, { action: 'complete', conclusion: 'positive', note: '標籤組的點擊率明顯比較好', today: '2026-12-10' }))).rejects.toMatchObject({ code: 'rule_violation' });
    await expect(withTenant(db, A, (q) => closeExperiment(q, A, id, { action: 'complete', conclusion: 'positive', note: '標籤組的點擊率明顯比較好', today: '2026-12-21' }))).rejects.toMatchObject({ code: 'rule_violation' });
    // stop rule triggered: closes as inconclusive whatever was asked
    await withTenant(db, A, (q) => closeExperiment(q, A, id, { action: 'stop', conclusion: 'positive', note: '錯誤率超過 1%，依停止規則停止；樣本不足無法判定', today: '2026-12-10' }));
    const e = (await withTenant(db, A, (q) => listExperiments(q))).find((x) => x.id === id)!;
    expect(e).toMatchObject({ state: 'stopped', conclusion: 'inconclusive' });
    expect(e.results.map((r) => r.variant).sort()).toEqual(['優惠標籤', '對照組']);
    await expect(withTenant(db, A, (q) => q.query(`delete from experiment_results where experiment_id = $1`, [id]))).rejects.toThrow();
    await expect(withTenant(db, A, (q) => q.query(`update experiments set conclusion = 'positive' where id = $1`, [id]))).rejects.toThrow(/closed/);
    const ev = (await db.query<{ payload: Record<string, unknown> }>(`select payload from outbox where type = 'experiment.completed.v1' and aggregate_id = $1`, [id])).rows[0]!;
    expect(ev.payload).toEqual({ experiment_id: id, conclusion: 'inconclusive', stopped_early: true });
  });

  it('a negative result after the end date with enough sample is recorded as such', async () => {
    const { id } = await withTenant(db, A, (q) => createExperiment(q, EDITOR, { ...plan, key: 'neg-test' }));
    await withTenant(db, A, (q) => registerExperiment(q, A, id, '2026-11-30'));
    for (const v of plan.variants) await withTenant(db, A, (q) => recordResult(q, EDITOR, id, { variant: v, sample_n: 150, value: v === '對照組' ? '0.05' : '0.03', ci_low: '0.01', ci_high: '0.07' }));
    await withTenant(db, A, (q) => closeExperiment(q, A, id, { action: 'complete', conclusion: 'negative', note: '標籤組點擊率較低，區間重疊，偏向無效果或負面', today: '2026-12-21' }));
    expect((await withTenant(db, A, (q) => listExperiments(q))).find((x) => x.id === id)).toMatchObject({ state: 'completed', conclusion: 'negative' });
  });
});

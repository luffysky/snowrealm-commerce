/** Market Radar: licence matrix fails closed, evidence rules, public visibility, calendar confirmation. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addCalendarEvent, listCalendar, listObservations, listSources, localDate, publicObservations, recordObservation,
  reviewCalendarEvent, reviewObservation, reviewSourceLicense, upcomingEvents,
} from '@sr/market-radar';
import { IDS, RADAR_IDS, seedMarketRadar, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const ALL = new Set(['radar:edit', 'radar:manage']);
const A = { tenantId: IDS.tenants.official, userId: IDS.users.official, permissions: ALL };
const EDITOR = { ...A, permissions: new Set(['radar:edit']) };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB, permissions: ALL };
const NOW = new Date('2026-11-29T04:00:00Z');

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('source licence matrix', () => {
  it('seeds a conservative matrix: only first-party data is approved', async () => {
    const s = await withTenant(db, A, (q) => listSources(q, NOW));
    expect(s.length).toBe(12);
    expect(s.filter((x) => x.license_status === 'approved').map((x) => x.key).sort()).toEqual(['affiliate-reports', 'first-party-events']);
    expect(s.find((x) => x.key === 'amazon-best-sellers')).toMatchObject({ license_status: 'restricted', show_rankings: false, show_prices: false });
    expect(await seedMarketRadar(db)).toBe(false); // idempotent
  });

  it('the database refuses use flags on an unapproved source', async () => {
    await expect(withTenant(db, A, (q) => q.query(`update research_sources set allow_public_display = true where id = $1`, [RADAR_IDS.source(3)]))).rejects.toThrow();
  });

  it('approving an external source needs a terms URL; downgrading clears every flag', async () => {
    await expect(withTenant(db, A, (q) => reviewSourceLicense(q, A, RADAR_IDS.source(9), { license_status: 'approved', allow_internal: true, next_review_at: '2027-06-01' })))
      .rejects.toMatchObject({ code: 'rule_violation' });
    await withTenant(db, A, (q) => reviewSourceLicense(q, A, RADAR_IDS.source(9), {
      license_status: 'approved', allow_internal: true, allow_public_display: true, terms_url: 'https://data.gov.tw/license', next_review_at: '2027-06-01' }));
    await withTenant(db, A, (q) => reviewSourceLicense(q, A, RADAR_IDS.source(9), { license_status: 'pending', allow_internal: true, allow_public_display: true, next_review_at: '2026-12-31' }));
    const s = (await withTenant(db, A, (q) => listSources(q, NOW))).find((x) => x.key === 'tw-open-data')!;
    expect(s).toMatchObject({ license_status: 'pending', allow_internal: false, allow_public_display: false });
    const audit = await db.query(`select action from audit_events where resource_ref = $1 order by created_at`, [`research_sources/${RADAR_IDS.source(9)}`]);
    expect(audit.rows.map((r) => (r as { action: string }).action)).toEqual(['radar.source_license.approved', 'radar.source_license.pending']);
  });

  it('only radar:manage reviews licences; another tenant cannot see the matrix', async () => {
    await expect(withTenant(db, A, (q) => reviewSourceLicense(q, EDITOR, RADAR_IDS.source(3), { license_status: 'approved', next_review_at: '2027-01-01' })))
      .rejects.toMatchObject({ code: 'forbidden' });
    expect(await withTenant(db, B, (q) => listSources(q, NOW))).toEqual([]);
    await expect(withTenant(db, B, (q) => reviewSourceLicense(q, B, RADAR_IDS.source(1), { license_status: 'denied', next_review_at: '2027-01-01' })))
      .rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('observations', () => {
  it('external evidence needs a URL, unit and method; unknown sample stays null', async () => {
    await expect(withTenant(db, A, (q) => recordObservation(q, EDITOR, {
      source_id: RADAR_IDS.source(3), market_id: 'TW', metric: '搜尋熱度', value: '55', unit: '', period_start: '2026-11-01', period_end: '2026-10-01', method: '',
    }))).rejects.toMatchObject({ code: 'bad_request', errors: expect.arrayContaining([
      expect.objectContaining({ path: 'unit' }), expect.objectContaining({ path: 'period' }), expect.objectContaining({ path: 'method' }), expect.objectContaining({ path: 'evidence_url' })]) });
    const r = await withTenant(db, A, (q) => recordObservation(q, EDITOR, {
      source_id: RADAR_IDS.source(3), market_id: 'TW', metric: '搜尋熱度「行動電源」', value: '41.5', unit: '指數', period_start: '2026-11-01', period_end: '2026-11-27',
      method: '人工查詢 Google Trends，台灣，過去 30 天', evidence_url: 'https://trends.google.com/trends/explore', sample_size: null,
    }));
    const o = (await withTenant(db, A, (q) => listObservations(q, { status: 'draft' }))).find((x) => x.id === r.id)!;
    expect(o).toMatchObject({ value: '41.5', sample_size: null, status: 'draft' });
  });

  it('cannot verify evidence from a source not approved for internal research (fail closed)', async () => {
    await expect(withTenant(db, A, (q) => reviewObservation(q, A, RADAR_IDS.observation(5), 'verify'))).rejects.toMatchObject({ code: 'rule_violation' });
    await withTenant(db, A, (q) => reviewObservation(q, A, RADAR_IDS.observation(5), 'reject', '來源授權未確認'));
    const rej = await withTenant(db, A, (q) => listObservations(q, { status: 'rejected' }));
    expect(rej.find((x) => x.id === RADAR_IDS.observation(5))?.review_note).toBe('來源授權未確認');
  });

  it('public: only verified rows from public-display sources, with attribution', async () => {
    const pub = await withPublic(db, (q) => publicObservations(q, 'TW'));
    expect(pub.map((p) => p.metric).sort()).toEqual(['外連點擊（合成）', '外連點擊（合成）', '願望清單加入（合成）']); // affiliate report is internal-only
    expect(pub.every((p) => p.source_name === '本站匿名事件')).toBe(true);
    expect(await withPublic(db, (q) => publicObservations(q, 'TW', 'outdoor'))).toHaveLength(1);
    // anonymous cannot read the tables directly
    expect((await withPublic(db, (q) => q.query('select * from market_observations'))).rows).toEqual([]);
    expect((await withPublic(db, (q) => q.query('select * from research_sources'))).rows).toEqual([]);
  });

  it('withdrawing public display hides already-verified numbers at once', async () => {
    await withTenant(db, A, (q) => reviewSourceLicense(q, A, RADAR_IDS.source(1), { license_status: 'approved', allow_internal: true, allow_public_display: false, next_review_at: '2027-05-20' }));
    expect(await withPublic(db, (q) => publicObservations(q, 'TW'))).toEqual([]);
    await withTenant(db, A, (q) => reviewSourceLicense(q, A, RADAR_IDS.source(1), { license_status: 'approved', allow_internal: true, allow_public_display: true, allow_derived: true, next_review_at: '2027-05-20' }));
    expect((await withPublic(db, (q) => publicObservations(q, 'TW'))).length).toBe(3);
  });
});

describe('calendar', () => {
  it('upcoming uses the market’s own date: past events drop out, ongoing ones stay', async () => {
    expect(localDate('Asia/Taipei', new Date('2026-11-29T17:00:00Z'))).toBe('2026-11-30'); // already Monday in Taipei
    const up = await withPublic(db, (q) => upcomingEvents(q, 'TW', { now: NOW, limit: 3 }));
    expect(up.map((e) => e.slug)).toEqual(['cyber-monday', 'double-12', 'christmas']);
    expect(up.every((e) => e.date_status === 'candidate')).toBe(true);
  });

  it('confirming needs an official URL, is audited and queued for Studio without publishing', async () => {
    await expect(withTenant(db, A, (q) => reviewCalendarEvent(q, A, RADAR_IDS.event(5), { action: 'confirm', source_url: 'http://x' }))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(withTenant(db, A, (q) => reviewCalendarEvent(q, EDITOR, RADAR_IDS.event(5), { action: 'confirm', source_url: 'https://www.dgpa.gov.tw/' }))).rejects.toMatchObject({ code: 'forbidden' });
    await withTenant(db, A, (q) => reviewCalendarEvent(q, A, RADAR_IDS.event(5), { action: 'confirm', source_url: 'https://www.dgpa.gov.tw/' }));
    const ev = (await withTenant(db, A, (q) => listCalendar(q, 'TW'))).find((e) => e.id === RADAR_IDS.event(5))!;
    expect(ev).toMatchObject({ date_status: 'confirmed', source_url: 'https://www.dgpa.gov.tw/' });
    const ob = await db.query<{ payload: { auto_publish: boolean } }>(`select payload from outbox where type = 'market.calendar_updated.v1' and aggregate_id = $1`, [RADAR_IDS.event(5)]);
    expect(ob.rows[0]?.payload.auto_publish).toBe(false);
  });

  it('moving a confirmed date sends it back to candidate; cancelled events leave the public list', async () => {
    await withTenant(db, A, (q) => reviewCalendarEvent(q, A, RADAR_IDS.event(5), { action: 'reschedule', starts_on: '2026-12-24', ends_on: '2026-12-25' }));
    const ev = (await withTenant(db, A, (q) => listCalendar(q, 'TW'))).find((e) => e.id === RADAR_IDS.event(5))!;
    expect(ev).toMatchObject({ date_status: 'candidate', starts_on: '2026-12-24', confirmed_at: null, source_url: null });
    await withTenant(db, A, (q) => reviewCalendarEvent(q, A, RADAR_IDS.event(4), { action: 'cancel', note: '平台今年不辦' }));
    const up = await withPublic(db, (q) => upcomingEvents(q, 'TW', { now: NOW }));
    expect(up.some((e) => e.id === RADAR_IDS.event(4))).toBe(false);
  });

  it('adding validates timezone and duplicates; creator tenants are not shown publicly', async () => {
    await expect(withTenant(db, A, (q) => addCalendarEvent(q, EDITOR, { market_id: 'TW', slug: 'x-day', name: 'X 日', kind: 'holiday', starts_on: '2027-03-01', ends_on: '2027-03-01', timezone: 'Mars/Base' })))
      .rejects.toMatchObject({ code: 'bad_request' });
    await withTenant(db, A, (q) => addCalendarEvent(q, EDITOR, { market_id: 'TW', slug: 'womens-day', name: '婦幼節', kind: 'holiday', starts_on: '2027-04-04', ends_on: '2027-04-04', timezone: 'Asia/Taipei' }));
    await expect(withTenant(db, A, (q) => addCalendarEvent(q, EDITOR, { market_id: 'TW', slug: 'womens-day', name: '婦幼節', kind: 'holiday', starts_on: '2027-04-04', ends_on: '2027-04-04', timezone: 'Asia/Taipei' })))
      .rejects.toMatchObject({ code: 'conflict' });
    await withTenant(db, B, (q) => addCalendarEvent(q, B, { market_id: 'TW', slug: 'creator-sale', name: '創作者自辦活動', kind: 'platform_sale', starts_on: '2027-01-05', ends_on: '2027-01-05', timezone: 'Asia/Taipei' }));
    const up = await withPublic(db, (q) => upcomingEvents(q, 'TW', { now: NOW }));
    expect(up.some((e) => e.slug === 'womens-day')).toBe(true);
    expect(up.some((e) => e.slug === 'creator-sale')).toBe(false);
  });
});

/** Surveys & interviews: adults + consent, redaction, one answer per respondent, withdrawal, k-anonymous reports. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONSENT_VERSION, TEMPLATES, closeSurvey, createFromTemplate, getOpenSurvey, listSurveys, openSurvey, recordInterview, redact,
  submitSurvey, surveyReport, textAnswers, validateAnswers, withdrawSurvey,
} from '@sr/market-radar';
import { IDS, TEMPLATE_SNAPSHOT, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const A = { tenantId: IDS.tenants.official, userId: IDS.users.official, permissions: new Set(['radar:edit', 'radar:manage']) };
const EDITOR = { ...A, permissions: new Set(['radar:edit']) };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB, permissions: new Set(['radar:edit', 'radar:manage']) };
const KEY = 'shopping-habits-2026';
const sub = (n: number) => `test-respondent-${String(n).padStart(6, '0')}`;

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('templates and validation', () => {
  it('seed snapshot matches the module templates', () => {
    expect(TEMPLATE_SNAPSHOT.consentVersion).toBe(CONSENT_VERSION);
    expect(TEMPLATE_SNAPSHOT.consumer.questions).toEqual(TEMPLATES['consumer-shopping-v1'].questions);
    expect(TEMPLATE_SNAPSHOT.creator.questions).toEqual(TEMPLATES['creator-interview-v1'].questions);
  });
  it('need and willingness are separate sections', () => {
    const secs = new Set(TEMPLATES['consumer-shopping-v1'].questions.map((q) => q.section));
    expect([...secs].sort()).toEqual(['need', 'profile', 'willingness']);
  });
  it('redacts contact details and ID-like numbers', () => {
    expect(redact('寄到 amy@example.com 或打 0912-345-678，身分證 A123456789，訂單 202611290001')).toBe('寄到 [已移除] 或打 [已移除]，身分證 [已移除]，訂單 [已移除]');
    expect(redact('運費太貴，約 120 元')).toBe('運費太貴，約 120 元');
  });
  it('rejects unknown questions/options and empty submissions', () => {
    const qs = TEMPLATES['consumer-shopping-v1'].questions;
    expect(() => validateAnswers(qs, { q1: '火星購物' })).toThrowError(/作答內容/);
    expect(() => validateAnswers(qs, { q99: 'x' })).toThrowError(/作答內容/);
    expect(() => validateAnswers(qs, { q3: 9 })).toThrowError(/作答內容/);
    expect(() => validateAnswers(qs, {})).toThrowError(/至少回答一題/);
    expect(validateAnswers(qs, { q2: ['規格比較', '規格比較'], q3: '4' })).toEqual({ q2: ['規格比較'], q3: 4 });
  });
});

describe('anonymous submission', () => {
  it('requires 18+ and consent; stores redacted text; one answer per respondent', async () => {
    const base = { key: KEY, consentVersion: CONSENT_VERSION, submitter: sub(1) };
    await expect(withPublic(db, (q) => submitSurvey(q, { ...base, answers: { q1: '比價網站' }, adult: false, consent: true }))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(withPublic(db, (q) => submitSurvey(q, { ...base, answers: { q1: '比價網站' }, adult: true, consent: false }))).rejects.toMatchObject({ code: 'bad_request' });
    const r = await withPublic(db, (q) => submitSurvey(q, { ...base, answers: { q1: '比價網站', q4: '聯絡我 me@x.tw' }, adult: true, consent: true }));
    expect(r.withdraw_code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    await expect(withPublic(db, (q) => submitSurvey(q, { ...base, answers: { q1: '比價網站' }, adult: true, consent: true }))).rejects.toMatchObject({ code: 'conflict' });
    const stored = await db.query<{ t: string; w: string }>(`select answers->>'q4' as t, withdraw_hash as w from survey_responses where submitter_hash = $1`, [sub(1)]);
    expect(stored.rows[0]!.t).toBe('聯絡我 [已移除]');
    expect(stored.rows[0]!.w).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.rows[0]!.w).not.toContain(r.withdraw_code.replace('-', ''));
  });

  it('stale consent text is refused; anonymous cannot read responses or the submitter hash', async () => {
    await expect(withPublic(db, (q) => submitSurvey(q, { key: KEY, consentVersion: 'old', submitter: sub(2), answers: { q1: '比價網站' }, adult: true, consent: true })))
      .rejects.toMatchObject({ code: 'bad_request' });
    expect((await withPublic(db, (q) => q.query('select id, answers from survey_responses'))).rows).toEqual([]); // RLS: no rows
    await expect(withPublic(db, (q) => q.query('select * from survey_responses'))).rejects.toThrow(); // hash columns are not granted at all
    await expect(withTenant(db, A, (q) => q.query('select submitter_hash from survey_responses'))).rejects.toThrow();
    await expect(withPublic(db, (q) => q.query(`insert into survey_responses (tenant_id, survey_id, answers, consent_version) values ($1, (select id from surveys limit 1), '{}', 'x')`, [IDS.tenants.official]))).rejects.toThrow();
  });

  it('withdrawal wipes the answers and removes them from the report', async () => {
    const sid = (await withTenant(db, A, (q) => listSurveys(q))).find((s) => s.key === KEY)!.id;
    const before = await withTenant(db, A, (q) => surveyReport(q, sid));
    const r = await withPublic(db, (q) => submitSurvey(q, { key: KEY, consentVersion: CONSENT_VERSION, submitter: sub(3), answers: { q7: '更少' }, adult: true, consent: true }));
    expect((await withTenant(db, A, (q) => surveyReport(q, sid))).n).toBe(before.n + 1);
    expect(await withPublic(db, (q) => withdrawSurvey(q, r.withdraw_code.toLowerCase()))).toBe(true); // case and dash don't matter
    expect(await withPublic(db, (q) => withdrawSurvey(q, r.withdraw_code))).toBe(false); // one-time
    const after = await withTenant(db, A, (q) => surveyReport(q, sid));
    expect(after.n).toBe(before.n);
    expect(after.withdrawn).toBe(before.withdrawn + 1);
    const wiped = await db.query<{ answers: object; submitter_hash: string | null }>(`select answers, submitter_hash from survey_responses where withdrawn_at is not null`);
    expect(wiped.rows.every((w) => JSON.stringify(w.answers) === '{}' && w.submitter_hash === null)).toBe(true);
  });
});

describe('reports', () => {
  it('suppresses small groups; separates sections; text answers only counted', async () => {
    const sid = (await withTenant(db, A, (q) => listSurveys(q))).find((s) => s.key === KEY)!.id;
    const r = await withTenant(db, A, (q) => surveyReport(q, sid));
    expect(r.k).toBe(5);
    expect(r.suppressed).toBe(false);
    expect(r.sections.map((s) => s.section)).toEqual(['need', 'willingness', 'profile']);
    const q1 = r.sections[0]!.questions.find((q) => q.id === 'q1')!;
    expect(q1.cells.find((c) => c.label === '社群或朋友推薦')).toEqual({ label: '社群或朋友推薦', count: null, pct: null }); // 1 person → hidden
    expect(q1.cells.find((c) => c.label === '比價網站')!.count).toBeGreaterThanOrEqual(5);
    const q3 = r.sections[0]!.questions.find((q) => q.id === 'q3')!;
    expect(q3.mean).toBeGreaterThan(3);
    const q4 = r.sections[0]!.questions.find((q) => q.id === 'q4')!;
    expect(q4.cells).toEqual([]);
    expect(await withTenant(db, A, (q) => textAnswers(q, EDITOR, sid, 'q4')).catch((e) => e.code)).toBe('forbidden');
    const texts = await withTenant(db, A, (q) => textAnswers(q, A, sid, 'q4'));
    expect(texts.every((t) => !/@|09\d{8}/.test(t))).toBe(true);
  });

  it('a survey with fewer than k responses shows nothing', async () => {
    const { id } = await withTenant(db, A, (q) => createFromTemplate(q, EDITOR, { template: 'consumer-shopping-v1', key: 'tiny-survey', target_responses: 50, market_id: 'TW' }));
    await withTenant(db, A, (q) => openSurvey(q, A, id, new Date(Date.now() - 60_000), new Date(Date.now() + 86_400_000)));
    await withPublic(db, (q) => submitSurvey(q, { key: 'tiny-survey', consentVersion: CONSENT_VERSION, submitter: sub(10), answers: { q1: '比價網站' }, adult: true, consent: true }));
    const r = await withTenant(db, A, (q) => surveyReport(q, id));
    expect(r).toMatchObject({ n: 1, suppressed: true });
    expect(r.sections.every((s) => s.questions.every((q) => q.cells.length === 0 && q.answered === null))).toBe(true);
  });
});

describe('lifecycle and isolation', () => {
  it('questions freeze once opened; closed surveys stop accepting and cannot reopen', async () => {
    const s = (await withTenant(db, A, (q) => listSurveys(q))).find((x) => x.key === 'tiny-survey')!;
    await expect(withTenant(db, A, (q) => q.query(`update surveys set questions = '[]' where id = $1`, [s.id]))).rejects.toThrow();
    await expect(withTenant(db, A, (q) => closeSurvey(q, EDITOR, s.id))).rejects.toMatchObject({ code: 'forbidden' });
    await withTenant(db, A, (q) => closeSurvey(q, A, s.id));
    expect(await withPublic(db, (q) => getOpenSurvey(q, 'tiny-survey'))).toBeNull();
    await expect(withTenant(db, A, (q) => q.query(`update surveys set state = 'open' where id = $1`, [s.id]))).rejects.toThrow(/reopen/);
  });

  it('interviews: staff notes with participant codes only; not reachable publicly', async () => {
    const iv = (await withTenant(db, A, (q) => listSurveys(q))).find((x) => x.kind === 'interview')!;
    expect(await withPublic(db, (q) => getOpenSurvey(q, iv.key))).toBeNull();
    await withTenant(db, A, (q) => openSurvey(q, A, iv.id, new Date(Date.now() - 60_000), new Date(Date.now() + 30 * 86_400_000)));
    await expect(withTenant(db, A, (q) => recordInterview(q, EDITOR, iv.id, '王小明', { i1: '用試算表' }))).rejects.toMatchObject({ code: 'bad_request' });
    await withTenant(db, A, (q) => recordInterview(q, EDITOR, iv.id, 'P01', { i1: '用試算表管理連結，電話 0912345678', i3: 5 }));
    await expect(withTenant(db, A, (q) => recordInterview(q, EDITOR, iv.id, 'P01', { i1: '重複' }))).rejects.toMatchObject({ code: 'conflict' });
    const note = await db.query<{ t: string }>(`select answers->>'i1' as t from survey_responses where participant_code = 'P01'`);
    expect(note.rows[0]!.t).toBe('用試算表管理連結，電話 [已移除]');
    await expect(withPublic(db, (q) => submitSurvey(q, { key: iv.key, consentVersion: CONSENT_VERSION, submitter: sub(20), answers: { i3: 4 }, adult: true, consent: true })))
      .rejects.toMatchObject({ code: 'not_found' });
  });

  it('another tenant sees none of the official surveys', async () => {
    expect(await withTenant(db, B, (q) => listSurveys(q))).toEqual([]);
    const sid = (await withTenant(db, A, (q) => listSurveys(q))).find((s) => s.key === KEY)!.id;
    await expect(withTenant(db, B, (q) => surveyReport(q, sid))).rejects.toMatchObject({ code: 'not_found' });
  });
});

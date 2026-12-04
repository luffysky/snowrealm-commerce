import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  aiUsageThisMonth, buildSourceFacts, checkCopyDraftSeo, checkSeo, draftWithRules, EMPTY_FIELDS, factCheck, generateDraft, getPublishedSeo,
  publishEntry, recordAiUsage, saveEntry,
} from '@sr/seo';
import { IDS, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const ALL = new Set(['content:edit', 'content:publish']);
const A = { tenantId: IDS.tenants.official, userId: IDS.users.official, permissions: ALL };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB, permissions: ALL };
const EDITOR = { ...A, permissions: new Set(['content:edit']) };

let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('checklist', () => {
  it('empty fields produce SEO/GEO/AEO warnings', () => {
    const c = checkSeo(EMPTY_FIELDS);
    expect(c.filter((x) => x.level === 'warn').map((x) => x.group).sort()).toEqual(['AEO', 'GEO', 'GEO', 'SEO', 'SEO']);
  });
});

describe('rule-based drafting', () => {
  it('product draft uses only source numbers and covers price + unknown specs', async () => {
    const src = await withPublic(db, (q) => buildSourceFacts(q, 'product', IDS.product(7)));
    const d = draftWithRules(src);
    expect(factCheck(d, src)).toEqual([]);
    expect(d.answer_summary).toContain('NT$45,900');
    expect(d.faqs.length).toBeGreaterThanOrEqual(3);
    expect(checkSeo(d).every((c) => c.level !== 'error')).toBe(true);
  });
  it('missing specs become an honest FAQ answer, not a guess', async () => {
    const src = await withPublic(db, (q) => buildSourceFacts(q, 'product', IDS.product(3)));
    const d = draftWithRules(src);
    const unknown = d.faqs.find((f) => f.a.startsWith('來源目前未提供'));
    expect(unknown?.q).toMatch(/重量|電池|顯示晶片|螢幕更新率/);
  });
  it('category and article drafts pass fact-check', async () => {
    for (const [t, k] of [['category', 'laptops'], ['article', IDS.article(1)], ['home', 'home']] as const) {
      const src = await withPublic(db, (q) => buildSourceFacts(q, t, k));
      expect(factCheck(draftWithRules(src), src), `${t}`).toEqual([]);
    }
  });
});

describe('gateway drafting (mocked endpoint)', () => {
  const reply = (content: unknown, status = 200) => (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status })) as typeof fetch;
  it('fabricated numbers are flagged by fact-check', async () => {
    const src = await withPublic(db, (q) => buildSourceFacts(q, 'product', IDS.product(7)));
    const r = await generateDraft(src, { apiKey: 'k', model: 'test/model', fetchImpl: reply({
      meta_title: 'Kestrel Blade 16 評分 4.8', meta_description: '已售出 1200 台', answer_summary: '最低 NT$45,900', key_facts: [], faqs: [],
    }) });
    expect(r.provider).toBe('gateway:test/model');
    expect(r.warnings.join()).toContain('4.8');
    expect(r.warnings.join()).toContain('1200');
    expect(r.warnings.join()).not.toContain('45900');
  });
  it('rate limits and malformed output surface as errors, nothing is saved', async () => {
    const src = await withPublic(db, (q) => buildSourceFacts(q, 'home', 'home'));
    await expect(generateDraft(src, { apiKey: 'k', model: 'm', fetchImpl: reply({}, 429) })).rejects.toMatchObject({ code: 'rate_limited' });
    const bad = (async () => new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }))) as typeof fetch;
    await expect(generateDraft(src, { apiKey: 'k', model: 'm', fetchImpl: bad })).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('without a key the rule drafter is used', async () => {
    const src = await withPublic(db, (q) => buildSourceFacts(q, 'home', 'home'));
    expect((await generateDraft(src, {})).provider).toBe('rules');
  });
});

describe('draft → publish', () => {
  const fields = (title: string) => ({ ...EMPTY_FIELDS, meta_title: title, answer_summary: '摘要', faqs: [{ q: '問題是什麼？', a: '這是答案。' }] });

  it('drafts are private; publishing makes a public snapshot', async () => {
    await withTenant(db, A, (q) => saveEntry(q, A, { type: 'category', key: 'laptops', base_version: 0, fields: fields('草稿標題') }));
    expect(await withPublic(db, (q) => getPublishedSeo(q, 'snowrealm-official', 'category', 'laptops'))).toBeNull();
    await withTenant(db, A, (q) => publishEntry(q, A, 'category', 'laptops', 1));
    expect((await withPublic(db, (q) => getPublishedSeo(q, 'snowrealm-official', 'category', 'laptops')))?.meta_title).toBe('草稿標題');
  });
  it('editing after publish keeps the old snapshot public until republished', async () => {
    await withTenant(db, A, (q) => saveEntry(q, A, { type: 'category', key: 'laptops', base_version: 1, fields: fields('新標題') }));
    expect((await withPublic(db, (q) => getPublishedSeo(q, 'snowrealm-official', 'category', 'laptops')))?.meta_title).toBe('草稿標題');
  });
  it('stale versions conflict; editors cannot publish', async () => {
    await expect(withTenant(db, A, (q) => saveEntry(q, A, { type: 'category', key: 'laptops', base_version: 1, fields: fields('x') }))).rejects.toMatchObject({ code: 'conflict' });
    await expect(withTenant(db, A, (q) => publishEntry(q, EDITOR, 'category', 'laptops', 2))).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('invalid fields are rejected (e.g. external canonical)', async () => {
    await expect(withTenant(db, A, (q) => saveEntry(q, A, { type: 'home', key: 'home', base_version: 0, fields: { ...fields('x'), canonical_path: 'https://evil.example/' } })))
      .rejects.toMatchObject({ code: 'bad_request' });
  });
  it('other tenants cannot see drafts', async () => {
    const n = await withTenant(db, B, async (q) => (await q.query<{ n: number }>(`select count(*)::int as n from seo_entries`)).rows[0]!.n);
    expect(n).toBe(0);
    await expect(withTenant(db, B, (q) => q.query(`update seo_published set data = '{}'::jsonb`))).resolves.toBeDefined();
    expect((await withPublic(db, (q) => getPublishedSeo(q, 'snowrealm-official', 'category', 'laptops')))?.meta_title).toBe('草稿標題'); // B's update touched 0 rows
  });
  it('AI usage is counted per workspace', async () => {
    await withTenant(db, A, (q) => recordAiUsage(q, A, 'seo/home/home', 'rules'));
    expect(await withTenant(db, A, (q) => aiUsageThisMonth(q))).toBe(1);
    expect(await withTenant(db, B, (q) => aiUsageThisMonth(q))).toBe(0);
  });
});

describe('copy draft SEO guidance', () => {
  it('does not treat empty draft or source labels as verified SEO evidence', () => {
    const empty = checkCopyDraftSeo('', '');
    expect(empty.every(c => c.level === 'warn')).toBe(true);
    const withSource = checkCopyDraftSeo('筆電選購指南', '來源：官方規格表');
    expect(withSource.find(c => c.id === 'facts')?.level).toBe('warn');
    expect(withSource.find(c => c.id === 'desc')?.level).toBe('warn');
  });
  it('recognizes question headings with answers and structure', () => {
    const checks = checkCopyDraftSeo('如何選擇適合自己的筆電與工作設備', '先依需求選擇。\n\n## 如何選擇？\n依用途比較。\n\n## 如何比較？\n查看規格。');
    expect(checks.find(c => c.id === 'structure')?.level).toBe('ok');
    expect(checks.find(c => c.id === 'faq')?.level).toBe('ok');
    expect(checkCopyDraftSeo('問題', '## 如何選擇？\n## 如何比較？').find(c => c.id === 'faq')?.level).toBe('warn');
  });
});

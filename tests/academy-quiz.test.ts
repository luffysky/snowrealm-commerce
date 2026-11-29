/** Academy quizzes: answers are approved content, graded on the server, never sent to readers; completion certificates are self-only. */
import { beforeEach, describe, expect, it } from 'vitest';
import { getLesson, issueCertificates, lessonQuiz, myCertificates, setCertificateOnSite, setLessonDone, siteCertificates, submitQuiz } from '@sr/academy';
import { Blocks, getPublicArticle, parseDraftText, blocksToDraftText } from '@sr/content';
import { ACADEMY_IDS, IDS, withPublic, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const L = ACADEMY_IDS.lesson;
const asB = <T>(db: Db, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, B, fn);

describe('quiz block', () => {
  it('authoring syntax round-trips; the answer must be one of 2–4 options; at most 3 per article', () => {
    const b = parseDraftText('?? 揭露放哪裡？ | 頁尾 | *連結之前 | 不用');
    expect(b).toEqual([{ type: 'quiz', question: '揭露放哪裡？', options: ['頁尾', '連結之前', '不用'], answer: 1 }]);
    expect(blocksToDraftText(b)).toBe('?? 揭露放哪裡？ | 頁尾 | *連結之前 | 不用');
    expect(Blocks.safeParse([{ type: 'quiz', question: 'x', options: ['a', 'b'], answer: 2 }]).success).toBe(false);
    expect(Blocks.safeParse([{ type: 'quiz', question: 'x', options: ['a'], answer: 0 }]).success).toBe(false);
    const four = Array.from({ length: 4 }, () => ({ type: 'quiz', question: 'x', options: ['a', 'b'], answer: 0 }));
    expect(Blocks.safeParse(four).success).toBe(false);
  });
});

describe('academy quiz and certificates', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('readers never receive answers or explanations (lesson page, API)', async () => {
    const l = await withPublic(db, (q) => getLesson(q, 'creator-starter', 'creator-affiliate-basics'));
    const quiz = (l.blocks as Array<Record<string, unknown>>).filter((b) => b.type === 'quiz');
    expect(quiz).toHaveLength(1);
    expect(quiz[0]).toEqual({ type: 'quiz', question: expect.any(String), options: expect.any(Array) });
    expect(JSON.stringify(l)).not.toContain('本站不換連結也不抽佣'); // the explanation
    expect(await asB(db, (q) => lessonQuiz(q, L(2)))).toHaveLength(2);
  });

  it('grades on the server; a wrong attempt reveals neither the answer nor the explanation; retry is allowed', async () => {
    const wrong = await asB(db, (q) => submitQuiz(q, B, L(1), [0]));
    expect(wrong).toMatchObject({ passed: false, correct: 0, total: 1, items: [{ index: 0, correct: false, explain: null }] });
    const right = await asB(db, (q) => submitQuiz(q, B, L(1), [1]));
    expect(right).toMatchObject({ passed: true, correct: 1, items: [{ correct: true, explain: expect.stringContaining('不換連結') }] });
    await expect(asB(db, (q) => submitQuiz(q, B, L(1), []))).rejects.toMatchObject({ code: 'bad_request' });
    await expect(asB(db, (q) => submitQuiz(q, B, L(3), [0]))).rejects.toMatchObject({ code: 'rule_violation' }); // lesson 3 has no quiz
    await expect(asB(db, (q) => submitQuiz(q, B, L(4), [0]))).rejects.toMatchObject({ code: 'not_found' }); // draft lesson
  });

  it('a certificate needs every lesson read and every quiz passed; it is issued once and is private', async () => {
    for (const n of [1, 2, 3]) await asB(db, (q) => setLessonDone(q, B, L(n), true));
    expect(await asB(db, (q) => myCertificates(q))).toEqual([]); // quizzes not passed yet
    await asB(db, (q) => submitQuiz(q, B, L(1), [1]));
    await asB(db, (q) => submitQuiz(q, B, L(2), [1, 1])); // second answer wrong
    expect(await asB(db, (q) => myCertificates(q))).toEqual([]);
    await asB(db, (q) => submitQuiz(q, B, L(2), [1, 0]));
    const certs = await asB(db, (q) => myCertificates(q));
    expect(certs).toMatchObject([{ course_slug: 'creator-starter', show_on_site: false }]);
    expect(await asB(db, (q) => issueCertificates(q, B))).toEqual([]); // not issued twice
    expect(await withTenant(db, OFF, (q) => myCertificates(q))).toEqual([]);
    expect((await withPublic(db, (q) => q.query(`select * from academy_certificates`))).rows).toEqual([]);
    expect((await withPublic(db, (q) => q.query(`select * from academy_quiz_attempts`))).rows).toEqual([]);
  });

  it('a certificate shows on the brand site only when its owner opts in (course title only)', async () => {
    for (const n of [1, 2, 3]) await asB(db, (q) => setLessonDone(q, B, L(n), true));
    await asB(db, (q) => submitQuiz(q, B, L(1), [1]));
    await asB(db, (q) => submitQuiz(q, B, L(2), [1, 0]));
    expect(await withPublic(db, (q) => siteCertificates(q, 'creator-b'))).toEqual([]);
    await asB(db, (q) => setCertificateOnSite(q, B, 'creator-starter', true));
    expect(await withPublic(db, (q) => siteCertificates(q, 'creator-b'))).toEqual([{ course_slug: 'creator-starter', course_title: '創作者入門（合成）' }]);
    await expect(withTenant(db, OFF, (q) => setCertificateOnSite(q, OFF, 'creator-starter', true))).rejects.toMatchObject({ code: 'not_found' });
    await expect(asB(db, (q) => q.query(`update academy_certificates set issued_at = now() - interval '1 year'`))).rejects.toThrow(/permission denied/);
  });

  it('journal articles with a quiz block also hide the answer', async () => {
    const blocks = [{ type: 'p', text: '內容' }, { type: 'quiz', question: '問', options: ['甲', '乙'], answer: 1, explain: '秘密說明' }];
    await db.query(`update article_versions set blocks = $2 where article_id = $1 and version = 1`, [IDS.article(1), JSON.stringify(blocks)]);
    const a = await withPublic(db, (q) => getPublicArticle(q, 'snowrealm-official', 'laptop-buying-guide-2026'));
    expect(JSON.stringify(a.blocks)).not.toMatch(/answer|秘密說明/);
  });
});

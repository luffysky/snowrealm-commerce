/** Academy (SPEC §07/§28): lessons are approved articles on their own channel; readers see published only; progress is self-only. */
import { beforeEach, describe, expect, it } from 'vitest';
import { addLesson, createCourse, getCourse, getLesson, lessonCandidates, listCourses, listOwnCourses, moveLesson, myProgress, removeLesson, setCourseStatus, setLessonDone } from '@sr/academy';
import { listJournal, searchArticles } from '@sr/content';
import { ACADEMY_IDS, IDS, withPublic, withTenant, type Db } from '@sr/db';
import { getPublicSite } from '@sr/sites';
import { freshDb } from './helpers.ts';

const OFF = { tenantId: IDS.tenants.official, userId: IDS.users.official };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB };
const pub = <T>(db: Db, fn: Parameters<typeof withPublic<T>>[1]) => withPublic(db, fn);

describe('academy', () => {
  let db: Db;
  beforeEach(async () => { db = await freshDb(); });

  it('readers see the published course with its published lessons in order; drafts stay hidden', async () => {
    expect(await pub(db, (q) => listCourses(q))).toEqual([{ slug: 'creator-starter', title: '創作者入門（合成）', summary: expect.any(String), lesson_count: 3 }]);
    const c = await pub(db, (q) => getCourse(q, 'creator-starter'));
    expect(c.lessons.map((l) => l.slug)).toEqual(['creator-affiliate-basics', 'disclosure-rules', 'brand-site-first-publish']);
    const l = await pub(db, (q) => getLesson(q, 'creator-starter', 'disclosure-rules'));
    expect(l).toMatchObject({ index: 2, total: 3, prev: { slug: 'creator-affiliate-basics' }, next: { slug: 'brand-site-first-publish' }, version: 1 });
    await expect(pub(db, (q) => getLesson(q, 'creator-starter', 'reading-your-reports'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('lessons never show up in the journal, journal search or a creator site', async () => {
    const journal = await pub(db, (q) => listJournal(q, { officialSlug: 'snowrealm-official', limit: 50 }));
    expect(journal.some((a) => a.slug === 'disclosure-rules')).toBe(false);
    expect(await pub(db, (q) => searchArticles(q, { query: '合作揭露', officialSlug: 'snowrealm-official' }))).toEqual([]);
    const site = await pub(db, (q) => getPublicSite(q, 'creator-b'));
    expect(site.articles.every((a) => !a.slug.includes('disclosure'))).toBe(true);
  });

  it('an unpublished course disappears for readers', async () => {
    await withTenant(db, OFF, (q) => setCourseStatus(q, OFF, ACADEMY_IDS.course, 'draft'));
    expect(await pub(db, (q) => listCourses(q))).toEqual([]);
    await expect(pub(db, (q) => getCourse(q, 'creator-starter'))).rejects.toMatchObject({ code: 'not_found' });
    expect((await pub(db, (q) => q.query(`select * from academy_lessons`))).rows).toEqual([]);
  });

  it('a course needs a published lesson before it can go public', async () => {
    const id = await withTenant(db, OFF, (q) => createCourse(q, OFF, { slug: 'empty-course', title: '<b>空</b>課程' }));
    expect((await withTenant(db, OFF, (q) => listOwnCourses(q))).find((c) => c.id === id)?.title).toBe('空課程');
    await expect(withTenant(db, OFF, (q) => setCourseStatus(q, OFF, id, 'published'))).rejects.toMatchObject({ code: 'rule_violation' });
    await expect(withTenant(db, OFF, (q) => createCourse(q, OFF, { slug: 'creator-starter', title: 'dup' }))).rejects.toMatchObject({ code: 'conflict' });
  });

  it('adding a journal article as a lesson moves it to the academy channel; removing returns it to the journal', async () => {
    const id = await withTenant(db, OFF, (q) => createCourse(q, OFF, { slug: 'buying-101', title: '選購 101' }));
    const cand = await withTenant(db, OFF, (q) => lessonCandidates(q));
    const guide = cand.find((a) => a.slug === 'laptop-buying-guide-2026')!;
    expect(guide.channel).toBe('journal');
    await withTenant(db, OFF, (q) => addLesson(q, OFF, id, guide.article_id));
    await withTenant(db, OFF, (q) => setCourseStatus(q, OFF, id, 'published'));
    expect((await pub(db, (q) => listJournal(q, { officialSlug: 'snowrealm-official', limit: 50 }))).some((a) => a.slug === 'laptop-buying-guide-2026')).toBe(false);
    expect((await pub(db, (q) => getCourse(q, 'buying-101'))).lessons.map((l) => l.slug)).toEqual(['laptop-buying-guide-2026']);
    await expect(withTenant(db, OFF, (q) => addLesson(q, OFF, ACADEMY_IDS.course, guide.article_id))).rejects.toMatchObject({ code: 'conflict' });
    await withTenant(db, OFF, (q) => removeLesson(q, OFF, id, guide.article_id));
    expect((await pub(db, (q) => listJournal(q, { officialSlug: 'snowrealm-official', limit: 50 }))).some((a) => a.slug === 'laptop-buying-guide-2026')).toBe(true);
  });

  it('lessons can be reordered', async () => {
    await withTenant(db, OFF, (q) => moveLesson(q, OFF, ACADEMY_IDS.course, ACADEMY_IDS.lesson(3), 'up'));
    expect((await pub(db, (q) => getCourse(q, 'creator-starter'))).lessons.map((l) => l.slug))
      .toEqual(['creator-affiliate-basics', 'brand-site-first-publish', 'disclosure-rules']);
  });

  it('only the official workspace manages courses; a creator workspace cannot, even as owner', async () => {
    await expect(withTenant(db, B, (q) => createCourse(q, B, { slug: 'b-course', title: 'B 的課' }))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(withTenant(db, B, (q) => setCourseStatus(q, B, ACADEMY_IDS.course, 'draft'))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(withTenant(db, B, (q) => addLesson(q, B, ACADEMY_IDS.course, IDS.article(5)))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(withTenant(db, OFF, (q) => addLesson(q, OFF, ACADEMY_IDS.course, IDS.article(5)))).rejects.toMatchObject({ code: 'not_found' }); // B's article
  });

  it('a published course of a non-official tenant is never public (DB policy)', async () => {
    await db.query(`insert into academy_courses (tenant_id, slug, title, status) values ($1, 'sneaky', 'x', 'published')`, [IDS.tenants.creatorB]);
    expect((await pub(db, (q) => listCourses(q))).map((c) => c.slug)).toEqual(['creator-starter']);
  });

  it('progress is the creator\'s own, per workspace, and only for published lessons', async () => {
    await withTenant(db, B, (q) => setLessonDone(q, B, ACADEMY_IDS.lesson(1), true));
    await withTenant(db, B, (q) => setLessonDone(q, B, ACADEMY_IDS.lesson(1), true)); // idempotent
    const p = await withTenant(db, B, (q) => myProgress(q));
    expect(p[0]).toMatchObject({ slug: 'creator-starter', done: 1, total: 3 });
    await expect(withTenant(db, B, (q) => setLessonDone(q, B, ACADEMY_IDS.lesson(4), true))).rejects.toMatchObject({ code: 'not_found' }); // draft
    expect((await withTenant(db, OFF, (q) => myProgress(q)))[0]!.done).toBe(0);
    expect((await withTenant(db, OFF, (q) => q.query(`select * from academy_progress`))).rows).toEqual([]);
    expect((await pub(db, (q) => q.query(`select * from academy_progress`))).rows).toEqual([]);
    await withTenant(db, B, (q) => setLessonDone(q, B, ACADEMY_IDS.lesson(1), false));
    expect((await withTenant(db, B, (q) => myProgress(q)))[0]!.done).toBe(0);
  });

  it('lesson content goes through the content workflow: the published version is approved and hash-bound', async () => {
    const r = (await db.query<{ approved_hash: string; content_hash: string; channel: string }>(
      `select a.approved_hash, v.content_hash, a.channel from articles a join article_versions v on v.article_id = a.id and v.version = a.published_version where a.id = $1`,
      [ACADEMY_IDS.lesson(2)])).rows[0]!;
    expect(r.channel).toBe('academy');
    expect(r.approved_hash).toBe(r.content_hash);
  });
});

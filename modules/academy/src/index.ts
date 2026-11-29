import { ProblemError } from '@sr/contracts';
import { publicBlocks, type Block } from '@sr/content';
import type { Queryable } from '@sr/db';

/**
 * Academy, first step (SPEC §07/§28). Courses group ordinary articles on the `academy` channel, so lessons go through
 * the content workflow (draft → review → approval bound to the content hash → publish). Readers only see published
 * courses and published lessons. Progress is a creator's own tick list inside their workspace; readers are not tracked.
 */
const SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/;

export interface CourseCard { slug: string; title: string; summary: string; lesson_count: number }
export interface LessonRef { article_id: string; slug: string; title: string; excerpt: string; published: boolean }
export interface CourseDetail extends CourseCard { lessons: LessonRef[] }

const clean = (s: string, max: number) => String(s ?? '').normalize('NFC').replace(/[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩]/g, ' ')
  .replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

// ── public (withPublic, or withTenant for a creator: published courses are visible to everyone) ──
export async function listCourses(q: Queryable): Promise<CourseCard[]> {
  return (await q.query<CourseCard>(
    `select c.slug, c.title, c.summary,
            (select count(*)::int from academy_lessons l join articles a on a.id = l.article_id
              where l.course_id = c.id and a.published_version is not null and a.status <> 'archived') as lesson_count
       from academy_courses c where c.status = 'published' order by c.sort, c.title`)).rows;
}

/** A published course with its published lessons, in order. */
export async function getCourse(q: Queryable, slug: string): Promise<CourseDetail> {
  if (!SLUG.test(slug)) throw new ProblemError('not_found', 'course not found');
  const c = (await q.query<{ id: string; slug: string; title: string; summary: string }>(
    `select id, slug, title, summary from academy_courses where slug = $1 and status = 'published'`, [slug])).rows[0];
  if (!c) throw new ProblemError('not_found', 'course not found');
  const lessons = (await q.query<LessonRef>(
    `select a.id as article_id, a.slug, v.title, v.excerpt, true as published
       from academy_lessons l join articles a on a.id = l.article_id
       join article_versions v on v.article_id = a.id and v.version = a.published_version
      where l.course_id = $1 and a.published_version is not null and a.status <> 'archived' and a.channel = 'academy'
      order by l.sort, a.slug`, [c.id])).rows;
  return { slug: c.slug, title: c.title, summary: c.summary, lesson_count: lessons.length, lessons };
}

export interface Lesson {
  article_id: string; slug: string; title: string; excerpt: string; blocks: unknown[]; source_refs: Array<{ label: string; url?: string }>;
  version: number; published_at: string;
  course: { slug: string; title: string }; index: number; total: number;
  prev: { slug: string; title: string } | null; next: { slug: string; title: string } | null;
  /** The course's published lessons in order (for the outline). */
  lessons: Array<{ slug: string; title: string }>;
}

/** One published lesson (the article's published version) with its place in the course. */
export async function getLesson(q: Queryable, courseSlug: string, lessonSlug: string): Promise<Lesson> {
  const course = await getCourse(q, courseSlug);
  const i = course.lessons.findIndex((l) => l.slug === lessonSlug);
  if (i < 0) throw new ProblemError('not_found', 'lesson not found');
  const ref = course.lessons[i]!;
  const a = (await q.query<{ blocks: unknown[]; source_refs: Lesson['source_refs']; version: number; published_at: string }>(
    `select v.blocks, v.source_refs, a.published_version as version, a.published_at
       from articles a join article_versions v on v.article_id = a.id and v.version = a.published_version where a.id = $1`, [ref.article_id])).rows[0]!;
  const near = (j: number) => (course.lessons[j] ? { slug: course.lessons[j]!.slug, title: course.lessons[j]!.title } : null);
  return {
    article_id: ref.article_id, slug: ref.slug, title: ref.title, excerpt: ref.excerpt, blocks: publicBlocks(a.blocks as Block[]), source_refs: a.source_refs,
    version: a.version, published_at: new Date(a.published_at).toISOString(),
    course: { slug: course.slug, title: course.title }, index: i + 1, total: course.lessons.length, prev: near(i - 1), next: near(i + 1),
    lessons: course.lessons.map((x) => ({ slug: x.slug, title: x.title })),
  };
}

// ── course management (withTenant, needs academy:manage; RLS keeps it to the caller's tenant) ──
export interface ManagedCourse { id: string; slug: string; title: string; summary: string; status: 'draft' | 'published'; sort: number;
  lessons: Array<{ article_id: string; slug: string; title: string; status: string; published: boolean; sort: number }> }

export async function listOwnCourses(q: Queryable): Promise<ManagedCourse[]> {
  const courses = (await q.query<Omit<ManagedCourse, 'lessons'>>(
    `select id, slug, title, summary, status, sort from academy_courses where tenant_id = app_tenant_id() order by sort, title`)).rows;
  const lessons = (await q.query<ManagedCourse['lessons'][number] & { course_id: string }>(
    `select l.course_id, l.article_id, a.slug, v.title, a.status, a.published_version is not null as published, l.sort
       from academy_lessons l join articles a on a.id = l.article_id join article_versions v on v.article_id = a.id and v.version = a.current_version
      where l.tenant_id = app_tenant_id() order by l.sort, a.slug`)).rows;
  return courses.map((c) => ({ ...c, lessons: lessons.filter((l) => l.course_id === c.id).map(({ course_id: _c, ...l }) => l) }));
}

/** Own articles that could become lessons: not yet in any course. */
export async function lessonCandidates(q: Queryable): Promise<Array<{ article_id: string; slug: string; title: string; status: string; channel: string }>> {
  return (await q.query<{ article_id: string; slug: string; title: string; status: string; channel: string }>(
    `select a.id as article_id, a.slug, v.title, a.status, a.channel
       from articles a join article_versions v on v.article_id = a.id and v.version = a.current_version
      where a.tenant_id = app_tenant_id() and a.status <> 'archived'
        and not exists (select 1 from academy_lessons l where l.article_id = a.id)
      order by a.updated_at desc limit 100`)).rows;
}

type Ctx = { tenantId: string; userId: string };
/** Transactional outbox (SPEC §21): IDs only. */
const emit = (q: Queryable, ctx: Ctx, type: string, aggregate: string, payload: Record<string, string>) =>
  q.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values (gen_random_uuid(), $1, $2, $3, 1, $4)`,
    [ctx.tenantId, aggregate, type, JSON.stringify(payload)]);
const audit = (q: Queryable, ctx: Ctx, action: string, ref: string) =>
  q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`, [ctx.tenantId, ctx.userId, action, ref]);

/** Academy courses belong to the platform: only an official workspace can create or publish them. */
async function assertOfficial(q: Queryable) {
  const t = (await q.query<{ kind: string }>(`select kind from tenants where id = app_tenant_id()`)).rows[0];
  if (t?.kind !== 'official') throw new ProblemError('forbidden', '只有官方工作空間可以管理學院課程');
}

export async function createCourse(q: Queryable, ctx: Ctx, input: { slug: string; title: string; summary?: string }): Promise<string> {
  await assertOfficial(q);
  const slug = String(input.slug ?? '').trim().toLowerCase();
  if (!SLUG.test(slug)) throw new ProblemError('bad_request', '課程代稱只能用小寫英文、數字與連字號');
  const title = clean(input.title, 60);
  if (!title) throw new ProblemError('bad_request', '請填寫課程名稱');
  const taken = await q.query(`select 1 from academy_courses where slug = $1`, [slug]);
  if (taken.rows.length) throw new ProblemError('conflict', '這個課程代稱已被使用');
  const id = (await q.query<{ id: string }>(
    `insert into academy_courses (tenant_id, slug, title, summary, sort) values ($1,$2,$3,$4,(select coalesce(max(sort),0)+1 from academy_courses where tenant_id = $1)) returning id`,
    [ctx.tenantId, slug, title, clean(input.summary ?? '', 300)])).rows[0]!.id;
  await audit(q, ctx, 'academy.course_create', `academy_courses/${id}`);
  return id;
}

export async function setCourseStatus(q: Queryable, ctx: Ctx, courseId: string, status: 'draft' | 'published'): Promise<void> {
  await assertOfficial(q);
  const c = (await q.query<{ id: string }>(`select id from academy_courses where id = $1 and tenant_id = app_tenant_id() for update`, [courseId])).rows[0];
  if (!c) throw new ProblemError('not_found', 'course not found');
  if (status === 'published') {
    const n = (await q.query<{ n: number }>(
      `select count(*)::int as n from academy_lessons l join articles a on a.id = l.article_id where l.course_id = $1 and a.published_version is not null`, [courseId])).rows[0]!.n;
    if (n === 0) throw new ProblemError('rule_violation', '課程至少要有一個已發布的章節才能公開');
  }
  const was = (await q.query<{ status: string }>(`select status from academy_courses where id = $1`, [courseId])).rows[0]!.status;
  await q.query(`update academy_courses set status = $2, updated_at = now() where id = $1`, [courseId, status]);
  await audit(q, ctx, `academy.course_${status === 'published' ? 'publish' : 'unpublish'}`, `academy_courses/${courseId}`);
  if (status === 'published' && was !== 'published') await emit(q, ctx, 'academy.course_published.v1', courseId, { course_id: courseId });
}

/**
 * Adds an own article as the last lesson. The article moves to the academy channel (it leaves the journal);
 * it is still published only through the content workflow.
 */
export async function addLesson(q: Queryable, ctx: Ctx, courseId: string, articleId: string): Promise<void> {
  await assertOfficial(q);
  const c = (await q.query(`select 1 from academy_courses where id = $1 and tenant_id = app_tenant_id()`, [courseId])).rows[0];
  if (!c) throw new ProblemError('not_found', 'course not found');
  const a = (await q.query<{ id: string }>(`select id from articles where id = $1 and tenant_id = app_tenant_id() and status <> 'archived' for update`, [articleId])).rows[0];
  if (!a) throw new ProblemError('not_found', '找不到這篇文章');
  const inCourse = await q.query(`select 1 from academy_lessons where article_id = $1`, [articleId]);
  if (inCourse.rows.length) throw new ProblemError('conflict', '這篇文章已經在其他課程裡');
  await q.query(`insert into academy_lessons (course_id, tenant_id, article_id, sort) values ($1,$2,$3,(select coalesce(max(sort),0)+1 from academy_lessons where course_id = $1))`,
    [courseId, ctx.tenantId, articleId]);
  await q.query(`update articles set channel = 'academy', updated_at = now() where id = $1`, [articleId]);
  await audit(q, ctx, 'academy.lesson_add', `academy_courses/${courseId}#${articleId}`);
  const live = (await q.query(`select 1 from academy_courses c, articles a where c.id = $1 and c.status = 'published' and a.id = $2 and a.published_version is not null`, [courseId, articleId])).rows.length;
  if (live) await emit(q, ctx, 'academy.lesson_added.v1', courseId, { course_id: courseId, article_id: articleId });
}

/** Removes a lesson; the article goes back to the journal channel (unchanged otherwise). */
export async function removeLesson(q: Queryable, ctx: Ctx, courseId: string, articleId: string): Promise<void> {
  const d = await q.query(`delete from academy_lessons where course_id = $1 and article_id = $2 and tenant_id = app_tenant_id() returning 1`, [courseId, articleId]);
  if (!d.rows.length) throw new ProblemError('not_found', 'lesson not found');
  await q.query(`update articles set channel = 'journal', updated_at = now() where id = $1`, [articleId]);
  await audit(q, ctx, 'academy.lesson_remove', `academy_courses/${courseId}#${articleId}`);
}

/** Drag-and-drop reorder: the full new order of the course's lesson article IDs (must be the same set). */
export async function reorderLessons(q: Queryable, ctx: Ctx, courseId: string, articleIds: unknown): Promise<void> {
  await assertOfficial(q);
  const cur = (await q.query<{ article_id: string }>(`select article_id from academy_lessons where course_id = $1 and tenant_id = app_tenant_id() for update`, [courseId])).rows.map((r) => r.article_id);
  if (cur.length === 0) throw new ProblemError('not_found', 'course not found');
  const ok = Array.isArray(articleIds) && articleIds.length === cur.length && new Set(articleIds).size === cur.length && articleIds.every((x) => typeof x === 'string' && cur.includes(x));
  if (!ok) throw new ProblemError('bad_request', '排序資料不正確，請重新整理後再試');
  for (const [k, id] of (articleIds as string[]).entries()) await q.query(`update academy_lessons set sort = $3 where course_id = $1 and article_id = $2`, [courseId, id, k + 1]);
  await audit(q, ctx, 'academy.lesson_reorder', `academy_courses/${courseId}`);
}

export async function moveLesson(q: Queryable, ctx: Ctx, courseId: string, articleId: string, dir: 'up' | 'down'): Promise<void> {
  const rows = (await q.query<{ article_id: string; sort: number }>(
    `select article_id, sort from academy_lessons where course_id = $1 and tenant_id = app_tenant_id() order by sort, article_id for update`, [courseId])).rows;
  const i = rows.findIndex((r) => r.article_id === articleId);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= rows.length) return;
  [rows[i], rows[j]] = [rows[j]!, rows[i]!];
  for (const [k, r] of rows.entries()) await q.query(`update academy_lessons set sort = $3 where course_id = $1 and article_id = $2`, [courseId, r.article_id, k + 1]);
  await audit(q, ctx, 'academy.lesson_move', `academy_courses/${courseId}#${articleId}`);
}

// ── progress (withTenant; RLS: own rows in own workspace only) ──
export interface CourseProgress { slug: string; title: string; done: number; total: number; certified: boolean;
  lessons: Array<{ article_id: string; slug: string; title: string; done: boolean;
    quiz: { total: number; passed: boolean; correct: number | null; questions: QuizQuestion[] } | null }> }

export async function myProgress(q: Queryable): Promise<CourseProgress[]> {
  const done = new Set((await q.query<{ article_id: string }>(`select article_id from academy_progress`)).rows.map((r) => r.article_id));
  const attempts = new Map((await q.query<{ article_id: string; passed: boolean; correct: number; version: number }>(
    `select article_id, passed, correct, version from academy_quiz_attempts`)).rows.map((r) => [r.article_id, r]));
  const certified = new Set((await q.query<{ slug: string }>(`select c.slug from academy_certificates ac join academy_courses c on c.id = ac.course_id`)).rows.map((r) => r.slug));
  const out: CourseProgress[] = [];
  for (const c of await listCourses(q)) {
    const d = await getCourse(q, c.slug);
    const lessons = [];
    for (const l of d.lessons) {
      const { version, quizzes } = await publishedLesson(q, l.article_id);
      const att = attempts.get(l.article_id);
      const current = att && att.version === version ? att : null; // an attempt on an older version no longer counts
      lessons.push({ article_id: l.article_id, slug: l.slug, title: l.title, done: done.has(l.article_id),
        quiz: quizzes.length ? { total: quizzes.length, passed: !!current?.passed, correct: current?.correct ?? null,
          questions: quizzes.map((x, i) => ({ index: i, question: x.question, options: x.options })) } : null });
    }
    out.push({ slug: c.slug, title: c.title, done: lessons.filter((l) => l.done).length, total: lessons.length, certified: certified.has(c.slug), lessons });
  }
  return out;
}

/** Ticks a published lesson off for the signed-in user in their own workspace. Idempotent. */
export async function setLessonDone(q: Queryable, ctx: Ctx, articleId: string, done: boolean): Promise<void> {
  if (done) {
    const ok = await q.query(
      `select 1 from academy_lessons l join academy_courses c on c.id = l.course_id join articles a on a.id = l.article_id
        where l.article_id = $1 and c.status = 'published' and a.published_version is not null`, [articleId]);
    if (!ok.rows.length) throw new ProblemError('not_found', 'lesson not found');
    await q.query(`insert into academy_progress (tenant_id, user_id, article_id) values ($1,$2,$3) on conflict do nothing`, [ctx.tenantId, ctx.userId, articleId]);
    await issueCertificates(q, ctx);
  } else {
    await q.query(`delete from academy_progress where article_id = $1`, [articleId]);
  }
}

/** Published courses and lessons for the sitemap. */
export async function academySitemap(q: Queryable): Promise<Array<{ path: string; lastModified: string }>> {
  const out: Array<{ path: string; lastModified: string }> = [];
  for (const c of await listCourses(q)) {
    out.push({ path: `/academy/${c.slug}`, lastModified: new Date().toISOString() });
    for (const l of (await getCourse(q, c.slug)).lessons) out.push({ path: `/academy/${c.slug}/${l.slug}`, lastModified: new Date().toISOString() });
  }
  return out;
}

// ── quizzes and completion (withTenant; RLS: own rows in own workspace) ──
export interface QuizQuestion { index: number; question: string; options: string[] }
export interface QuizResult { passed: boolean; correct: number; total: number; items: Array<{ index: number; correct: boolean; explain: string | null }> }

async function publishedLesson(q: Queryable, articleId: string) {
  const r = (await q.query<{ blocks: Block[]; version: number }>(
    `select v.blocks, a.published_version as version
       from academy_lessons l join academy_courses c on c.id = l.course_id
       join articles a on a.id = l.article_id join article_versions v on v.article_id = a.id and v.version = a.published_version
      where l.article_id = $1 and c.status = 'published' and a.published_version is not null`, [articleId])).rows[0];
  if (!r) throw new ProblemError('not_found', 'lesson not found');
  return { version: r.version, quizzes: r.blocks.filter((b): b is Extract<Block, { type: 'quiz' }> => b.type === 'quiz') };
}

/** The questions of a published lesson, without answers. */
export async function lessonQuiz(q: Queryable, articleId: string): Promise<QuizQuestion[]> {
  return (await publishedLesson(q, articleId)).quizzes.map((x, i) => ({ index: i, question: x.question, options: x.options }));
}

/**
 * Grades answers against the published version on the server (answers never reach the browser). Keeps only the
 * latest attempt; passing needs every question right. Retrying is allowed.
 */
export async function submitQuiz(q: Queryable, ctx: Ctx, articleId: string, answers: number[]): Promise<QuizResult> {
  const { version, quizzes } = await publishedLesson(q, articleId);
  if (quizzes.length === 0) throw new ProblemError('rule_violation', '這一課沒有測驗');
  if (answers.length !== quizzes.length || answers.some((a) => !Number.isInteger(a) || a < 0)) throw new ProblemError('bad_request', '請回答每一題');
  const items = quizzes.map((x, i) => ({ index: i, correct: answers[i] === x.answer, explain: x.explain ?? null }));
  const correct = items.filter((i) => i.correct).length;
  const passed = correct === quizzes.length;
  await q.query(
    `insert into academy_quiz_attempts (tenant_id, user_id, article_id, version, correct, total, passed) values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (tenant_id, user_id, article_id) do update set version = excluded.version, correct = excluded.correct, total = excluded.total,
       passed = excluded.passed, attempted_at = now()`,
    [ctx.tenantId, ctx.userId, articleId, version, correct, quizzes.length, passed]);
  await issueCertificates(q, ctx);
  // explanations only for questions answered correctly, so a wrong attempt does not hand out the answer
  return { passed, correct, total: quizzes.length, items: items.map((i) => ({ ...i, explain: i.correct ? i.explain : null })) };
}

/**
 * A course is complete for the user when every published lesson is ticked off and every lesson quiz was passed
 * on the current published version. Completing issues a certificate once (it is not withdrawn later).
 */
export async function issueCertificates(q: Queryable, ctx: Ctx): Promise<string[]> {
  const issued: string[] = [];
  for (const c of await listCourses(q)) {
    const d = await getCourse(q, c.slug);
    if (d.lessons.length === 0) continue;
    const ids = d.lessons.map((l) => l.article_id);
    const done = (await q.query<{ n: number }>(`select count(*)::int as n from academy_progress where article_id = any($1::uuid[])`, [ids])).rows[0]!.n;
    if (done < ids.length) continue;
    let ok = true;
    for (const id of ids) {
      const { version, quizzes } = await publishedLesson(q, id);
      if (!quizzes.length) continue;
      const att = (await q.query<{ passed: boolean; version: number }>(`select passed, version from academy_quiz_attempts where article_id = $1`, [id])).rows[0];
      if (!att?.passed || att.version !== version) { ok = false; break; }
    }
    if (!ok) continue;
    const course = (await q.query<{ id: string }>(`select id from academy_courses where slug = $1`, [c.slug])).rows[0]!;
    const r = await q.query(`insert into academy_certificates (tenant_id, user_id, course_id) values ($1,$2,$3) on conflict do nothing returning 1`, [ctx.tenantId, ctx.userId, course.id]);
    if (r.rows.length) { issued.push(c.slug); await audit(q, ctx, 'academy.certificate_issue', `academy_courses/${course.id}`); }
  }
  return issued;
}

export interface Certificate { course_slug: string; course_title: string; issued_at: string; show_on_site: boolean }

export async function myCertificates(q: Queryable): Promise<Certificate[]> {
  return (await q.query<Certificate>(
    `select c.slug as course_slug, c.title as course_title, ac.issued_at, ac.show_on_site
       from academy_certificates ac join academy_courses c on c.id = ac.course_id order by ac.issued_at`)).rows
    .map((r) => ({ ...r, issued_at: new Date(r.issued_at).toISOString() }));
}

/** Opt in / out of showing a completed course on the workspace's brand site (course title only). */
export async function setCertificateOnSite(q: Queryable, ctx: Ctx, courseSlug: string, show: boolean): Promise<void> {
  const r = await q.query(
    `update academy_certificates set show_on_site = $2 where course_id = (select id from academy_courses where slug = $1) returning 1`, [courseSlug, show]);
  if (!r.rows.length) throw new ProblemError('not_found', '還沒有這門課的完成證明');
  await audit(q, ctx, `academy.certificate_${show ? 'show' : 'hide'}`, `academy_courses/${courseSlug}`);
}

/** Completed courses a published brand site chose to show (public). */
export async function siteCertificates(q: Queryable, siteSlug: string): Promise<Array<{ course_slug: string; course_title: string }>> {
  return (await q.query<{ course_slug: string; course_title: string }>(`select course_slug, course_title from public_site_certificates($1)`, [siteSlug])).rows;
}

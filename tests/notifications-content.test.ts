/** Content workflow, official recommendation and Academy events → notices (one per workspace per event). */
import { beforeEach, describe, expect, it } from 'vitest';
import { addLesson, createCourse, setCourseStatus } from '@sr/academy';
import { createArticle, decideOfficialFeature, nominateForOfficial, runScheduledPublishing, transition } from '@sr/content';
import { dispatchOutbox, listNotifications, notificationsConsumer } from '@sr/core';
import { IDS, withTenant, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const ALL = new Set(['content:edit', 'content:publish']);
const A = { tenantId: IDS.tenants.official, userId: IDS.users.official, permissions: ALL };
const B = { tenantId: IDS.tenants.creatorB, userId: IDS.users.creatorB, permissions: ALL };
const run = (db: Db) => dispatchOutbox(db, [notificationsConsumer]);
const kinds = async (db: Db, ctx: typeof A) => (await withTenant(db, ctx, (q) => listNotifications(q))).map((n) => n.kind).sort();
const draft = (db: Db, ctx: typeof A, slug: string) => withTenant(db, ctx, (q) => createArticle(q, ctx, { slug, title: `合成測試 ${slug}`, excerpt: '', blocks: [{ type: 'p', text: '合成內容' }] }));

describe('content notifications', () => {
  let db: Db;
  beforeEach(async () => {
    db = await freshDb();
    await db.query(`update outbox set state = 'sent'`);
  });

  it('approve and reject notify the author\'s workspace; the event carries IDs and the version', async () => {
    const a = await draft(db, B, 'notify-approve');
    await withTenant(db, B, (q) => transition(q, B, a.id, 'submit', { version: 1 }));
    await withTenant(db, B, (q) => transition(q, B, a.id, 'approve', { version: 1 }));
    const r = await draft(db, B, 'notify-reject');
    await withTenant(db, B, (q) => transition(q, B, r.id, 'submit', { version: 1 }));
    await withTenant(db, B, (q) => transition(q, B, r.id, 'reject', { version: 1 }));
    const ev = (await db.query<{ payload: Record<string, unknown> }>(`select payload from outbox where type = 'content.review_decided.v1' order by created_at limit 1`)).rows[0]!;
    expect(ev.payload).toEqual({ article_id: a.id, decision: 'approve', revision: 1 });
    await run(db);
    expect(await kinds(db, B)).toEqual(['content.approved', 'content.rejected']);
    expect(await kinds(db, A)).toEqual([]);
  });

  it('a scheduled publish notifies; a manual publish does not', async () => {
    const m = await draft(db, B, 'notify-manual');
    for (const act of ['submit', 'approve', 'publish'] as const) await withTenant(db, B, (q) => transition(q, B, m.id, act, { version: 1 }));
    const s = await draft(db, B, 'notify-scheduled');
    for (const act of ['submit', 'approve'] as const) await withTenant(db, B, (q) => transition(q, B, s.id, act, { version: 1 }));
    const at = new Date(Date.now() + 3600_000);
    await withTenant(db, B, (q) => transition(q, B, s.id, 'schedule', { version: 1, scheduled_at: at.toISOString() }));
    await runScheduledPublishing(db, new Date(at.getTime() + 1000));
    await run(db);
    const n = await withTenant(db, B, (q) => listNotifications(q));
    const pub = n.filter((x) => x.kind === 'content.scheduled_published');
    expect(pub).toHaveLength(1);
    expect(pub[0]!.link).toBe('/journal/creator-b/notify-scheduled');
  });

  it('official recommendation decisions reach the creator, not the official workspace', async () => {
    const s = await draft(db, B, 'notify-feature');
    for (const act of ['submit', 'approve', 'publish'] as const) await withTenant(db, B, (q) => transition(q, B, s.id, act, { version: 1 }));
    await nominateForOfficial(db, s.id);
    await decideOfficialFeature(db, s.id, 'reviewed', IDS.users.official, '內部備註（合成）');
    await decideOfficialFeature(db, s.id, 'featured', IDS.users.official);
    await run(db);
    const n = await withTenant(db, B, (q) => listNotifications(q));
    expect(n.map((x) => x.kind).filter((k) => k.startsWith('content.feature')).sort()).toEqual(['content.feature_reviewing', 'content.featured']);
    expect(JSON.stringify(n)).not.toContain('內部備註');
    expect((await kinds(db, A)).filter((k) => k.startsWith('content.'))).toEqual([]);
  });

  it('a new Academy course notifies every active creator workspace once; adding a published lesson notifies again', async () => {
    const c = await withTenant(db, A, (q) => createCourse(q, A, { slug: 'notify-course', title: '通知測試課' }));
    const l1 = await draft(db, A, 'notify-lesson-1');
    for (const act of ['submit', 'approve', 'publish'] as const) await withTenant(db, A, (q) => transition(q, A, l1.id, act, { version: 1 }));
    await withTenant(db, A, (q) => addLesson(q, A, c, l1.id)); // course still draft → no notice
    await withTenant(db, A, (q) => setCourseStatus(q, A, c, 'published'));
    const l2 = await draft(db, A, 'notify-lesson-2');
    for (const act of ['submit', 'approve', 'publish'] as const) await withTenant(db, A, (q) => transition(q, A, l2.id, act, { version: 1 }));
    await withTenant(db, A, (q) => addLesson(q, A, c, l2.id));
    await run(db);
    await run(db);
    const n = (await withTenant(db, B, (q) => listNotifications(q))).filter((x) => x.kind.startsWith('academy.'));
    expect(n.map((x) => x.kind).sort()).toEqual(['academy.course_published', 'academy.lesson_added']);
    expect(n.find((x) => x.kind === 'academy.lesson_added')!.link).toBe('/academy/notify-course/notify-lesson-2');
    expect((await kinds(db, A)).filter((k) => k.startsWith('academy.'))).toEqual([]); // the official workspace is not a creator
    // a suspended creator workspace gets nothing
    await db.query(`update tenants set status = 'suspended' where id = $1`, [IDS.tenants.creatorB]);
    await withTenant(db, A, (q) => setCourseStatus(q, A, c, 'draft'));
    await withTenant(db, A, (q) => setCourseStatus(q, A, c, 'published'));
    await run(db);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from notifications where tenant_id = $1 and kind = 'academy.course_published'`, [IDS.tenants.creatorB])).rows[0]!.n).toBe(1);
  });
});

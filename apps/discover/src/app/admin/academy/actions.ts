'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { addLesson, createCourse, moveLesson, removeLesson, reorderLessons, setCertificateOnSite, setCourseStatus, setLessonDone, submitQuiz } from '@sr/academy';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { dispatchNow } from '@/lib/outbox.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** Progress needs only a membership; course management needs academy:manage. Audited in the module. */
export async function academyAction(form: FormData) {
  const op = str(form, 'op');
  const ws = str(form, 'workspace');
  let msg = '', ok = '';
  try {
    const db = await getDb();
    if (op === 'done' || op === 'undo') {
      const ctx = await requireTenant('content:edit', ws || undefined);
      await withTenant(db, ctx, (q) => setLessonDone(q, ctx, str(form, 'article'), op === 'done'));
      ok = op === 'done' ? '已標記為讀完' : '已取消標記';
    } else if (op === 'quiz') {
      const ctx = await requireTenant('content:edit', ws || undefined);
      const n = Number(str(form, 'count'));
      const answers = Array.from({ length: Number.isInteger(n) && n > 0 && n <= 3 ? n : 0 }, (_, i) => Number(form.get(`q${i}`) ?? -1));
      const r = await withTenant(db, ctx, (q) => submitQuiz(q, ctx, str(form, 'article'), answers));
      const explains = r.items.map((i) => i.explain).filter(Boolean).join(' ');
      ok = r.passed ? `全部答對（${r.correct}/${r.total}）！${explains}` : `答對 ${r.correct}/${r.total}，可以再試一次。`;
    } else if (op === 'cert_show' || op === 'cert_hide') {
      const ctx = await requireTenant('content:edit', ws || undefined);
      await withTenant(db, ctx, (q) => setCertificateOnSite(q, ctx, str(form, 'course'), op === 'cert_show'));
      ok = op === 'cert_show' ? '已顯示在品牌站' : '已從品牌站隱藏';
    } else {
      const ctx = await requireTenant('academy:manage', ws || undefined);
      await withTenant(db, ctx, async (q) => {
        const course = str(form, 'course');
        if (op === 'create') await createCourse(q, ctx, { slug: str(form, 'slug'), title: str(form, 'title'), summary: str(form, 'summary') });
        else if (op === 'publish' || op === 'unpublish') await setCourseStatus(q, ctx, course, op === 'publish' ? 'published' : 'draft');
        else if (op === 'add') await addLesson(q, ctx, course, str(form, 'article'));
        else if (op === 'remove') await removeLesson(q, ctx, course, str(form, 'article'));
        else if (op === 'up' || op === 'down') await moveLesson(q, ctx, course, str(form, 'article'), op);
        else if (op === 'order') {
          let ids: unknown = null;
          try { ids = JSON.parse(str(form, 'order')); } catch { ids = null; }
          await reorderLessons(q, ctx, course, ids);
        }
        else throw new ProblemError('bad_request', 'unknown operation');
      });
      await dispatchNow(db);
      ok = '已更新';
    }
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/academy'));
  const q = new URLSearchParams(ws ? { workspace: ws } : {});
  q.set(msg ? 'error' : 'ok', msg || ok);
  redirect(`${adminRoot()}/academy?${q.toString()}`);
}

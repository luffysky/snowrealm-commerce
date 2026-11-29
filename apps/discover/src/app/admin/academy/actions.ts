'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { addLesson, createCourse, moveLesson, removeLesson, setCourseStatus, setLessonDone } from '@sr/academy';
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
    } else {
      const ctx = await requireTenant('academy:manage', ws || undefined);
      await withTenant(db, ctx, async (q) => {
        const course = str(form, 'course');
        if (op === 'create') await createCourse(q, ctx, { slug: str(form, 'slug'), title: str(form, 'title'), summary: str(form, 'summary') });
        else if (op === 'publish' || op === 'unpublish') await setCourseStatus(q, ctx, course, op === 'publish' ? 'published' : 'draft');
        else if (op === 'add') await addLesson(q, ctx, course, str(form, 'article'));
        else if (op === 'remove') await removeLesson(q, ctx, course, str(form, 'article'));
        else if (op === 'up' || op === 'down') await moveLesson(q, ctx, course, str(form, 'article'), op);
        else throw new ProblemError('bad_request', 'unknown operation');
      });
      await dispatchNow(db);
      ok = '已更新';
    }
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath('/admin/academy');
  const q = new URLSearchParams(ws ? { workspace: ws } : {});
  q.set(msg ? 'error' : 'ok', msg || ok);
  redirect(`/admin/academy?${q.toString()}`);
}

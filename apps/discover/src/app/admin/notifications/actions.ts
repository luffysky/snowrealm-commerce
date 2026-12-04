'use server';

import { adminPath, adminRoot } from '@/lib/admin-router.ts';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { markNotificationsRead } from '@sr/core';
import { ProblemError } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { getSession } from '@/lib/session.ts';

/** Marks notices read in a workspace the user belongs to (any role may read its own workspace's notices). */
export async function notificationsAction(form: FormData) {
  const ws = String(form.get('workspace') ?? '');
  let msg = '';
  try {
    const s = await getSession();
    const m = s?.memberships.find((x) => x.tenant_slug === ws) ?? s?.memberships[0];
    if (!s || !m) throw new ProblemError('unauthenticated', 'sign in required');
    await withTenant(await getDb(), { tenantId: m.tenant_id, userId: s.user.id }, (q) => markNotificationsRead(q, String(form.get('id') ?? '')));
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath(adminPath('/admin/notifications'));
  redirect(`${adminRoot()}/notifications?workspace=${encodeURIComponent(ws)}${msg ? `&error=${encodeURIComponent(msg)}` : ''}`);
}

import 'server-only';
import { cookies } from 'next/headers';
import { ProblemError } from '@sr/contracts';
import { readEmailSession, withUser, type TenantContext } from '@sr/db';
import { getDb } from './db.ts';
import { AUTH_COOKIE, emailAuthConfigured } from './email-auth.ts';

export const DEV_COOKIE = 'sr_dev_subject';

export function devAuthEnabled(): boolean {
  return process.env.DEV_AUTH === '1' && process.env.NODE_ENV !== 'production';
}

export interface Session {
  user: { id: string; display_name: string; subject: string };
  memberships: Array<{ tenant_id: string; tenant_name: string; tenant_slug: string; kind: string; role_key: string }>;
}

/**
 * DEV ONLY: synthetic sign-in by cookie. Production identity = SnowRealm Identity OIDC (BLOCKED, SR-002).
 * The tenant is always derived from the verified membership, never from a client header.
 */
export async function getSession(): Promise<Session | null> {
  const jar = await cookies();
  const dev = devAuthEnabled() ? jar.get(DEV_COOKIE)?.value : undefined;
  const token = emailAuthConfigured() ? jar.get(AUTH_COOKIE)?.value : undefined;
  if (!token && !dev?.startsWith('dev|')) return null;
  const db = await getDb();
  const subject = token ? await readEmailSession(db, token, process.env.AUTH_SESSION_SECRET!) : dev;
  if (!subject || (!token && !subject.startsWith('dev|'))) return null;
  // identity resolution runs on the trusted connection, like an OIDC token verifier would
  const user = (await db.query<{ id: string; display_name: string }>(
    `select id, display_name from users where identity_subject = $1 and status = 'active'`, [subject])).rows[0];
  if (!user) return null;
  const memberships = await withUser(db, user.id, async (q) => (await q.query<Session['memberships'][number]>(
    `select m.tenant_id, t.name as tenant_name, t.slug as tenant_slug, t.kind, m.role_key
       from memberships m join tenants t on t.id = m.tenant_id
      where m.user_id = $1 and m.status = 'active' and t.status = 'active' order by t.kind, t.name`, [user.id])).rows);
  return { user: { ...user, subject }, memberships };
}

export async function requireTenant(permission: string, tenantSlug?: string): Promise<TenantContext & { tenantName: string }> {
  const s = await getSession();
  if (!s) throw new ProblemError('unauthenticated', 'sign in required');
  const m = tenantSlug ? s.memberships.find((x) => x.tenant_slug === tenantSlug) : s.memberships[0];
  if (!m) throw new ProblemError('forbidden', 'no membership for this workspace');
  const db = await getDb();
  const perms = await withUser(db, s.user.id, async (q) => (await q.query<{ permission_key: string }>(
    `select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes(permission)) throw new ProblemError('forbidden', `missing permission ${permission}`);
  return { tenantId: m.tenant_id, userId: s.user.id, roleKey: m.role_key, permissions: new Set(perms), tenantName: m.tenant_name };
}

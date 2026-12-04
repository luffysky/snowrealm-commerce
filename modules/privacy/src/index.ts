/**
 * Buyer privacy (Aegis Privacy, SPEC §19/§23, SEC-06, QA-10).
 * Self-service functions take a `withUser` connection (RLS: own rows only).
 * Platform functions take the trusted connection and must only be called after the app has
 * checked `privacy:manage` on the official workspace.
 */
import { createHash } from 'node:crypto';
import { ProblemError } from '@sr/contracts';
import type { Db, Queryable } from '@sr/db';

export const POLICY_VERSION = 'privacy-tw-2026.11-draft';

/** Every purpose is opt-in (off until the buyer turns it on). */
export const PURPOSES = {
  analytics: { label: '使用分析', help: '用匿名事件改善網站（不含個資、不跨站追蹤）' },
  personalization: { label: '個人化推薦', help: '依你在本站的收藏與比較調整推薦順序' },
  price_alerts: { label: '降價通知', help: '收藏商品降價時通知你（通知管道上線後才會使用）' },
  marketing_email: { label: '電子報', help: '每週精選與優惠（寄送服務上線後才會使用）' },
} as const;
export type Purpose = keyof typeof PURPOSES;

export const REQUEST_KINDS = {
  access: { label: '查詢我的資料', help: '在網頁上查看本站保存的你的資料' },
  export: { label: '下載我的資料', help: '取得一份 JSON 檔' },
  correct: { label: '更正資料', help: '說明哪裡需要更正，由客服處理' },
  delete: { label: '刪除帳號與資料', help: '需要先重新驗證身分；無法復原' },
} as const;
export type RequestKind = keyof typeof REQUEST_KINDS;
export type RequestStatus = 'received' | 'in_progress' | 'completed' | 'rejected' | 'cancelled';
export const STATUS_LABEL: Record<RequestStatus, string> = { received: '已收到', in_progress: '處理中', completed: '已完成', rejected: '已拒絕', cancelled: '已取消' };

/**
 * Statutory response windows in days. TW (個人資料保護法 §13): access/copies 15 days, correction and
 * deletion 30 days, each extendable once by the same length with written reasons. Other markets use
 * 30 days until their own rule is reviewed (fail-safe: never longer than the strictest we know).
 */
const WINDOWS: Record<string, Record<RequestKind, number>> = { TW: { access: 15, export: 15, correct: 30, delete: 30 } };
export function responseWindowDays(market: string, kind: RequestKind): number {
  return WINDOWS[market]?.[kind] ?? 30;
}
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export const STEP_UP_MAX_AGE_MS = 10 * 60 * 1000;
export const EXPORT_AVAILABLE_DAYS = 7;

// ── consents ──────────────────────────────────────────────────────────────
export interface ConsentState { purpose: Purpose; state: 'granted' | 'withdrawn'; policy_version: string | null; recorded_at: string | null }

export async function currentConsents(q: Queryable): Promise<ConsentState[]> {
  const rows = (await q.query<{ purpose: Purpose; state: 'granted' | 'withdrawn'; policy_version: string; recorded_at: string }>(
    `select distinct on (purpose) purpose, state, policy_version, recorded_at from consent_records
      where user_id = app_user_id() order by purpose, recorded_at desc, id`)).rows;
  const by = new Map(rows.map((r) => [r.purpose, r]));
  return (Object.keys(PURPOSES) as Purpose[]).map((p) => by.get(p) ?? { purpose: p, state: 'withdrawn', policy_version: null, recorded_at: null });
}

/** Appends a consent decision (never updates history). No-op when the state doesn't change. */
export async function setConsent(q: Queryable, userId: string, purpose: string, state: 'granted' | 'withdrawn'): Promise<boolean> {
  if (!(purpose in PURPOSES)) throw new ProblemError('bad_request', 'unknown consent purpose');
  if (state !== 'granted' && state !== 'withdrawn') throw new ProblemError('bad_request', 'invalid consent state');
  const cur = (await currentConsents(q)).find((c) => c.purpose === purpose);
  if (cur?.state === state && cur.recorded_at) return false;
  await q.query(`insert into consent_records (user_id, purpose, state, policy_version) values ($1,$2,$3,$4)`, [userId, purpose, state, POLICY_VERSION]);
  return true;
}

// ── requests (self-service) ───────────────────────────────────────────────
export interface PrivacyRequest {
  id: string; kind: RequestKind; status: RequestStatus; market_id: string; details: string; due_at: string; extended_until: string | null;
  extension_reason: string | null; resolution_note: string | null; created_at: string; completed_at: string | null;
}
const REQ_COLS = `id, kind, status, market_id, details, due_at, extended_until, extension_reason, resolution_note, created_at, completed_at`;

export async function listMyRequests(q: Queryable): Promise<PrivacyRequest[]> {
  return (await q.query<PrivacyRequest>(`select ${REQ_COLS} from privacy_requests where subject_id = app_user_id() order by created_at desc limit 50`)).rows;
}

/**
 * Files a request. Deletion needs a step-up (re-authentication) that is at most 10 minutes old;
 * the app verifies the step-up proof and passes its time here.
 */
export async function createRequest(q: Queryable, userId: string, input: { kind: string; market: string; details?: string; stepUpAt?: Date | null; now?: Date }): Promise<PrivacyRequest> {
  if (!(input.kind in REQUEST_KINDS)) throw new ProblemError('bad_request', 'unknown request type');
  const kind = input.kind as RequestKind;
  const now = input.now ?? new Date();
  const details = (input.details ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 1000);
  if (kind === 'correct' && details.length < 5) throw new ProblemError('bad_request', '請說明需要更正的內容', [{ path: 'details', message: '至少 5 字' }]);
  if (kind === 'delete') {
    const at = input.stepUpAt;
    if (!at || now.getTime() - at.getTime() > STEP_UP_MAX_AGE_MS || at.getTime() > now.getTime() + 60_000) {
      throw new ProblemError('unauthenticated', '刪除帳號前需要重新驗證身分（10 分鐘內有效）');
    }
  }
  const open = await q.query(`select 1 from privacy_requests where subject_id = app_user_id() and kind = $1 and status in ('received','in_progress')`, [kind]);
  if (open.rows.length) throw new ProblemError('conflict', '同類型的請求還在處理中');
  const r = await q.query<PrivacyRequest>(
    `insert into privacy_requests (subject_id, kind, market_id, details, due_at, step_up_at) values ($1,$2,$3,$4,$5,$6) returning ${REQ_COLS}`,
    [userId, kind, input.market, details, addDays(now, responseWindowDays(input.market, kind)).toISOString(), kind === 'delete' ? input.stepUpAt!.toISOString() : null]);
  return r.rows[0]!;
}

export async function cancelRequest(q: Queryable, id: string): Promise<void> {
  const r = await q.query(`update privacy_requests set status = 'cancelled' where id = $1 and subject_id = app_user_id() and status = 'received' returning id`, [id]);
  if (!r.rows.length) throw new ProblemError('conflict', '只能取消尚未開始處理的請求');
}

/** Everything the platform keeps about the signed-in user, read through RLS (own rows only). */
export async function buildExport(q: Queryable, now = new Date()) {
  const me = (await q.query<{ id: string; display_name: string; status: string }>(`select id, display_name, status from users where id = app_user_id()`)).rows[0];
  if (!me) throw new ProblemError('not_found', 'user not found');
  const memberships = (await q.query(
    `select t.name as workspace, t.slug, t.kind, m.role_key as role, m.status from memberships m join tenants t on t.id = m.tenant_id where m.user_id = app_user_id() order by t.name`)).rows;
  const consents = (await q.query(`select purpose, state, policy_version, recorded_at from consent_records where user_id = app_user_id() order by recorded_at`)).rows;
  const requests = (await q.query(`select kind, status, created_at, due_at, completed_at from privacy_requests where subject_id = app_user_id() order by created_at`)).rows;
  return {
    format: 'snowrealm-personal-data', version: 1, generated_at: now.toISOString(), policy_version: POLICY_VERSION,
    account: { ...me, email: (await q.query<{email:string}>('select email from email_auth_accounts where user_id = app_user_id()')).rows[0]?.email ?? null }, workspaces: memberships, consent_history: consents, privacy_requests: requests,
    not_stored_on_server: [
      '願望清單與比較清單只存在你的瀏覽器（可在買家中心清除）',
      '文章留言不與帳號連結；不保存 Email 或 IP',
      '外連點擊事件不含個資',
    ],
  };
}

// ── platform (trusted connection) ─────────────────────────────────────────
export interface QueueItem extends PrivacyRequest { subject_name: string; subject_status: string; overdue: boolean; deadline: string }

export async function privacyQueue(db: Db, status: 'open' | 'closed' = 'open', now = new Date()): Promise<QueueItem[]> {
  const rows = (await db.query<QueueItem>(
    `select r.${REQ_COLS.split(', ').join(', r.')}, u.display_name as subject_name, u.status as subject_status,
            coalesce(r.extended_until, r.due_at) as deadline
       from privacy_requests r join users u on u.id = r.subject_id
      where ${status === 'open' ? `r.status in ('received','in_progress')` : `r.status in ('completed','rejected','cancelled')`}
      order by ${status === 'open' ? 'coalesce(r.extended_until, r.due_at) asc' : 'r.updated_at desc'} limit 200`)).rows;
  return rows.map((r) => ({ ...r, overdue: status === 'open' && new Date(r.deadline).getTime() < now.getTime() }));
}

const audit = (db: Queryable, actor: string, action: string, id: string) =>
  db.query(`insert into audit_events (actor_id, action, resource_ref, result) values ($1,$2,$3,'succeeded')`, [actor, action, `privacy_requests/${id}`]);

async function load(db: Queryable, id: string) {
  const r = (await db.query<{ id: string; subject_id: string; kind: RequestKind; status: RequestStatus; market_id: string; due_at: string; extended_until: string | null }>(
    `select id, subject_id, kind, status, market_id, due_at, extended_until from privacy_requests where id = $1 for update`, [id])).rows[0];
  if (!r) throw new ProblemError('not_found', 'request not found');
  if (r.status !== 'received' && r.status !== 'in_progress') throw new ProblemError('conflict', '這個請求已經結束');
  return r;
}

/** Access/export are fulfilled automatically: the data is generated on download, through RLS. */
export async function fulfillSelfService(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const r = await load(tx, id);
    if (r.kind !== 'access' && r.kind !== 'export') throw new ProblemError('conflict', 'not a self-service request');
    await tx.query(`update privacy_requests set status = 'completed', completed_at = now(), resolution_ref = 'self-service',
                     resolution_note = $2 where id = $1`, [id, `可於 ${EXPORT_AVAILABLE_DAYS} 天內下載`]);
  });
}

export async function startRequest(db: Db, staffId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const r = await load(tx, id);
    if (r.status !== 'received') throw new ProblemError('conflict', '已在處理中');
    await tx.query(`update privacy_requests set status = 'in_progress', handled_by = $2 where id = $1`, [id, staffId]);
    await audit(tx, staffId, 'privacy.start', id);
  });
}

/** One extension, same length as the original window, with a reason the subject can see. */
export async function extendRequest(db: Db, staffId: string, id: string, reason: string): Promise<void> {
  const why = reason.trim();
  if (why.length < 5) throw new ProblemError('bad_request', '延長需要說明原因（至少 5 字）');
  await db.transaction(async (tx) => {
    const r = await load(tx, id);
    if (r.extended_until) throw new ProblemError('rule_violation', '每個請求只能延長一次');
    const until = addDays(new Date(r.due_at), responseWindowDays(r.market_id, r.kind));
    await tx.query(`update privacy_requests set extended_until = $2, extension_reason = $3, handled_by = $4 where id = $1`, [id, until.toISOString(), why.slice(0, 300), staffId]);
    await audit(tx, staffId, 'privacy.extend', id);
  });
}

export async function rejectRequest(db: Db, staffId: string, id: string, reason: string): Promise<void> {
  const why = reason.trim();
  if (why.length < 5) throw new ProblemError('bad_request', '拒絕需要說明原因（至少 5 字），請求者看得到');
  await db.transaction(async (tx) => {
    await load(tx, id);
    await tx.query(`update privacy_requests set status = 'rejected', resolution_note = $2, handled_by = $3, completed_at = now() where id = $1`, [id, why.slice(0, 500), staffId]);
    await audit(tx, staffId, 'privacy.reject', id);
  });
}

export async function completeCorrection(db: Db, staffId: string, id: string, note: string): Promise<void> {
  await db.transaction(async (tx) => {
    const r = await load(tx, id);
    if (r.kind !== 'correct') throw new ProblemError('conflict', 'not a correction request');
    await tx.query(`update privacy_requests set status = 'completed', resolution_note = $2, handled_by = $3, completed_at = now() where id = $1`, [id, note.trim().slice(0, 500) || '已更正', staffId]);
    await audit(tx, staffId, 'privacy.correct', id);
  });
}

/**
 * Executes a deletion: anonymises the account (no personal field survives), revokes memberships,
 * writes the deletion ledger (ids only) and queues `privacy.deletion_requested.v1` for downstream
 * systems. Refused while the user still owns an active workspace — that must be transferred or closed.
 */
export async function executeDeletion(db: Db, staffId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const r = await load(tx, id);
    if (r.kind !== 'delete') throw new ProblemError('conflict', 'not a deletion request');
    const owned = await tx.query(`select 1 from tenants where owner_user_id = $1 and status = 'active'`, [r.subject_id]);
    if (owned.rows.length) throw new ProblemError('rule_violation', '此使用者仍擁有工作空間，需先移轉或關閉後才能刪除');
    await anonymise(tx, r.subject_id);
    await tx.query(`insert into deletion_ledger (subject_id, request_id) values ($1,$2) on conflict (subject_id) do nothing`, [r.subject_id, id]);
    await tx.query(`update privacy_requests set status = 'completed', resolution_ref = $2, resolution_note = '帳號已刪除並去識別化', handled_by = $3, completed_at = now() where id = $1`,
      [id, `ledger:${createHash('sha256').update(r.subject_id).digest('hex').slice(0, 16)}`, staffId]);
    await tx.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values (gen_random_uuid(), null, $1, 'privacy.deletion_requested.v1', 1, $2)`,
      [r.subject_id, JSON.stringify({ subject_id: r.subject_id, request_id: id })]);
    await audit(tx, staffId, 'privacy.delete', id);
  });
}

async function anonymise(q: Queryable, subjectId: string) {
  await q.query(`update users set status = 'deleted', display_name = '已刪除的使用者', identity_subject = 'deleted|' || id::text, updated_at = now() where id = $1`, [subjectId]);
  await q.query(`update memberships set status = 'revoked' where user_id = $1`, [subjectId]);
  await q.query('delete from email_auth_sessions where user_id=$1',[subjectId]);
  await q.query('delete from email_auth_accounts where user_id=$1',[subjectId]);
}

/**
 * Backup restore drill (SEC-06): after restoring a backup, re-apply every deletion in the ledger so
 * no deleted person comes back. Returns how many accounts had to be re-anonymised.
 */
export async function reapplyDeletions(db: Db): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = (await tx.query<{ subject_id: string }>(
      `select l.subject_id from deletion_ledger l join users u on u.id = l.subject_id where u.status <> 'deleted' or u.identity_subject not like 'deleted|%'`)).rows;
    for (const r of rows) await anonymise(tx, r.subject_id);
    return rows.length;
  });
}

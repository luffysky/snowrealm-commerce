import { createHash, randomUUID } from 'node:crypto';
import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';
import { formatVaultRef, SecretValue, type Vault } from '@sr/vault';
import { PARSER_VERSION, parseReport } from './csv.ts';

export { parseCsv, parseReport, PARSER_VERSION } from './csv.ts';

/**
 * Records an outbound click and returns the stored destination (or null if the link is not active).
 * Runs as the anonymous runtime role; only the narrow SECURITY DEFINER function can see links.
 * The original creator/official link is used as-is — never swapped for another affiliate ID (SPEC §05).
 */
export async function recordClick(
  q: Queryable,
  input: { link_id: string; placement: string; market: string; session_pseudonym: string | null; event_id?: string },
): Promise<string | null> {
  const { rows } = await q.query<{ dest: string | null }>(
    `select record_outbound_click($1, $2, $3, $4, $5) as dest`,
    [input.event_id ?? randomUUID(), input.link_id, input.placement, input.market, input.session_pseudonym],
  );
  const dest = rows[0]?.dest ?? null;
  if (dest && !dest.startsWith('https://')) return null; // defence in depth; DB check already enforces this
  return dest;
}

export interface ImportResult {
  import_id: string;
  duplicate_file: boolean;
  row_count: number; inserted: number; updated: number; duplicates: number; adjusted: number; unknown: number;
}

/**
 * Imports a provider report for the *current tenant* (RLS-scoped connection).
 * - same file twice → returns the original import, counts nothing (AC-05)
 * - same transaction in a later report → no double count; only status may change
 * - adjustments (退佣) are separate reverse entries, never edits of the original amount
 * - sub_id that is not one of this tenant's links → attribution 'unknown', never force-matched
 */
export async function importReport(
  q: Queryable,
  tenantId: string,
  input: { account_id: string; period_start: string; period_end: string; report_csv: string },
): Promise<ImportResult> {
  const rows = parseReport(input.report_csv);
  const fileHash = createHash('sha256').update(input.report_csv.replace(/\r\n/g, '\n').trim()).digest('hex');

  const acct = (await q.query<{ id: string; state: string }>('select id, state from affiliate_accounts where id = $1', [input.account_id])).rows[0];
  if (!acct) throw new ProblemError('not_found', 'affiliate account not found'); // other tenants' accounts are invisible under RLS
  if (acct.state !== 'active') throw new ProblemError('rule_violation', `account is ${acct.state}`);
  if (input.period_end < input.period_start) throw new ProblemError('bad_request', 'period_end before period_start');

  const existing = (await q.query<{ id: string; row_count: number }>(
    'select id, row_count from affiliate_imports where account_id = $1 and file_hash = $2', [input.account_id, fileHash])).rows[0];
  if (existing) {
    return { import_id: existing.id, duplicate_file: true, row_count: existing.row_count, inserted: 0, updated: 0, duplicates: existing.row_count, adjusted: 0, unknown: 0 };
  }

  const importId = randomUUID();
  await q.query(
    `insert into affiliate_imports (id, tenant_id, account_id, file_hash, period_start, period_end, parser_version, state, row_count)
     values ($1,$2,$3,$4,$5,$6,$7,'processing',$8)`,
    [importId, tenantId, input.account_id, fileHash, input.period_start, input.period_end, PARSER_VERSION, rows.length]);

  const links = new Set((await q.query<{ id: string }>('select id from affiliate_links where account_id = $1', [input.account_id])).rows.map((r) => r.id));
  const res: ImportResult = { import_id: importId, duplicate_file: false, row_count: rows.length, inserted: 0, updated: 0, duplicates: 0, adjusted: 0, unknown: 0 };

  for (const r of rows.filter((x) => x.kind === 'transaction')) {
    if (r.kind !== 'transaction') continue;
    const linkId = links.has(r.sub_id) ? r.sub_id : null;
    const ins = await q.query<{ id: string }>(
      `insert into affiliate_transactions (tenant_id, account_id, import_id, external_event_id, metric_type, link_id, attribution,
         amount_minor, currency, commission_minor, status, occurred_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       on conflict (tenant_id, account_id, external_event_id, metric_type) do nothing returning id`,
      [tenantId, input.account_id, importId, r.external_id, r.metric_type, linkId, linkId ? 'matched' : 'unknown',
        r.amount_minor.toString(), r.currency, r.commission_minor.toString(), r.status, r.occurred_at]);
    if (ins.rows.length) {
      res.inserted++;
      if (!linkId) res.unknown++;
      continue;
    }
    const upd = await q.query(
      `update affiliate_transactions set status = $1, updated_at = now()
        where account_id = $2 and external_event_id = $3 and metric_type = $4 and status <> $1 returning id`,
      [r.status, input.account_id, r.external_id, r.metric_type]);
    if (upd.rows.length) res.updated++; else res.duplicates++;
  }

  for (const r of rows) {
    if (r.kind !== 'adjustment') continue;
    const tx = (await q.query<{ id: string; currency: string }>(
      'select id, currency from affiliate_transactions where account_id = $1 and external_event_id = $2', [input.account_id, r.ref_external_id])).rows[0];
    if (!tx) throw new ProblemError('rule_violation', `line ${r.line}: adjustment references unknown transaction ${r.ref_external_id}`);
    if (tx.currency !== r.currency) throw new ProblemError('rule_violation', `line ${r.line}: adjustment currency differs from transaction`);
    const ins = await q.query(
      `insert into affiliate_adjustments (tenant_id, transaction_id, import_id, external_adjustment_id, delta_minor, reason, occurred_at)
       values ($1,$2,$3,$4,$5,$6,$7) on conflict (tenant_id, transaction_id, external_adjustment_id) do nothing returning id`,
      [tenantId, tx.id, importId, r.external_id, r.delta_minor.toString(), r.reason, r.occurred_at]);
    if (ins.rows.length) res.adjusted++; else res.duplicates++;
  }

  await q.query(
    `update affiliate_imports set state = 'completed', inserted_count = $2, updated_count = $3, duplicate_count = $4, adjusted_count = $5, unknown_count = $6
      where id = $1`, [importId, res.inserted, res.updated, res.duplicates, res.adjusted, res.unknown]);
  // transactional outbox: the event commits atomically with the import (SPEC §21)
  await q.query(
    `insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values ($1,$2,$3,'affiliate.report_imported.v1',1,$4)`,
    [randomUUID(), tenantId, importId, JSON.stringify({ import_id: importId, account_id: input.account_id })]);
  await q.query(
    `insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1, nullif(current_setting('app.user_id', true),'')::uuid, 'affiliate.import', $2, 'succeeded')`,
    [tenantId, `affiliate_imports/${importId}`]);
  return res;
}

export async function listAccounts(q: Queryable) {
  return (await q.query<{ id: string; external_ref: string; state: string; program: string; program_status: string }>(
    `select a.id, a.external_ref, a.state, p.name as program, p.status as program_status
       from affiliate_accounts a join affiliate_programs p on p.id = a.program_id order by a.created_at`)).rows;
}

export async function listImports(q: Queryable) {
  return (await q.query<{ id: string; period_start: string; period_end: string; state: string; row_count: number; inserted_count: number;
    updated_count: number; duplicate_count: number; adjusted_count: number; unknown_count: number; created_at: string }>(
    `select id, period_start::text, period_end::text, state, row_count, inserted_count, updated_count, duplicate_count, adjusted_count, unknown_count, created_at
       from affiliate_imports order by created_at desc limit 20`)).rows;
}

// ── account credentials (SPEC §17: the database only ever holds a vault:// reference) ──
const credentialAccessor = (tenantId: string, purpose: string, actorId: string | null) => ({ tenantId, purpose, actorId });

/**
 * Stores a report/API credential for one of the tenant's own affiliate accounts. The secret goes to the Vault;
 * the account row gets only `vault://t/<tenant>/affiliate/<account>`. Re-attaching replaces the secret.
 * Run inside `withTenant`: the account is looked up under RLS, so another tenant's account is "not found".
 */
export async function attachAccountCredential(
  q: Queryable, vault: Vault, ctx: { tenantId: string; userId: string }, accountId: string, secret: SecretValue,
): Promise<string> {
  if (!(secret instanceof SecretValue)) throw new ProblemError('bad_request', 'credential must be a SecretValue');
  const acct = (await q.query<{ id: string; state: string }>('select id, state from affiliate_accounts where id = $1 for update', [accountId])).rows[0];
  if (!acct) throw new ProblemError('not_found', 'affiliate account not found');
  if (acct.state === 'revoked') throw new ProblemError('rule_violation', 'account is revoked');
  const ref = formatVaultRef({ tenantId: ctx.tenantId }, 'affiliate', accountId);
  await vault.put(ref, secret, credentialAccessor(ctx.tenantId, 'affiliate.credential_attach', ctx.userId));
  await q.query(`update affiliate_accounts set credential_ref = $2, updated_at = now() where id = $1`, [accountId, ref]);
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'affiliate.credential_attach',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `affiliate_accounts/${accountId}`]);
  return ref;
}

/** Resolves the credential for a provider call. Never log, return or put the result in an AI prompt. */
export async function resolveAccountCredential(
  q: Queryable, vault: Vault, ctx: { tenantId: string; userId: string | null }, accountId: string, purpose: string,
): Promise<SecretValue> {
  const acct = (await q.query<{ state: string; credential_ref: string | null }>('select state, credential_ref from affiliate_accounts where id = $1', [accountId])).rows[0];
  if (!acct) throw new ProblemError('not_found', 'affiliate account not found');
  if (acct.state !== 'active') throw new ProblemError('rule_violation', `account is ${acct.state}`);
  if (!acct.credential_ref) throw new ProblemError('rule_violation', '這個帳號尚未設定憑證');
  return vault.resolve(acct.credential_ref, credentialAccessor(ctx.tenantId, purpose, ctx.userId));
}

/** Revokes the account and destroys its stored credential. The reference is cleared from the row. */
export async function revokeAccount(q: Queryable, vault: Vault, ctx: { tenantId: string; userId: string }, accountId: string): Promise<void> {
  const acct = (await q.query<{ credential_ref: string | null }>('select credential_ref from affiliate_accounts where id = $1 for update', [accountId])).rows[0];
  if (!acct) throw new ProblemError('not_found', 'affiliate account not found');
  if (acct.credential_ref) await vault.revoke(acct.credential_ref, credentialAccessor(ctx.tenantId, 'affiliate.account_revoke', ctx.userId));
  await q.query(`update affiliate_accounts set state = 'revoked', credential_ref = null, updated_at = now() where id = $1`, [accountId]);
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'affiliate.account_revoke',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `affiliate_accounts/${accountId}`]);
}

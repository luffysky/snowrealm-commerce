import { createHash, randomUUID } from 'node:crypto';
import { parseCsv } from '@sr/affiliate';
import { ProblemError } from '@sr/contracts';
import { minorExponent, parseDecimalToMinor } from '@sr/contracts/money';
import type { Queryable } from '@sr/db';
import { gate } from './index.ts';
import { safeUrlOrNull } from './security.ts';

/**
 * PR-009 conversion reports (runs inside withTenant). The member downloads a report from their own platform account and
 * imports it: preview → the server parses again → commit → rollback (latest import only). Rules:
 * - one line per (provider, order_id, line_id); the same line again only updates its status (recorded for rollback);
 * - refunds / cancellations / clawbacks are adjustment rows with a fixed reason, never edits of the original amount;
 * - commission may be unknown (empty cell → null), and totals then say "at least";
 * - a line is attributed to an offer by provider_item_id and to a Copy Studio draft by sub_id, only when they exist in
 *   this workspace — never guessed;
 * - currencies stay as reported; a converted total needs an FX snapshot for every other currency, else it is unknown;
 * - breakdowns hide groups with fewer than MIN_GROUP lines (small groups are suppressed).
 */
type Ctx = { tenantId: string; userId: string };
export const CONVERSION_MAPPING_VERSION = 'pr-conv-v1';
export const CONVERSION_HEADERS = ['record_type', 'order_id', 'line_id', 'provider_item_id', 'sub_id', 'occurred_at', 'order_amount', 'currency', 'commission', 'status', 'adjustment_id', 'reason'] as const;
export const ADJUSTMENT_REASONS = { refund: '退款', cancel: '取消', clawback: '佣金追回', correction: '更正' } as const;
export const CONVERSION_STATUS = { pending: '待確認', confirmed: '已確認', rejected: '不成立', cancelled: '已取消' } as const;
export const MIN_GROUP = 5;
const MAX_BYTES = 512 * 1024, MAX_ROWS = 2000;
const ID = /^[A-Za-z0-9._:-]{1,80}$/;
const NUMERIC = /^-?\d+(\.\d+)?$/;
const FORMULA = /^[=+\-@\t\r]/;

type Status = keyof typeof CONVERSION_STATUS;
export type ConversionLine =
  | { kind: 'line'; line: number; order_id: string; line_id: string; provider_item_id: string | null; sub_id: string | null; occurred_at: string;
      amount: bigint; currency: string; commission: bigint | null; status: Status }
  | { kind: 'adjustment'; line: number; order_id: string; line_id: string; adjustment_id: string; occurred_at: string; delta: bigint; currency: string;
      reason: keyof typeof ADJUSTMENT_REASONS };
export interface ConversionPreview { file_hash: string; total: number; valid: ConversionLine[]; rejected: Array<{ line: number; reason: string }> }

export function parseConversionCsv(text: string): ConversionPreview {
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) throw new ProblemError('bad_request', '檔案超過 512 KB');
  const clean = text.replace(/^\uFEFF/, '');
  const table = parseCsv(clean).filter((r) => r.some((c) => c.trim()));
  const header = table[0]?.map((h) => h.trim());
  if (!header || CONVERSION_HEADERS.some((h, i) => header[i] !== h)) throw new ProblemError('bad_request', `欄位要依序為：${CONVERSION_HEADERS.join(',')}`);
  if (table.length - 1 > MAX_ROWS) throw new ProblemError('bad_request', `一次最多 ${MAX_ROWS} 列`);
  const valid: ConversionLine[] = [], rejected: ConversionPreview['rejected'] = [], seen = new Set<string>();
  table.slice(1).forEach((cells, idx) => {
    const line = idx + 2;
    const raw = Object.fromEntries(CONVERSION_HEADERS.map((h, i) => [h, cells[i] ?? ''])) as Record<(typeof CONVERSION_HEADERS)[number], string>;
    const bad = (reason: string) => rejected.push({ line, reason });
    // formula guard; a plain (negative) number is allowed in the money columns
    const inj = CONVERSION_HEADERS.find((h) => FORMULA.test(raw[h]) && !((h === 'commission' || h === 'order_amount') && NUMERIC.test(raw[h].trim())));
    if (inj) return bad(`欄位 ${inj} 以 = + - @ 開頭，可能是試算表公式，已拒絕`);
    const r = Object.fromEntries(CONVERSION_HEADERS.map((h) => [h, raw[h].trim()])) as typeof raw;
    if (!ID.test(r.order_id)) return bad('order_id 必填，只能是英數與 . _ : -');
    const lineId = r.line_id || '1';
    if (!/^[A-Za-z0-9._:-]{1,40}$/.test(lineId)) return bad('line_id 只能是英數與 . _ : -');
    const t = new Date(r.occurred_at);
    if (Number.isNaN(t.getTime()) || !/Z$|[+-]\d\d:\d\d$/.test(r.occurred_at)) return bad('occurred_at 要是含時區的 ISO 8601 時間');
    if (!/^[A-Z]{3}$/.test(r.currency)) return bad('currency 要是三碼幣別（例如 TWD）');
    const money = (v: string, what: string, allowNegative = false): bigint => {
      if (!NUMERIC.test(v)) throw new Error(`${what} 不是有效金額`);
      const n = parseDecimalToMinor(v, r.currency);
      if (n < 0n && !allowNegative) throw new Error(`${what} 不能是負數`);
      return n;
    };
    try {
      if (r.record_type === 'transaction') {
        const key = `t:${r.order_id}:${lineId}`;
        if (seen.has(key)) return bad('同一個檔案裡重複的訂單項目');
        if (!(r.status in CONVERSION_STATUS)) return bad('status 要是 pending、confirmed、rejected 或 cancelled');
        if (r.provider_item_id && !ID.test(r.provider_item_id)) return bad('provider_item_id 格式不正確');
        if (r.sub_id && !/^[A-Za-z0-9_-]{1,80}$/.test(r.sub_id)) return bad('sub_id 只能是英數與 _ -');
        seen.add(key);
        valid.push({ kind: 'line', line, order_id: r.order_id, line_id: lineId, provider_item_id: r.provider_item_id || null, sub_id: r.sub_id || null,
          occurred_at: t.toISOString(), amount: money(r.order_amount, 'order_amount'), currency: r.currency,
          commission: r.commission === '' ? null : money(r.commission, 'commission'), status: r.status as Status });
      } else if (r.record_type === 'adjustment') {
        if (!ID.test(r.adjustment_id)) return bad('adjustment 要有 adjustment_id');
        if (!(r.reason in ADJUSTMENT_REASONS)) return bad('reason 要是 refund、cancel、clawback 或 correction');
        const key = `a:${r.order_id}:${lineId}:${r.adjustment_id}`;
        if (seen.has(key)) return bad('同一個檔案裡重複的調整');
        seen.add(key);
        valid.push({ kind: 'adjustment', line, order_id: r.order_id, line_id: lineId, adjustment_id: r.adjustment_id, occurred_at: t.toISOString(),
          delta: money(r.commission, 'commission（調整金額）', true), currency: r.currency, reason: r.reason as keyof typeof ADJUSTMENT_REASONS });
      } else return bad('record_type 要是 transaction 或 adjustment');
    } catch (e) {
      return bad((e as Error).message);
    }
  });
  return { file_hash: createHash('sha256').update(clean.replace(/\r\n/g, '\n').trim()).digest('hex'), total: table.length - 1, valid, rejected };
}

export interface ConversionImportResult { import_id: string; inserted: number; updated: number; duplicates: number; adjusted: number; rejected: number }

/** Commits a conversion report (parsed again here; the preview is never trusted). The same file twice is refused. */
export async function importConversions(q: Queryable, ctx: Ctx, provider: string, text: string): Promise<ConversionImportResult> {
  const p = (await q.query<{ kind: string }>(`select kind from pr_providers where code = $1`, [provider])).rows[0];
  if (!p) throw new ProblemError('not_found', 'provider not found');
  if (p.kind === 'mock') throw new ProblemError('rule_violation', '模擬平台不會產生成交與佣金');
  const g = await gate(q, provider, 'manual_csv');
  if (!g.ok) throw new ProblemError('rule_violation', g.message);
  const pv = parseConversionCsv(text);
  if (pv.rejected.length) throw new ProblemError('bad_request', `有 ${pv.rejected.length} 列不正確，整份都沒有匯入（成效資料要整份正確才寫入）`);
  if (!pv.valid.length) throw new ProblemError('bad_request', '沒有可以匯入的資料列');
  if ((await q.query(`select 1 from pr_conversion_imports where provider_code = $1 and file_hash = $2`, [provider, pv.file_hash])).rows.length) {
    throw new ProblemError('conflict', '這個檔案已經匯入過了（同一份內容不會重複計算）');
  }
  const importId = (await q.query<{ id: string }>(
    `insert into pr_conversion_imports (tenant_id, provider_code, file_hash, mapping_version, created_by) values ($1,$2,$3,$4,$5) returning id`,
    [ctx.tenantId, provider, pv.file_hash, CONVERSION_MAPPING_VERSION, ctx.userId])).rows[0]!.id;
  const res: ConversionImportResult = { import_id: importId, inserted: 0, updated: 0, duplicates: 0, adjusted: 0, rejected: 0 };
  for (const r of pv.valid) {
    if (r.kind !== 'line') continue;
    const offer = r.provider_item_id
      ? (await q.query<{ id: string }>(`select id from pr_offers where provider_code = $1 and provider_item_id = $2`, [provider, r.provider_item_id])).rows[0]?.id ?? null : null;
    const draft = r.sub_id && /^[0-9a-f-]{36}$/i.test(r.sub_id)
      ? (await q.query<{ id: string }>(`select id from copy_drafts where id = $1`, [r.sub_id])).rows[0]?.id ?? null : null;
    const ins = await q.query<{ id: string }>(
      `insert into pr_conversions (tenant_id, provider_code, import_id, order_id, line_id, provider_item_id, offer_id, copy_draft_id, order_amount_minor, currency,
         commission_minor, status, occurred_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       on conflict (tenant_id, provider_code, order_id, line_id) do nothing returning id`,
      [ctx.tenantId, provider, importId, r.order_id, r.line_id, r.provider_item_id, offer, draft, r.amount.toString(), r.currency,
        r.commission === null ? null : r.commission.toString(), r.status, r.occurred_at]);
    if (ins.rows.length) { res.inserted++; continue; }
    const cur = (await q.query<{ id: string; status: Status; currency: string }>(
      `select id, status, currency from pr_conversions where provider_code = $1 and order_id = $2 and line_id = $3`, [provider, r.order_id, r.line_id])).rows[0]!;
    if (cur.currency !== r.currency) throw new ProblemError('rule_violation', `第 ${r.line} 列：同一筆訂單的幣別和先前不同，整份沒有匯入`);
    if (cur.status === r.status) { res.duplicates++; continue; }
    await q.query(`insert into pr_conversion_status_changes (tenant_id, import_id, conversion_id, from_status, to_status) values ($1,$2,$3,$4,$5)`,
      [ctx.tenantId, importId, cur.id, cur.status, r.status]);
    await q.query(`update pr_conversions set status = $2, updated_at = now() where id = $1`, [cur.id, r.status]);
    res.updated++;
  }
  for (const r of pv.valid) {
    if (r.kind !== 'adjustment') continue;
    const c = (await q.query<{ id: string; currency: string }>(
      `select id, currency from pr_conversions where provider_code = $1 and order_id = $2 and line_id = $3`, [provider, r.order_id, r.line_id])).rows[0];
    if (!c) throw new ProblemError('rule_violation', `第 ${r.line} 列：調整對應的訂單 ${r.order_id} 不存在，整份沒有匯入`);
    if (c.currency !== r.currency) throw new ProblemError('rule_violation', `第 ${r.line} 列：調整的幣別和訂單不同，整份沒有匯入`);
    const ins = await q.query(
      `insert into pr_conversion_adjustments (tenant_id, conversion_id, import_id, external_adjustment_id, delta_minor, reason, occurred_at)
       values ($1,$2,$3,$4,$5,$6,$7) on conflict (tenant_id, conversion_id, external_adjustment_id) do nothing returning 1`,
      [ctx.tenantId, c.id, importId, r.adjustment_id, r.delta.toString(), r.reason, r.occurred_at]);
    if (ins.rows.length) res.adjusted++; else res.duplicates++;
  }
  await q.query(`update pr_conversion_imports set inserted_count = $2, updated_count = $3, duplicate_count = $4, adjusted_count = $5 where id = $1`,
    [importId, res.inserted, res.updated, res.duplicates, res.adjusted]);
  await q.query(`insert into outbox (event_id, tenant_id, aggregate_id, type, version, payload) values ($1,$2,$3,'product_radar.conversions_imported.v1',1,$4)`,
    [randomUUID(), ctx.tenantId, importId, JSON.stringify({ import_id: importId })]);
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'product_radar.conversions_import',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `pr_conversion_imports/${importId}`]);
  return res;
}

/** Undoes exactly what one import did. Only the latest active import of a provider can be rolled back (order matters). */
export async function rollbackConversionImport(q: Queryable, ctx: Ctx, importId: string): Promise<{ removed: number; restored: number }> {
  const imp = (await q.query<{ provider_code: string; state: string; created_at: string }>(
    `select provider_code, state, created_at from pr_conversion_imports where id = $1`, [importId])).rows[0];
  if (!imp) throw new ProblemError('not_found', 'import not found');
  if (imp.state === 'rolled_back') throw new ProblemError('conflict', '已經回滾過了');
  const later = (await q.query(`select 1 from pr_conversion_imports where provider_code = $1 and state = 'completed' and created_at > $2 and id <> $3`,
    [imp.provider_code, imp.created_at, importId])).rows.length;
  if (later) throw new ProblemError('conflict', '之後還有同一個平台的匯入，請從最新的一份開始回滾');
  await q.query(`delete from pr_conversion_adjustments where import_id = $1`, [importId]);
  const changes = (await q.query<{ conversion_id: string; from_status: string }>(
    `select conversion_id, from_status from pr_conversion_status_changes where import_id = $1`, [importId])).rows;
  for (const c of changes) await q.query(`update pr_conversions set status = $2, updated_at = now() where id = $1`, [c.conversion_id, c.from_status]);
  await q.query(`delete from pr_conversion_status_changes where import_id = $1`, [importId]);
  const removed = (await q.query(`delete from pr_conversions where import_id = $1 returning 1`, [importId])).rows.length;
  await q.query(`update pr_conversion_imports set state = 'rolled_back', rolled_back_at = now() where id = $1`, [importId]);
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'product_radar.conversions_rollback',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `pr_conversion_imports/${importId}`]);
  return { removed, restored: changes.length };
}

export async function listConversionImports(q: Queryable) {
  return (await q.query<{ id: string; provider_code: string; state: string; inserted_count: number; updated_count: number; duplicate_count: number; adjusted_count: number; created_at: string }>(
    `select id, provider_code, state, inserted_count, updated_count, duplicate_count, adjusted_count, created_at from pr_conversion_imports order by created_at desc limit 20`)).rows
    .map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() }));
}

// ── FX snapshots ──
export interface FxSnapshot { id: string; from_currency: string; to_currency: string; rate: string; source: string; source_url: string | null; observed_at: string }
/** The member records a rate with its source and time. Nothing is fetched; no rate means the converted total is unknown. */
export async function addFxSnapshot(q: Queryable, ctx: Ctx, i: { from: string; to: string; rate: string; source: string; sourceUrl: string | null; observedAt: string }): Promise<string> {
  const from = String(i.from ?? '').trim().toUpperCase(), to = String(i.to ?? '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to) throw new ProblemError('bad_request', '幣別要是兩個不同的三碼幣別');
  try { minorExponent(from); minorExponent(to); } catch { throw new ProblemError('bad_request', '不支援的幣別'); }
  const rate = String(i.rate ?? '').trim();
  if (!/^\d+(\.\d{1,8})?$/.test(rate) || Number(rate) <= 0) throw new ProblemError('bad_request', '匯率要是大於 0 的數字（最多 8 位小數）');
  const source = String(i.source ?? '').normalize('NFC').replace(/[\u0000-\u001F\u007F<>]/g, ' ').replace(/\s+/g, ' ').trim();
  if (Array.from(source).length < 2 || Array.from(source).length > 80) throw new ProblemError('bad_request', '請寫下匯率來源（例如：臺灣銀行牌告即期賣出）');
  const t = new Date(i.observedAt);
  if (Number.isNaN(t.getTime()) || t.getTime() > Date.now() + 60_000) throw new ProblemError('bad_request', '請填匯率的觀測時間（不能是未來）');
  const url = safeUrlOrNull(i.sourceUrl, '來源連結');
  const id = (await q.query<{ id: string }>(
    `insert into pr_fx_snapshots (tenant_id, from_currency, to_currency, rate, source, source_url, observed_at, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [ctx.tenantId, from, to, rate, source, url, t.toISOString(), ctx.userId])).rows[0]!.id;
  await q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,'product_radar.fx_snapshot',$3,'succeeded')`,
    [ctx.tenantId, ctx.userId, `pr_fx_snapshots/${id}`]);
  return id;
}
export async function listFxSnapshots(q: Queryable): Promise<FxSnapshot[]> {
  return (await q.query<FxSnapshot>(`select id, from_currency, to_currency, rate::text as rate, source, source_url, observed_at from pr_fx_snapshots order by observed_at desc limit 50`)).rows
    .map((r) => ({ ...r, observed_at: new Date(r.observed_at).toISOString() }));
}

// ── performance report ──
export interface MoneyTotal { currency: string; orders: number; amount_minor: bigint; commission_minor: bigint; unknown_commission: number; adjustments_minor: bigint }
export interface GroupRow { key: string; label: string; orders: number; totals: MoneyTotal[] }
export interface PerformanceReport {
  from: string; to: string; totals: MoneyTotal[]; rejected_orders: number;
  converted: { currency: string; amount_minor: bigint | null; commission_minor: bigint | null; missing: string[]; snapshots: FxSnapshot[] };
  by_offer: GroupRow[]; by_copy: GroupRow[]; suppressed: { offer: number; copy: number };
}

/**
 * Counts pending + confirmed lines (rejected / cancelled are only counted separately). Commission = reported commission
 * + adjustments; unknown commission lines are counted so the UI can say "at least". Converted totals use, per currency,
 * the latest snapshot to the target currency observed no later than the end of the period.
 */
export async function performanceReport(q: Queryable, opts: { from: Date; to: Date; currency?: string }): Promise<PerformanceReport> {
  const target = (opts.currency ?? 'TWD').toUpperCase();
  const rows = (await q.query<{ id: string; currency: string; amount: string; commission: string | null; status: Status; offer_id: string | null; offer_title: string | null;
    copy_draft_id: string | null; copy_title: string | null; adj: string }>(
    `select c.id, c.currency, c.order_amount_minor::text as amount, c.commission_minor::text as commission, c.status, c.offer_id, o.title as offer_title,
            c.copy_draft_id, d.title as copy_title,
            coalesce((select sum(a.delta_minor) from pr_conversion_adjustments a where a.conversion_id = c.id), 0)::text as adj
       from pr_conversions c left join pr_offers o on o.id = c.offer_id left join copy_drafts d on d.id = c.copy_draft_id
      where c.occurred_at >= $1 and c.occurred_at < $2`, [opts.from.toISOString(), opts.to.toISOString()])).rows;
  const counted = rows.filter((r) => r.status === 'pending' || r.status === 'confirmed');
  const sum = (list: typeof rows): MoneyTotal[] => {
    const m = new Map<string, MoneyTotal>();
    for (const r of list) {
      const t = m.get(r.currency) ?? { currency: r.currency, orders: 0, amount_minor: 0n, commission_minor: 0n, unknown_commission: 0, adjustments_minor: 0n };
      t.orders++; t.amount_minor += BigInt(r.amount); t.adjustments_minor += BigInt(r.adj);
      if (r.commission === null) t.unknown_commission++; else t.commission_minor += BigInt(r.commission);
      m.set(r.currency, t);
    }
    return [...m.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  };
  const totals = sum(counted);
  // FX: latest snapshot per currency observed by the end of the period
  const snaps = (await q.query<FxSnapshot>(
    `select distinct on (from_currency) id, from_currency, to_currency, rate::text as rate, source, source_url, observed_at
       from pr_fx_snapshots where to_currency = $1 and observed_at <= $2 order by from_currency, observed_at desc`, [target, opts.to.toISOString()])).rows
    .map((r) => ({ ...r, observed_at: new Date(r.observed_at).toISOString() }));
  const missing = totals.map((t) => t.currency).filter((c) => c !== target && !snaps.some((s) => s.from_currency === c));
  const toTarget = (minor: bigint, cur: string): bigint => {
    if (cur === target) return minor;
    const s = snaps.find((x) => x.from_currency === cur)!;
    // minor(from) → major × rate → minor(to); exact integer arithmetic, truncated toward zero
    const [ip, fp = ''] = s.rate.split('.');
    const rateScaled = BigInt(ip! + fp);
    const shift = minorExponent(target) - minorExponent(cur) - fp.length;
    return shift >= 0 ? minor * rateScaled * 10n ** BigInt(shift) : (minor * rateScaled) / 10n ** BigInt(-shift);
  };
  const converted = missing.length ? { currency: target, amount_minor: null, commission_minor: null, missing, snapshots: snaps.filter((s) => totals.some((t) => t.currency === s.from_currency)) }
    : { currency: target, missing, snapshots: snaps.filter((s) => totals.some((t) => t.currency === s.from_currency)),
        amount_minor: totals.reduce((n, t) => n + toTarget(t.amount_minor, t.currency), 0n),
        commission_minor: totals.reduce((n, t) => n + toTarget(t.commission_minor + t.adjustments_minor, t.currency), 0n) };
  const group = (keyOf: (r: (typeof rows)[number]) => string | null, labelOf: (r: (typeof rows)[number]) => string) => {
    const g = new Map<string, typeof rows>();
    for (const r of counted) { const k = keyOf(r); if (k) g.set(k, [...(g.get(k) ?? []), r]); }
    const shown: GroupRow[] = [];
    let hidden = 0;
    for (const [k, list] of g) {
      if (list.length < MIN_GROUP) { hidden++; continue; }
      shown.push({ key: k, label: labelOf(list[0]!), orders: list.length, totals: sum(list) });
    }
    return { shown: shown.sort((a, b) => b.orders - a.orders), hidden };
  };
  const byOffer = group((r) => r.offer_id, (r) => r.offer_title ?? '（已刪除的商品）');
  const byCopy = group((r) => r.copy_draft_id, (r) => r.copy_title ?? '（已刪除的文案）');
  return { from: opts.from.toISOString(), to: opts.to.toISOString(), totals, rejected_orders: rows.length - counted.length, converted,
    by_offer: byOffer.shown, by_copy: byCopy.shown, suppressed: { offer: byOffer.hidden, copy: byCopy.hidden } };
}

import { ProblemError } from '@sr/contracts';
import type { Db, Queryable } from '@sr/db';
import type { Capability } from './index.ts';
import { isSafeExternalUrl } from './security.ts';
import { assertLaunchReady } from './launch.ts';

/**
 * PR-UI-10 platform provider desk (owner connection, official workspace + radar:admin checked by the caller).
 * The provider registry is platform data the runtime role can only read, so every change goes through here and is
 * written to audit_events in the same transaction. Policies are versioned (a new version never overwrites an old one).
 * Fail closed: a real (non-mock) provider capability can only be enabled once the provider's eligibility is VERIFIED and
 * an https evidence link is recorded; the DB still stops a mock provider from ever creating links or reading conversions.
 */
export interface Staff { officialTenantId: string; userId: string }
const CODE = /^[a-z][a-z0-9_]{2,40}$/;
const CAPS: Capability[] = ['search', 'get_offer', 'create_link', 'import_feed', 'fetch_conversions', 'manual_csv'];
const clean = (s: string, max: number) => String(s ?? '').normalize('NFC').replace(/[\u0000-\u001F\u007F<>​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const audit = (q: Queryable, s: Staff, action: string, ref: string) =>
  q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`, [s.officialTenantId, s.userId, action, ref]);

export interface AdminProvider {
  code: string; name: string; market: string; kind: string; eligibility: string; enabled: boolean; emergency_disabled: boolean;
  emergency_reason: string | null; emergency_at: string | null; policy_version: string;
  capabilities: Array<{ capability: Capability; status: string; evidence_url: string | null; checked_at: string | null }>;
  policies: Array<{ version: string; channel_rules: string; ai_use: string; cross_tenant_reuse: boolean; cache_ttl_hours: number | null; evidence_url: string | null;
    effective_at: string | null; created_at: string; note: string }>;
}

export async function listProviderAdmin(db: Queryable): Promise<AdminProvider[]> {
  const ps = (await db.query<Omit<AdminProvider, 'capabilities' | 'policies'>>(
    `select code, name, market, kind, eligibility, enabled, emergency_disabled, emergency_reason, emergency_at, policy_version from pr_providers order by sort, code`)).rows;
  const caps = (await db.query<{ provider_code: string; capability: Capability; status: string; evidence_url: string | null; checked_at: string | null }>(
    `select provider_code, capability, status, evidence_url, checked_at from pr_capabilities`)).rows;
  const pols = (await db.query<AdminProvider['policies'][number] & { provider_code: string }>(
    `select provider_code, version, channel_rules, ai_use, cross_tenant_reuse, cache_ttl_hours, evidence_url, effective_at, created_at, note
       from pr_provider_policies order by created_at desc, version desc`)).rows;
  const d = (v: string | Date | null) => (v ? new Date(v).toISOString().slice(0, 10) : null);
  return ps.map((p) => ({
    ...p, emergency_at: p.emergency_at ? new Date(p.emergency_at).toISOString() : null,
    capabilities: CAPS.map((c) => {
      const r = caps.find((x) => x.provider_code === p.code && x.capability === c);
      return { capability: c, status: r?.status ?? 'unsupported', evidence_url: r?.evidence_url ?? null, checked_at: d(r?.checked_at ?? null) };
    }),
    policies: pols.filter((x) => x.provider_code === p.code).map(({ provider_code: _p, ...x }) => ({ ...x, effective_at: d(x.effective_at), created_at: new Date(x.created_at).toISOString() })),
  }));
}

/** Emergency stop / lift. Stopping takes effect at once (the policy gate refuses every capability); both need a reason. */
export async function setProviderEmergency(db: Db, s: Staff, code: string, disabled: boolean, reason: string): Promise<void> {
  if (!CODE.test(code)) throw new ProblemError('bad_request', 'unknown provider');
  const why = clean(reason, 300);
  if (Array.from(why).length < 5) throw new ProblemError('bad_request', disabled ? '請寫明緊急停用的原因（至少 5 字）' : '請寫明恢復的原因（至少 5 字）');
  await db.transaction(async (tx) => {
    const cur = (await tx.query<{ emergency_disabled: boolean }>(`select emergency_disabled from pr_providers where code = $1 for update`, [code])).rows[0];
    if (!cur) throw new ProblemError('not_found', 'provider not found');
    if (cur.emergency_disabled === disabled) throw new ProblemError('conflict', disabled ? '這個平台已經是緊急停用狀態' : '這個平台沒有被緊急停用');
    await tx.query(`update pr_providers set emergency_disabled = $2, emergency_reason = $3, emergency_at = now() where code = $1`, [code, disabled, why]);
    await audit(tx, s, disabled ? 'product_radar.provider_emergency_disable' : 'product_radar.provider_emergency_lift', `pr_providers/${code}`);
  });
}

/** Changes one capability. Enabling a real provider's capability needs VERIFIED eligibility and an evidence link. */
export async function setCapabilityStatus(db: Db, s: Staff, code: string, capability: Capability, status: 'unsupported' | 'auth_required' | 'enabled', evidenceUrl: string | null): Promise<void> {
  if (!CODE.test(code) || !CAPS.includes(capability)) throw new ProblemError('bad_request', 'unknown provider or capability');
  if (!['unsupported', 'auth_required', 'enabled'].includes(status)) throw new ProblemError('bad_request', 'unknown status');
  const url = (evidenceUrl ?? '').trim() || null;
  if (url && !isSafeExternalUrl(url)) throw new ProblemError('bad_request', '證據連結只接受公開的 https 網址（不能有帳號密碼、IP 位址、內部主機或非 443 埠）');
  await db.transaction(async (tx) => {
    const p = (await tx.query<{ kind: string; eligibility: string }>(`select kind, eligibility from pr_providers where code = $1 for update`, [code])).rows[0];
    if (!p) throw new ProblemError('not_found', 'provider not found');
    if (status === 'enabled' && p.kind !== 'mock') {
      await assertLaunchReady(tx, code); // PR-010: every launch-review item must pass first
      if (!url) throw new ProblemError('rule_violation', '啟用能力要附上官方文件或授權的證據連結');
    }
    try {
      await tx.query(`update pr_capabilities set status = $3, evidence_url = coalesce($4, evidence_url), checked_at = current_date where provider_code = $1 and capability = $2`,
        [code, capability, status, url]);
    } catch (e) {
      if (/mock provider/.test((e as Error).message)) throw new ProblemError('rule_violation', '模擬平台不能轉鏈或讀取成交報表');
      throw e;
    }
    await audit(tx, s, 'product_radar.capability_set', `pr_capabilities/${code}/${capability}=${status}`);
  });
}

export interface PolicyInput { version: string; channel_rules: string; ai_use: 'UNKNOWN' | 'ALLOWED' | 'DENIED'; cross_tenant_reuse: boolean; cache_ttl_hours: number | null;
  evidence_url: string | null; effective_at: string | null; note: string }
/** Adds a new policy version and makes it current. Old versions stay as they were (append-only from the desk). */
export async function addPolicyVersion(db: Db, s: Staff, code: string, i: PolicyInput): Promise<void> {
  if (!CODE.test(code)) throw new ProblemError('bad_request', 'unknown provider');
  const version = String(i.version ?? '').trim();
  if (!/^v[0-9][0-9a-z.-]{0,19}$/.test(version)) throw new ProblemError('bad_request', '版本要像 v1、v1.1、v2026-12');
  if (!['UNKNOWN', 'ALLOWED', 'DENIED'].includes(i.ai_use)) throw new ProblemError('bad_request', 'unknown ai_use');
  const ttl = i.cache_ttl_hours === null || Number.isNaN(i.cache_ttl_hours) ? null : Math.round(i.cache_ttl_hours);
  if (ttl !== null && (ttl < 1 || ttl > 8760)) throw new ProblemError('bad_request', '快取時間要介於 1–8760 小時');
  const url = (i.evidence_url ?? '').trim() || null;
  if (url && !isSafeExternalUrl(url)) throw new ProblemError('bad_request', '證據連結只接受公開的 https 網址（不能有帳號密碼、IP 位址、內部主機或非 443 埠）');
  if ((i.ai_use === 'ALLOWED' || i.cross_tenant_reuse) && !url) throw new ProblemError('rule_violation', '允許 AI 使用或跨工作空間重用，必須附上條款證據連結');
  const eff = (i.effective_at ?? '').trim() || null;
  if (eff && !/^\d{4}-\d{2}-\d{2}$/.test(eff)) throw new ProblemError('bad_request', '生效日要是 YYYY-MM-DD');
  const rules = clean(i.channel_rules, 500);
  if (Array.from(rules).length < 5) throw new ProblemError('bad_request', '請寫下通路規則摘要（至少 5 字）');
  await db.transaction(async (tx) => {
    if (!(await tx.query(`select 1 from pr_providers where code = $1 for update`, [code])).rows.length) throw new ProblemError('not_found', 'provider not found');
    if ((await tx.query(`select 1 from pr_provider_policies where provider_code = $1 and version = $2`, [code, version])).rows.length) {
      throw new ProblemError('conflict', `版本 ${version} 已存在；政策版本不能覆寫，請用新的版本號`);
    }
    await tx.query(`insert into pr_provider_policies (provider_code, version, channel_rules, ai_use, cross_tenant_reuse, cache_ttl_hours, evidence_url, effective_at, note)
                    values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [code, version, rules, i.ai_use, i.cross_tenant_reuse, ttl, url, eff, clean(i.note, 300)]);
    await tx.query(`update pr_providers set policy_version = $2 where code = $1`, [code, version]);
    await audit(tx, s, 'product_radar.policy_version', `pr_provider_policies/${code}/${version}`);
  });
}

/** Recent desk actions for the audit panel (official workspace rows only). */
export async function providerAudit(db: Queryable, officialTenantId: string, limit = 30) {
  return (await db.query<{ action: string; resource_ref: string; actor_id: string; created_at: string }>(
    `select action, resource_ref, actor_id, created_at from audit_events
      where tenant_id = $1 and action in ('product_radar.provider_emergency_disable','product_radar.provider_emergency_lift','product_radar.capability_set','product_radar.policy_version','product_radar.limits_set',
                       'product_radar.launch_check','product_radar.launch_uncheck','product_radar.eligibility_set','product_radar.provider_enable','product_radar.provider_disable')
      order by created_at desc limit $2`, [officialTenantId, limit])).rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() }));
}

/** PR-008 rate limits per provider (requests per hour and per 24 hours). Audited; the quota function reads them at once. */
export async function setProviderLimits(db: Db, s: Staff, code: string, hourly: number, daily: number): Promise<void> {
  if (!CODE.test(code)) throw new ProblemError('bad_request', 'unknown provider');
  const h = Math.round(Number(hourly)), d = Math.round(Number(daily));
  if (!Number.isFinite(h) || !Number.isFinite(d) || h < 1 || h > 100_000 || d < 1 || d > 1_000_000) throw new ProblemError('bad_request', '每小時 1–100000、每 24 小時 1–1000000');
  if (d < h) throw new ProblemError('bad_request', '24 小時上限不能小於每小時上限');
  await db.transaction(async (tx) => {
    const r = await tx.query(`update pr_provider_limits set hourly_requests = $2, daily_requests = $3, updated_at = now() where provider_code = $1 returning 1`, [code, h, d]);
    if (!r.rows.length) throw new ProblemError('not_found', 'provider not found');
    await audit(tx, s, 'product_radar.limits_set', `pr_provider_limits/${code}=${h}/h,${d}/24h`);
  });
}

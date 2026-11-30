import { ProblemError } from '@sr/contracts';
import type { Db, Queryable } from '@sr/db';
import { safeUrlOrNull } from './security.ts';
import type { Staff } from './admin.ts';

/**
 * PR-010 per-provider launch review (platform desk, owner connection). A real provider — or any of its capabilities —
 * can be enabled only when every item passes. Items derived from data cannot be ticked by hand; the three manual items
 * need a note (and the terms item an evidence link). Every change is audited. The mock provider is out of scope: it is
 * synthetic, never public, and the database already stops it from creating links or reading conversions.
 */
export type LaunchItemKey = 'eligibility' | 'policy' | 'ai_use' | 'retention' | 'rate_limit' | 'emergency_drill' | 'not_disabled' | ManualItem;
export type ManualItem = 'terms' | 'credential' | 'security_review';
export const MANUAL_ITEMS: ManualItem[] = ['terms', 'credential', 'security_review'];
export const LAUNCH_LABEL: Record<LaunchItemKey, string> = {
  eligibility: '平台資格已驗證（VERIFIED，附證據）',
  policy: '已有正式政策版本（不是 v0，附條款證據）',
  ai_use: 'AI 使用已明確決定（允許或不允許）',
  retention: '資料快取時間已設定',
  rate_limit: '已設定請求上限',
  emergency_drill: '90 天內做過緊急停用＋恢復演練',
  not_disabled: '目前沒有被緊急停用',
  terms: '已逐條閱讀官方條款（附連結）',
  credential: '憑證只存在 Vault（資料庫只有參照）',
  security_review: '資安檢查通過（SSRF、CSV 注入、提示注入、跨工作空間）',
};
export const DRILL_DAYS = 90;
const CODE = /^[a-z][a-z0-9_]{2,40}$/;
const clean = (s: string, max: number) => String(s ?? '').normalize('NFC').replace(/[\u0000-\u001F\u007F<>​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const audit = (q: Queryable, s: Staff, action: string, ref: string) =>
  q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`, [s.officialTenantId, s.userId, action, ref]);

export interface LaunchItem { key: LaunchItemKey; label: string; ok: boolean; manual: boolean; detail: string }
export interface LaunchReadiness { provider: string; applicable: boolean; ready: boolean; items: LaunchItem[] }

export async function launchReadiness(q: Queryable, code: string, now = new Date()): Promise<LaunchReadiness> {
  const p = (await q.query<{ kind: string; eligibility: string; eligibility_evidence_url: string | null; emergency_disabled: boolean; policy_version: string;
    ai_use: string | null; cache_ttl_hours: number | null; policy_evidence: string | null; has_limit: boolean }>(
    `select p.kind, p.eligibility, p.eligibility_evidence_url, p.emergency_disabled, p.policy_version, pol.ai_use, pol.cache_ttl_hours, pol.evidence_url as policy_evidence,
            exists (select 1 from pr_provider_limits l where l.provider_code = p.code) as has_limit
       from pr_providers p left join pr_provider_policies pol on pol.provider_code = p.code and pol.version = p.policy_version where p.code = $1`, [code])).rows[0];
  if (!p) throw new ProblemError('not_found', 'provider not found');
  if (p.kind === 'mock') return { provider: code, applicable: false, ready: true, items: [] };
  const since = new Date(now.getTime() - DRILL_DAYS * 86_400_000).toISOString();
  const drill = (await q.query<{ action: string }>(
    `select distinct action from audit_events where resource_ref = $1 and created_at > $2
        and action in ('product_radar.provider_emergency_disable','product_radar.provider_emergency_lift')`, [`pr_providers/${code}`, since])).rows.length === 2;
  const manual = (await q.query<{ item: ManualItem; note: string; checked_at: string }>(`select item, note, checked_at from pr_launch_checks where provider_code = $1`, [code])).rows;
  const item = (key: LaunchItemKey, ok: boolean, detail: string, isManual = false): LaunchItem => ({ key, label: LAUNCH_LABEL[key], ok, manual: isManual, detail });
  const items: LaunchItem[] = [
    item('eligibility', p.eligibility === 'VERIFIED' && !!p.eligibility_evidence_url, `目前：${p.eligibility}${p.eligibility_evidence_url ? '（有證據）' : '（沒有證據）'}`),
    item('policy', p.policy_version !== 'v0' && !!p.policy_evidence, `目前版本 ${p.policy_version}${p.policy_evidence ? '（有條款證據）' : '（沒有條款證據）'}`),
    item('ai_use', !!p.ai_use && p.ai_use !== 'UNKNOWN', `目前：${p.ai_use ?? '未知'}`),
    item('retention', p.cache_ttl_hours !== null, p.cache_ttl_hours === null ? '未設定' : `${p.cache_ttl_hours} 小時`),
    item('rate_limit', p.has_limit, p.has_limit ? '已設定' : '未設定（搜尋一律被拒絕）'),
    item('emergency_drill', drill, drill ? `${DRILL_DAYS} 天內有停用與恢復紀錄` : `${DRILL_DAYS} 天內沒有完整的停用＋恢復紀錄`),
    item('not_disabled', !p.emergency_disabled, p.emergency_disabled ? '緊急停用中' : '正常'),
    ...MANUAL_ITEMS.map((k) => {
      const m = manual.find((x) => x.item === k);
      return item(k, !!m, m ? `${m.note}（${new Date(m.checked_at).toISOString().slice(0, 10)}）` : '尚未確認', true);
    }),
  ];
  return { provider: code, applicable: true, ready: items.every((i) => i.ok), items };
}

/** Records (or clears) a manual launch item. The terms item needs an evidence link; every item needs a note. */
export async function setLaunchCheck(db: Db, s: Staff, code: string, item: ManualItem, done: boolean, note: string, evidenceUrl: string | null): Promise<void> {
  if (!CODE.test(code) || !MANUAL_ITEMS.includes(item)) throw new ProblemError('bad_request', 'unknown provider or item');
  await db.transaction(async (tx) => {
    const p = (await tx.query<{ kind: string }>(`select kind from pr_providers where code = $1 for update`, [code])).rows[0];
    if (!p) throw new ProblemError('not_found', 'provider not found');
    if (p.kind === 'mock') throw new ProblemError('rule_violation', '模擬平台不需要上線審批');
    if (!done) {
      await tx.query(`delete from pr_launch_checks where provider_code = $1 and item = $2`, [code, item]);
    } else {
      const why = clean(note, 300);
      if (Array.from(why).length < 5) throw new ProblemError('bad_request', '請寫下確認的內容（至少 5 字）');
      const url = safeUrlOrNull(evidenceUrl, '證據連結');
      if (item === 'terms' && !url) throw new ProblemError('bad_request', '條款確認要附上官方條款的連結');
      await tx.query(`insert into pr_launch_checks (provider_code, item, evidence_url, note, checked_by) values ($1,$2,$3,$4,$5)
                      on conflict (provider_code, item) do update set evidence_url = excluded.evidence_url, note = excluded.note, checked_by = excluded.checked_by, checked_at = now()`,
        [code, item, url, why, s.userId]);
    }
    await audit(tx, s, done ? 'product_radar.launch_check' : 'product_radar.launch_uncheck', `pr_launch_checks/${code}/${item}`);
  });
}

/** Eligibility is the platform's own decision about the owner's account; VERIFIED needs an evidence link. */
export async function setEligibility(db: Db, s: Staff, code: string, eligibility: string, note: string, evidenceUrl: string | null): Promise<void> {
  if (!CODE.test(code)) throw new ProblemError('bad_request', 'unknown provider');
  if (!['UNKNOWN', 'PENDING', 'VERIFIED', 'DENIED', 'EXPIRED'].includes(eligibility)) throw new ProblemError('bad_request', 'unknown eligibility');
  const url = safeUrlOrNull(evidenceUrl, '證據連結');
  if (eligibility === 'VERIFIED' && !url) throw new ProblemError('rule_violation', '標成已驗證（VERIFIED）要附上審核通過的證據連結');
  const why = clean(note, 300);
  await db.transaction(async (tx) => {
    const p = (await tx.query<{ kind: string }>(`select kind from pr_providers where code = $1 for update`, [code])).rows[0];
    if (!p) throw new ProblemError('not_found', 'provider not found');
    if (p.kind === 'mock') throw new ProblemError('rule_violation', '模擬平台的資格固定為已驗證');
    // leaving VERIFIED switches the provider off at once (fail closed)
    await tx.query(`update pr_providers set eligibility = $2, eligibility_note = case when $3 = '' then eligibility_note else $3 end, eligibility_evidence_url = $4,
                      checked_at = current_date, enabled = case when $2 = 'VERIFIED' then enabled else false end where code = $1`, [code, eligibility, why, url]);
    await audit(tx, s, 'product_radar.eligibility_set', `pr_providers/${code}=${eligibility}`);
  });
}

/** Turns a real provider on (only when the launch review passes) or off (always allowed). */
export async function setProviderEnabled(db: Db, s: Staff, code: string, enabled: boolean): Promise<void> {
  if (!CODE.test(code)) throw new ProblemError('bad_request', 'unknown provider');
  await db.transaction(async (tx) => {
    const p = (await tx.query<{ kind: string }>(`select kind from pr_providers where code = $1 for update`, [code])).rows[0];
    if (!p) throw new ProblemError('not_found', 'provider not found');
    if (enabled) await assertLaunchReady(tx, code);
    await tx.query(`update pr_providers set enabled = $2 where code = $1`, [code, enabled]);
    await audit(tx, s, enabled ? 'product_radar.provider_enable' : 'product_radar.provider_disable', `pr_providers/${code}`);
  });
}

export async function assertLaunchReady(q: Queryable, code: string): Promise<void> {
  const r = await launchReadiness(q, code);
  if (!r.applicable || r.ready) return;
  throw new ProblemError('rule_violation', `上線審批還沒完成：${r.items.filter((i) => !i.ok).map((i) => i.label).join('、')}`);
}

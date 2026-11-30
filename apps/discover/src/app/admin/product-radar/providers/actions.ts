'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { addPolicyVersion, setCapabilityStatus, setProviderEmergency, setProviderLimits, type Capability } from '@sr/product-radar';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();

/** PR-UI-10 platform provider desk: official workspace + radar:admin only. Every change is audited in the module. */
export async function providerDeskAction(form: FormData) {
  const op = str(form, 'op');
  const code = str(form, 'provider');
  let msg = '', ok = '';
  try {
    const ctx = await requireTenant('radar:admin', OFFICIAL_TENANT_SLUG);
    const staff = { officialTenantId: ctx.tenantId, userId: ctx.userId };
    const db = await getDb();
    if (op === 'disable' || op === 'lift') {
      if (op === 'disable' && str(form, 'confirm') !== code) throw new ProblemError('bad_request', '請輸入平台代碼確認緊急停用');
      await setProviderEmergency(db, staff, code, op === 'disable', str(form, 'reason'));
      ok = op === 'disable' ? `已緊急停用 ${code}：所有能力立即停止` : `已恢復 ${code}`;
    } else if (op === 'capability') {
      await setCapabilityStatus(db, staff, code, str(form, 'capability') as Capability, str(form, 'status') as 'enabled', str(form, 'evidence_url') || null);
      ok = `已更新 ${code} 的能力狀態`;
    } else if (op === 'policy') {
      const ttl = str(form, 'cache_ttl_hours');
      await addPolicyVersion(db, staff, code, {
        version: str(form, 'version'), channel_rules: str(form, 'channel_rules'), ai_use: (str(form, 'ai_use') || 'UNKNOWN') as 'UNKNOWN',
        cross_tenant_reuse: form.get('cross_tenant_reuse') === 'on', cache_ttl_hours: ttl ? Number(ttl) : null,
        evidence_url: str(form, 'evidence_url') || null, effective_at: str(form, 'effective_at') || null, note: str(form, 'note'),
      });
      ok = `已新增 ${code} 的政策版本 ${str(form, 'version')}`;
    } else if (op === 'limits') {
      await setProviderLimits(db, staff, code, Number(str(form, 'hourly')), Number(str(form, 'daily')));
      ok = `已更新 ${code} 的請求上限`;
    } else throw new ProblemError('bad_request', 'unknown operation');
  } catch (e) {
    msg = e instanceof ProblemError ? e.message : '操作失敗';
    if (!(e instanceof ProblemError)) console.error(e);
  }
  revalidatePath('/admin/product-radar/providers');
  const back = str(form, 'back') === 'ops' ? '/admin/product-radar/ops' : '/admin/product-radar/providers';
  revalidatePath(back);
  redirect(`${back}?${msg ? `error=${encodeURIComponent(msg)}` : `ok=${encodeURIComponent(ok)}`}${code ? `#p-${code}` : ''}`);
}

'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ProblemError } from '@sr/contracts';
import { withUser } from '@sr/db';
import { cancelRequest, createRequest, fulfillSelfService, setConsent } from '@sr/privacy';
import { DEFAULT_MARKET, getDb } from '@/lib/db.ts';
import { getSession } from '@/lib/session.ts';
import { clearStepUp, issueStepUp, readStepUp, stepUpAvailable } from '@/lib/stepup.ts';

const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const back = (q: string) => redirect(`/me?${q}#privacy`);

async function me() {
  const s = await getSession();
  if (!s) throw new ProblemError('unauthenticated', '請先登入');
  return s.user;
}

export async function consentAction(form: FormData) {
  let msg = 'ok=' + encodeURIComponent('已更新偏好');
  try {
    const u = await me();
    await withUser(await getDb(), u.id, (q) => setConsent(q, u.id, str(form, 'purpose'), str(form, 'state') === 'granted' ? 'granted' : 'withdrawn'));
  } catch (e) {
    msg = 'error=' + encodeURIComponent(e instanceof ProblemError ? e.message : '操作失敗');
  }
  revalidatePath('/me');
  back(msg);
}

export async function privacyRequestAction(form: FormData) {
  let msg = '';
  try {
    const u = await me();
    const kind = str(form, 'kind');
    if (kind === 'delete' && str(form, 'confirm') !== '刪除') throw new ProblemError('bad_request', '請輸入「刪除」確認');
    const stepUpAt = kind === 'delete' ? await readStepUp(u.id) : null;
    const db = await getDb();
    const r = await withUser(db, u.id, (q) => createRequest(q, u.id, { kind, market: DEFAULT_MARKET, details: str(form, 'details'), stepUpAt }));
    if (kind === 'access' || kind === 'export') await fulfillSelfService(db, r.id); // own data, generated on download through RLS
    if (kind === 'delete') await clearStepUp(); // one step-up, one sensitive action
    msg = 'ok=' + encodeURIComponent(kind === 'export' ? '已建立，可以下載了' : kind === 'access' ? '已建立，資料顯示在下方' : '已收到請求，會在期限內處理');
  } catch (e) {
    msg = 'error=' + encodeURIComponent(e instanceof ProblemError ? e.message : '操作失敗');
  }
  revalidatePath('/me');
  back(msg);
}

export async function cancelRequestAction(form: FormData) {
  let msg = 'ok=' + encodeURIComponent('已取消');
  try {
    const u = await me();
    await withUser(await getDb(), u.id, (q) => cancelRequest(q, str(form, 'id')));
  } catch (e) {
    msg = 'error=' + encodeURIComponent(e instanceof ProblemError ? e.message : '操作失敗');
  }
  revalidatePath('/me');
  back(msg);
}

/** DEV: stands in for an OIDC re-login. Production needs Identity (SR-002) and fails closed. */
export async function stepUpAction() {
  let msg = 'ok=' + encodeURIComponent('已重新驗證，10 分鐘內有效');
  try {
    const u = await me();
    if (!stepUpAvailable()) throw new ProblemError('unavailable', '重新驗證需要正式登入服務，目前尚未開放');
    await issueStepUp(u.id);
  } catch (e) {
    msg = 'error=' + encodeURIComponent(e instanceof ProblemError ? e.message : '操作失敗');
  }
  back(msg);
}

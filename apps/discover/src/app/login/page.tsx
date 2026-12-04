import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session.ts';
import { emailAuthConfigured } from '@/lib/email-auth.ts';
import { requestCode, confirmCode } from './actions.ts';

export const dynamic='force-dynamic';
export const metadata={title:'會員登入與註冊',robots:{index:false,follow:false}};
const notices:Record<string,string>={sent:'驗證碼已寄出，請查看電子郵件（含垃圾郵件）。',retry:'暫時無法寄送，請稍後再試。',failed:'驗證碼無效、已過期或嘗試次數過多。',invalid:'請確認電子郵件與驗證碼。',disabled:'正式電子郵件登入尚未啟用。'};
export default async function LoginPage({searchParams}:{searchParams:Promise<{notice?:string}>}){
  if(await getSession()) redirect('/me');
  const {notice}=await searchParams;
  const ready=emailAuthConfigured();
  return <div className="wrap page-pad me"><h1>會員登入與註冊</h1>
    <p className="muted">使用電子郵件驗證碼登入，新會員驗證後自動註冊。不需要密碼。</p>
    {notice && notices[notice] && <p className={notice==='sent'?'notice ok':'notice'} role="status">{notices[notice]}</p>}
    {!ready ? <p className="notice">正式電子郵件登入尚未啟用。</p>:<div className="me-grid">
      <section className="panel box me-card"><h2>1. 取得驗證碼</h2>
      <form action={requestCode} className="stack"><label>電子郵件<input type="email" name="email" required maxLength={254} autoComplete="email"/></label>
      <p className="tiny muted">每次寄送至少間隔 60 秒。電子郵件僅用於身分驗證及必要服務通知，不會自動訂閱行銷信。</p>
      <button className="btn btn-ink" type="submit">寄送驗證碼</button></form></section>
      <section className="panel box me-card"><h2>2. 驗證並登入</h2>
      <form action={confirmCode} className="stack"><label>同一電子郵件<input type="email" name="email" required maxLength={254} autoComplete="email"/></label>
      <label>六位數驗證碼<input name="code" required pattern="[0-9]{6}" maxLength={6} inputMode="numeric" autoComplete="one-time-code"/></label>
      <button type="submit" className="btn btn-ink">驗證並登入</button></form></section>
    </div>}
    <p><Link href="/me">返回買家中心</Link></p></div>;
}

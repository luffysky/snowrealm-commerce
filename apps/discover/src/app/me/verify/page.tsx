import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session.ts';
import { emailAuthConfigured } from '@/lib/email-auth.ts';
import { requestVerification, confirmVerification } from './actions.ts';
export const dynamic='force-dynamic';
export const metadata={title:'重新驗證身分',robots:{index:false,follow:false}};
export default async function VerifyPage({searchParams}:{searchParams:Promise<{notice?:string}>}) {
  if(!await getSession()) redirect('/login');
  if(!emailAuthConfigured()) redirect('/me');
  const {notice}=await searchParams;
  return <div className="wrap page-pad me"><h1>重新驗證身分</h1><p className="muted">為保護你的帳號，敏感操作需要再次驗證目前帳號的電子郵件。驗證完成後十分鐘內可使用一次。</p>
  {notice==='sent'&&<p role="status" className="notice ok">已寄出驗證碼，請查看你的信箱。</p>}
  {notice==='retry'&&<p role="alert" className="notice">暫時無法寄送，請稍後再試。</p>}
  {notice==='failed'&&<p role="alert" className="notice">驗證碼無效、已過期或嘗試次數過多。</p>}
  <section className="panel box me-card"><form action={requestVerification}><button type="submit" className="btn btn-ink">寄送驗證碼至目前帳號</button></form>
  <form action={confirmVerification} className="stack"><label>六位數驗證碼<input name="code" required pattern="[0-9]{6}" maxLength={6} inputMode="numeric" autoComplete="one-time-code"/></label><button className="btn btn-ink" type="submit">重新驗證</button></form></section>
  <p><Link href="/me#privacy">返回買家中心</Link></p></div>;
}

'use server';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { emailForSession, reserveEmailCode, invalidateEmailCode, stepUpBrowser, verifyEmailStepUp } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { getSession } from '@/lib/session.ts';
import { AUTH_COOKIE, emailAuthConfigured, sendLoginCode } from '@/lib/email-auth.ts';

async function context() {
  if(!emailAuthConfigured()) redirect('/me');
  const s=await getSession(), token=(await cookies()).get(AUTH_COOKIE)?.value;
  if(!s || !token) redirect('/login');
  return {id:s.user.id,token,db:await getDb()};
}
export async function requestVerification() {
  const {id,token,db}=await context();
  let sent=false;
  try {
    const email=await emailForSession(db,token,process.env.AUTH_SESSION_SECRET!,id);
    if(email) {
      const h=await headers(), ip=process.env.VERCEL==='1'?h.get('x-vercel-forwarded-for')?.split(',')[0]?.trim():null;
      const c=await reserveEmailCode(db,email,stepUpBrowser(token,process.env.AUTH_SESSION_SECRET!),process.env.AUTH_OTP_SECRET!,ip??null);
      if(c) {try {await sendLoginCode(email,c.code,c.id);sent=true;} catch {await invalidateEmailCode(db,c.id);}}
    }
  } catch { /* fail closed */ }
  redirect('/me/verify?notice='+(sent?'sent':'retry'));
}
export async function confirmVerification(form:FormData) {
  const {id,token,db}=await context();
  let ok=false;
  try {ok=await verifyEmailStepUp(db,token,id,String(form.get('code')??'').trim(),process.env.AUTH_OTP_SECRET!,process.env.AUTH_SESSION_SECRET!);} catch { /* fail closed */ }
  if(!ok) redirect('/me/verify?notice=failed');
  redirect('/me?ok='+encodeURIComponent('已重新驗證，10 分鐘內有效')+'#privacy');
}

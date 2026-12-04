'use server';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { normalizeEmail, newBrowserToken, reserveEmailCode, invalidateEmailCode, verifyEmailCode, revokeEmailSession } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { AUTH_COOKIE, CHALLENGE_COOKIE, emailAuthConfigured, sendLoginCode } from '@/lib/email-auth.ts';

const cookieOpts = { httpOnly: true, secure: true, sameSite: 'strict' as const, path: '/' };
export async function requestCode(form:FormData) {
  if (!emailAuthConfigured()) redirect('/login?notice=disabled');
  const email = normalizeEmail(String(form.get('email')??''));
  if (!email) redirect('/login?notice=invalid');
  const jar = await cookies();
  const existing = jar.get(CHALLENGE_COOKIE)?.value;
  const browser = existing && /^[a-f0-9]{64}$/.test(existing) ? existing : newBrowserToken();
  let sent = false;
  try {
    const db = await getDb();
    const h = await headers();
    const ip = process.env.VERCEL === '1' ? h.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() : null;
    const challenge = await reserveEmailCode(db,email,browser,process.env.AUTH_OTP_SECRET!,ip ?? null);
    if (challenge) {
      try { await sendLoginCode(email,challenge.code,challenge.id); sent=true; }
      catch { await invalidateEmailCode(db,challenge.id); }
    }
  } catch { /* Never log email, code, or provider errors. */ }
  jar.set(CHALLENGE_COOKIE,browser,{...cookieOpts,maxAge:86400});
  redirect(sent ? '/login?notice=sent' : '/login?notice=retry');
}
export async function confirmCode(form:FormData) {
  if (!emailAuthConfigured()) redirect('/login?notice=disabled');
  const email=normalizeEmail(String(form.get('email')??''));
  const code=String(form.get('code')??'').trim();
  const jar=await cookies();
  const browser=jar.get(CHALLENGE_COOKIE)?.value;
  if (!email || !browser || !/^[a-f0-9]{64}$/.test(browser)) redirect('/login?notice=invalid');
  let result: Awaited<ReturnType<typeof verifyEmailCode>> = null;
  try { result=await verifyEmailCode(await getDb(),email,browser,code,process.env.AUTH_OTP_SECRET!,process.env.AUTH_SESSION_SECRET!); } catch { /* fail closed */ }
  if (!result) redirect('/login?notice=failed');
  jar.set(AUTH_COOKIE,result.token,{...cookieOpts,maxAge:604800});
  jar.delete(CHALLENGE_COOKIE);
  redirect('/me');
}
export async function signOut() {
  const jar=await cookies();
  const token=jar.get(AUTH_COOKIE)?.value;
  if(token && process.env.AUTH_SESSION_SECRET) await revokeEmailSession(await getDb(),token,process.env.AUTH_SESSION_SECRET);
  jar.delete(AUTH_COOKIE);
  jar.delete(CHALLENGE_COOKIE);
  redirect('/login');
}

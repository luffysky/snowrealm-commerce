import 'server-only';
export const AUTH_COOKIE = '__Host-sr_session';
export const CHALLENGE_COOKIE = '__Host-sr_challenge';
export function emailAuthConfigured() {
  return process.env.AUTH_EMAIL_ENABLED === 'true' &&
    process.env.DATABASE_DRIVER === 'neon' &&
    !!process.env.DATABASE_URL &&
    !!process.env.RESEND_API_KEY && !!process.env.RESEND_FROM_EMAIL &&
    /^[a-f0-9]{64}$/i.test(process.env.AUTH_OTP_SECRET ?? '') &&
    /^[a-f0-9]{64}$/i.test(process.env.AUTH_SESSION_SECRET ?? '') &&
    process.env.AUTH_OTP_SECRET !== process.env.AUTH_SESSION_SECRET;
}
export async function sendLoginCode(email:string,code:string,id:string) {
  const res = await fetch('https://api.resend.com/emails', {
    method:'POST', headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'commerce-otp-'+id},
    body:JSON.stringify({from:process.env.RESEND_FROM_EMAIL,to:[email],subject:'SnowRealm 登入驗證碼',text:'你的 SnowRealm 登入驗證碼：'+code+'。10 分鐘內有效，請勿分享。若非本人操作請忽略。'}),
    cache:'no-store',signal:AbortSignal.timeout(10000)
  });
  if(!res.ok) throw new Error('Email delivery unavailable');
}

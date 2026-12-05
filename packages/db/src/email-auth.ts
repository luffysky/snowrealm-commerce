import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Db } from './client.ts';

export const normalizeEmail = (raw: string): string | null => {
  const s = raw.trim().toLowerCase();
  return s.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(s) ? s : null;
};
const mac = (secret: string, value: string) => createHmac('sha256', secret).update(value).digest('hex');
const same = (a: string,b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a),Buffer.from(b));
export const newBrowserToken = () => randomBytes(32).toString('hex');
export async function reserveEmailCode(db: Db, email: string, browser: string, secret: string, ip: string | null = null) {
  const key = mac(secret, 'email:'+email);
  const code = String(randomInt(0,1000000)).padStart(6,'0');
  const id = randomUUID();
  return db.transaction(async q => {
    // Global lock serializes quotas across all instances. Never hold it during network I/O.
    await q.query("select pg_advisory_xact_lock(386001)");
    const r = (await q.query<{recent:number; daily:number; global_daily:number; global_month:number; browser_daily:number;ip_daily:number}>(`
      select count(*) filter (where email_key=$1 and created_at>now()-interval '60 seconds')::int as recent,
      count(*) filter (where email_key=$1 and created_at>now()-interval '24 hours')::int as daily,
      count(*) filter (where created_at>now()-interval '24 hours')::int as global_daily,
      count(*) filter (where created_at>now()-interval '31 days')::int as global_month,
      count(*) filter (where browser_hash=$2 and created_at>now()-interval '24 hours')::int as browser_daily,
      count(*) filter (where ip_hash=$3 and created_at>now()-interval '24 hours')::int as ip_daily
      from email_auth_challenges`,[key,mac(secret,'browser:'+browser),ip ? mac(secret,'ip:'+ip) : null])).rows[0]!;
    if(r.recent || r.daily>=5 || r.browser_daily>=10 || r.ip_daily>=15 || r.global_daily>=90 || r.global_month>=2700) return null;
    await q.query('update email_auth_challenges set consumed_at=now() where email_key=$1 and consumed_at is null',[key]);
    await q.query("insert into email_auth_challenges(id,email_key,code_hash,browser_hash,ip_hash,expires_at) values($1,$2,$3,$4,$5,now()+interval '10 minutes')",[id,key,mac(secret,'code:'+id+':'+code),mac(secret,'browser:'+browser),ip ? mac(secret,'ip:'+ip) : null]);
    return { id,code };
  });
}
export async function invalidateEmailCode(db:Db,id:string) {
  await db.query('update email_auth_challenges set consumed_at=now() where id=$1 and consumed_at is null',[id]);
}
export async function verifyEmailCode(db: Db, email: string, browser: string, code: string, otpSecret: string, sessionSecret: string) {
  if(!/^\d{6}$/.test(code)) return null;
  const key = mac(otpSecret,'email:'+email);
  return db.transaction(async q => {
    await q.query('select pg_advisory_xact_lock(386001)');
    const r=(await q.query<{id:string;code_hash:string}>(`select id,code_hash from email_auth_challenges where email_key=$1 and browser_hash=$2
      and consumed_at is null and expires_at>now() and attempts<5 order by created_at desc limit 1 for update`,[key,mac(otpSecret,'browser:'+browser)])).rows[0];
    if(!r) return null;
    if(!same(r.code_hash,mac(otpSecret,'code:'+r.id+':'+code))) {
      await q.query('update email_auth_challenges set attempts=attempts+1 where id=$1',[r.id]);
      return null;
    }
    await q.query('update email_auth_challenges set consumed_at=now() where id=$1',[r.id]);
    let user=(await q.query<{id:string;status:string}>(`select u.id,u.status from email_auth_accounts a join users u on u.id=a.user_id where a.email=$1 for update of u`,[email])).rows[0];
    if(!user){
      const id=randomUUID();
      await q.query("insert into users(id,identity_subject,display_name) values($1,$2,'SnowRealm 會員')",[id,'commerce-email|'+id]);
      await q.query('insert into email_auth_accounts(user_id,email) values($1,$2)',[id,email]);
      user={id,status:'active'};
    }
    if(user.status!=='active') return null;
    const token=newBrowserToken();
    await q.query("insert into email_auth_sessions(token_hash,user_id,expires_at) values($1,$2,now()+interval '7 days')",[mac(sessionSecret,'session:'+token),user.id]);
    return {token,userId:user.id};
  });
}
export async function readEmailSession(db:Db,token:string,secret:string) {
  if(!/^[a-f0-9]{64}$/.test(token)) return null;
  return (await db.query<{subject:string}>(`select u.identity_subject as subject from email_auth_sessions s join users u on u.id=s.user_id
    where s.token_hash=$1 and s.revoked_at is null and s.expires_at>now() and u.status='active'`,[mac(secret,'session:'+token)])).rows[0]?.subject??null;
}
export async function revokeEmailSession(db:Db,token:string,secret:string) {
  await db.query('update email_auth_sessions set revoked_at=now() where token_hash=$1 and revoked_at is null',[mac(secret,'session:'+token)]);
}

/** Keep quota records for 31 days; purge expired sessions after one day. */
export async function purgeEmailAuth(db:Db) {
  return db.transaction(async q=>{
    const challenges=await q.query("delete from email_auth_challenges where created_at<now()-interval '32 days' returning 1");
    const sessions=await q.query("delete from email_auth_sessions where expires_at<now()-interval '1 day' or revoked_at<now()-interval '1 day' returning 1");
    return {challenges:challenges.rows.length,sessions:sessions.rows.length};
  });
}

/** A step-up challenge is distinct from login and bound to an existing session. */
export function stepUpBrowser(token: string, secret: string) { return mac(secret,'step-up:'+token); }
export async function emailForSession(db: Db, token: string, secret: string, userId: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return (await db.query<{email:string}>(`select a.email from email_auth_sessions s join email_auth_accounts a on a.user_id=s.user_id join users u on u.id=s.user_id
    where s.token_hash=$1 and s.user_id=$2 and s.revoked_at is null and s.expires_at>now() and u.status='active'`,[mac(secret,'session:'+token),userId])).rows[0]?.email??null;
}
export async function verifyEmailStepUp(db:Db, token:string, userId:string, code:string, otpSecret:string, sessionSecret:string) {
  if (!/^[a-f0-9]{64}$/.test(token) || !/^\d{6}$/.test(code)) return false;
  return db.transaction(async q=>{
    await q.query('select pg_advisory_xact_lock(386001)');
    const hash=mac(sessionSecret,'session:'+token);
    const s=(await q.query<{email:string}>(`select a.email from email_auth_sessions s join email_auth_accounts a on a.user_id=s.user_id join users u on u.id=s.user_id
      where s.token_hash=$1 and s.user_id=$2 and s.revoked_at is null and s.expires_at>now() and u.status='active' for update of s`,[hash,userId])).rows[0];
    if(!s) return false;
    const r=(await q.query<{id:string;code_hash:string}>(`select id,code_hash from email_auth_challenges where email_key=$1 and browser_hash=$2 and consumed_at is null and expires_at>now() and attempts<5 order by created_at desc limit 1 for update`,[mac(otpSecret,'email:'+s.email),mac(otpSecret,'browser:'+stepUpBrowser(token,sessionSecret))])).rows[0];
    if(!r) return false;
    if(!same(r.code_hash,mac(otpSecret,'code:'+r.id+':'+code))) {
      await q.query('update email_auth_challenges set attempts=attempts+1 where id=$1',[r.id]);
      return false;
    }
    await q.query('update email_auth_challenges set consumed_at=now() where id=$1',[r.id]);
    await q.query('update email_auth_sessions set step_up_at=now() where token_hash=$1',[hash]);
    return true;
  });
}
export async function emailStepUp(db:Db,token:string,userId:string,secret:string,consume=false):Promise<Date|null> {
  if(!/^[a-f0-9]{64}$/.test(token)) return null;
  const where="s.token_hash=$1 and s.user_id=$2 and s.revoked_at is null and s.expires_at>now() and s.step_up_at>now()-interval '10 minutes' and exists(select 1 from users u where u.id=s.user_id and u.status='active')";
  const params=[mac(secret,'session:'+token),userId];
  return db.transaction(async q=>{
    const r=(await q.query<{step_up_at:string}>(`select step_up_at from email_auth_sessions s where ${where} for update`,params)).rows[0];
    if(!r) return null;
    if(consume) await q.query('update email_auth_sessions set step_up_at=null where token_hash=$1',[params[0]]);
    return new Date(r.step_up_at);
  });
}

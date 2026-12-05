import { describe, expect, it } from 'vitest';
import { openDb, migrate, newBrowserToken, reserveEmailCode, verifyEmailCode, stepUpBrowser, emailForSession, verifyEmailStepUp, emailStepUp, revokeEmailSession } from '@sr/db';
const otp='a'.repeat(64), secret='b'.repeat(64);
describe('email step-up',()=>{
  it('requires fresh OTP for the same live session, expires, and can be consumed only once',async()=>{
    const db=await openDb();
    try {
      await migrate(db);
      const email='stepup@example.test', browser=newBrowserToken();
      const initial=await reserveEmailCode(db,email,browser,otp);
      const s=(await verifyEmailCode(db,email,browser,initial!.code,otp,secret))!;
      expect(s).not.toBeNull();
      expect(await emailStepUp(db,s.token,s.userId,secret)).toBeNull();
      expect(await emailForSession(db,s.token,secret,s.userId)).toBe(email);
      await db.query("update email_auth_challenges set created_at=now()-interval '2 minutes'");
      const c=(await reserveEmailCode(db,email,stepUpBrowser(s.token,secret),otp))!;
      expect(c).not.toBeNull();
      expect(await verifyEmailStepUp(db,newBrowserToken(),s.userId,c.code,otp,secret)).toBe(false);
      expect(await verifyEmailCode(db,email,browser,c.code,otp,secret)).toBeNull();
      expect(await verifyEmailStepUp(db,s.token,s.userId,c.code,otp,secret)).toBe(true);
      expect(await verifyEmailStepUp(db,s.token,s.userId,c.code,otp,secret)).toBe(false);
      expect(await emailStepUp(db,s.token,s.userId,secret)).toBeInstanceOf(Date);
      const results=await Promise.all([emailStepUp(db,s.token,s.userId,secret,true),emailStepUp(db,s.token,s.userId,secret,true)]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await emailStepUp(db,s.token,s.userId,secret)).toBeNull();
      await db.query("update email_auth_sessions set step_up_at=now()-interval '11 minutes'");
      expect(await emailStepUp(db,s.token,s.userId,secret)).toBeNull();
      await db.query("update email_auth_sessions set step_up_at=now()");
      await revokeEmailSession(db,s.token,secret);
      expect(await emailStepUp(db,s.token,s.userId,secret)).toBeNull();
      expect(await emailForSession(db,s.token,secret,s.userId)).toBeNull();
    }finally{await db.close();}
  });
});

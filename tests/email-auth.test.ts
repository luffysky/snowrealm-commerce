import { describe, expect, it } from 'vitest';
import { openDb, migrate, normalizeEmail, newBrowserToken, reserveEmailCode, verifyEmailCode, readEmailSession, revokeEmailSession, withPublic, withUser } from '@sr/db';
const otpSecret = 'a'.repeat(64), sessionSecret = 'b'.repeat(64);
describe('email authentication', () => {
  it('normalizes email and rejects malformed inputs', () => {
    expect(normalizeEmail(' A@Example.test ')).toBe('a@example.test');
    expect(normalizeEmail('not-an-email')).toBeNull();
    expect(normalizeEmail('a@example.test\nBCC: x@example.test')).toBeNull();
  });
  it('registers only after OTP, binds browser, limits guesses, rejects replay, isolates and revokes sessions', async () => {
    const db = await openDb();
    try {
      await migrate(db);
      const email='buyer@example.test', browser=newBrowserToken();
      const c=await reserveEmailCode(db,email,browser,otpSecret,'192.0.2.1');
      expect(c).not.toBeNull();
      expect(await reserveEmailCode(db,email,browser,otpSecret)).toBeNull();
      expect(await verifyEmailCode(db,email,newBrowserToken(),c!.code,otpSecret,sessionSecret)).toBeNull();
      const wrong=c!.code==='000000'?'000001':'000000';
      expect(await verifyEmailCode(db,email,browser,wrong,otpSecret,sessionSecret)).toBeNull();
      const session=await verifyEmailCode(db,email,browser,c!.code,otpSecret,sessionSecret);
      expect(session).not.toBeNull();
      expect(await verifyEmailCode(db,email,browser,c!.code,otpSecret,sessionSecret)).toBeNull();
      expect(await readEmailSession(db,session!.token,sessionSecret)).toBe('commerce-email|'+session!.userId);
      expect(await readEmailSession(db,session!.token,otpSecret)).toBeNull();
      expect((await db.query('select * from memberships where user_id=$1',[session!.userId])).rows).toHaveLength(0);
      expect((await withPublic(db,q=>q.query('select email from email_auth_accounts'))).rows).toHaveLength(0);
      expect((await withUser(db,session!.userId,q=>q.query('select email from email_auth_accounts'))).rows).toEqual([{email}]);
      await revokeEmailSession(db,session!.token,sessionSecret);
      expect(await readEmailSession(db,session!.token,sessionSecret)).toBeNull();
      const other='other@example.test', b=newBrowserToken(), second=await reserveEmailCode(db,other,b,otpSecret);
      expect(second).not.toBeNull();
      for(let i=0;i<5;i++) expect(await verifyEmailCode(db,other,b,second!.code==='000000'?'000001':'000000',otpSecret,sessionSecret)).toBeNull();
      expect(await verifyEmailCode(db,other,b,second!.code,otpSecret,sessionSecret)).toBeNull();
    } finally { await db.close(); }
  });
});

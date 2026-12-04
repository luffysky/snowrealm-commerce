import { describe, expect, it } from 'vitest';
import { decodeAuthSecret, validAuthSecrets } from '../apps/discover/src/lib/auth-secret-policy.ts';
describe('email auth secret formats', () => {
  const a=Buffer.alloc(32,251), b=Buffer.alloc(32,253);
  it('accepts independent 32-byte hex, base64 and base64url keys', () => {
    for (const format of ['hex','base64','base64url'] as const) {
      expect(decodeAuthSecret(a.toString(format))).toEqual(a);
      expect(validAuthSecrets(a.toString(format),b.toString('base64'))).toBe(true);
    }
    expect(decodeAuthSecret(a.toString('base64').replace(/=$/,''))).toEqual(a);
  });
  it('rejects short, malformed, noncanonical or identical key material', () => {
    for (const v of [undefined,'', 'a'.repeat(32), Buffer.alloc(31).toString('base64'), Buffer.alloc(33).toString('base64'), a.toString('base64')+'=', ' '+a.toString('base64'), 'A'.repeat(42)+'B=']) expect(decodeAuthSecret(v)).toBeNull();
    expect(validAuthSecrets(a.toString('hex'),a.toString('base64'))).toBe(false);
    expect(validAuthSecrets(a.toString('base64'),a.toString('base64url'))).toBe(false);
  });
});

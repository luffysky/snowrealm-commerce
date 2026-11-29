/** SPEC §17/§22, SEC-03: credentials live in the Vault; the DB, logs and responses only ever see `vault://` references. */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { attachAccountCredential, resolveAccountCredential, revokeAccount } from '@sr/affiliate';
import { IDS, withTenant, type Db } from '@sr/db';
import {
  formatVaultRef, isVaultRef, LocalVault, openVault, parseKeyring, parseVaultRef, redactSecrets, SecretValue,
  type VaultAccessRecord,
} from '@sr/vault';
import { freshDb } from './helpers.ts';

const TA = IDS.tenants.official, TB = IDS.tenants.creatorB;
const key = () => randomBytes(32);
const ring = (...keys: Buffer[]) => new Map(keys.map((k, i) => [i + 1, k] as const));
const asA = { tenantId: TA, purpose: 'test.read' };
const SAMPLE = 'tok_synthetic_' + 'a1b2c3d4e5f6'; // synthetic, not a real credential
const dir = mkdtempSync(join(tmpdir(), 'sr-vault-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('vault:// references', () => {
  it('parses tenant and platform references and rejects anything else', () => {
    expect(parseVaultRef(`vault://t/${TA}/affiliate/acct-1`)).toMatchObject({ tenantId: TA, kind: 'affiliate', id: 'acct-1' });
    expect(parseVaultRef('vault://p/cron/secret')).toMatchObject({ tenantId: null, kind: 'cron', id: 'secret' });
    for (const bad of ['vault://t/not-a-uuid/a/b', `vault://t/${TA}/a`, `vault://t/${TA}/A/b`, 'vault://p/a/b/c', 'vault://p/a/../b',
      'https://p/a/b', `vault://t/${TA}/a/b?x=1`, ' vault://p/a/b']) {
      expect(isVaultRef(bad), bad).toBe(false);
    }
    expect(formatVaultRef({ tenantId: TA }, 'affiliate', 'x')).toBe(`vault://t/${TA}/affiliate/x`);
    expect(() => formatVaultRef({ tenantId: null }, 'Bad Kind', 'x')).toThrow();
  });
});

describe('SecretValue never prints its value', () => {
  it('is redacted in strings, JSON, inspect and template literals', () => {
    const s = new SecretValue(SAMPLE);
    expect(String(s)).toBe('[redacted]');
    expect(`${s}`).toBe('[redacted]');
    expect(JSON.stringify({ s })).toBe('{"s":"[redacted]"}');
    expect(inspect({ s })).not.toContain(SAMPLE);
    expect(Object.keys(s)).toEqual([]);
    expect(s.reveal()).toBe(SAMPLE);
    expect(redactSecrets(`provider said: bad token ${SAMPLE}!`, [s])).toBe('provider said: bad token [redacted]!');
    expect(() => new SecretValue('')).toThrow();
  });
});

describe('LocalVault (AES-256-GCM)', () => {
  let log: VaultAccessRecord[];
  beforeEach(() => { log = []; });
  const mk = (keys = ring(key()), file?: string) => new LocalVault({ keyring: keys, file, onAccess: (r) => log.push(r) });

  it('round-trips, and the stored file holds ciphertext only (0600)', async () => {
    const file = join(dir, 'a.json');
    const k = ring(key());
    const v = mk(k, file);
    const ref = `vault://t/${TA}/affiliate/one`;
    await v.put(ref, new SecretValue(SAMPLE), asA);
    expect((await v.resolve(ref, asA)).reveal()).toBe(SAMPLE);
    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain(SAMPLE);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    // a new process with the same key can read it; with another key it cannot
    expect((await mk(k, file).resolve(ref, asA)).reveal()).toBe(SAMPLE);
    await expect(mk(ring(key()), file).resolve(ref, asA)).rejects.toMatchObject({ code: 'integrity' });
    expect(log.map((r) => `${r.action}:${r.result}`)).toEqual(['put:succeeded', 'resolve:succeeded', 'resolve:succeeded', 'resolve:failed']);
    expect(JSON.stringify(log)).not.toContain(SAMPLE);
  });

  it('uses a fresh nonce per write', async () => {
    const file = join(dir, 'nonce.json');
    const v = mk(ring(key()), file);
    await v.put(`vault://t/${TA}/x/one`, new SecretValue(SAMPLE), asA);
    await v.put(`vault://t/${TA}/x/two`, new SecretValue(SAMPLE), asA);
    const e = JSON.parse(readFileSync(file, 'utf8')).entries;
    expect(e[`vault://t/${TA}/x/one`].iv).not.toBe(e[`vault://t/${TA}/x/two`].iv);
    expect(e[`vault://t/${TA}/x/one`].ct).not.toBe(e[`vault://t/${TA}/x/two`].ct);
  });

  it('another tenant cannot read or overwrite the secret, and a platform worker cannot read tenant secrets', async () => {
    const v = mk();
    const ref = `vault://t/${TA}/affiliate/one`;
    await v.put(ref, new SecretValue(SAMPLE), asA);
    await expect(v.resolve(ref, { tenantId: TB, purpose: 'test.read' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(v.put(ref, new SecretValue('other'), { tenantId: TB, purpose: 'test.write' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(v.resolve(ref, { tenantId: null, purpose: 'test.read' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(v.resolve('vault://p/cron/x', asA)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(v.resolve(ref, { tenantId: TA, purpose: '' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(log.filter((r) => r.result === 'denied')).toHaveLength(4);
    expect((await v.resolve(ref, asA)).reveal()).toBe(SAMPLE);
  });

  it('a ciphertext moved to another reference (e.g. another tenant) fails its integrity check', async () => {
    const file = join(dir, 'swap.json');
    const k = ring(key());
    const v = mk(k, file);
    const refA = `vault://t/${TA}/affiliate/one`, refB = `vault://t/${TB}/affiliate/one`;
    await v.put(refA, new SecretValue(SAMPLE), asA);
    const store = JSON.parse(readFileSync(file, 'utf8'));
    store.entries[refB] = store.entries[refA];
    const { writeFileSync } = await import('node:fs');
    writeFileSync(file, JSON.stringify(store));
    await expect(mk(k, file).resolve(refB, { tenantId: TB, purpose: 'test.read' })).rejects.toMatchObject({ code: 'integrity' });
  });

  it('revoke destroys the secret and later reads fail as revoked', async () => {
    const v = mk();
    const ref = `vault://t/${TA}/affiliate/one`;
    await v.put(ref, new SecretValue(SAMPLE), asA);
    await v.revoke(ref, asA);
    await expect(v.resolve(ref, asA)).rejects.toMatchObject({ code: 'revoked' });
    await expect(v.resolve(`vault://t/${TA}/affiliate/none`, asA)).rejects.toMatchObject({ code: 'not_found' });
    expect(await v.status()).toMatchObject({ entries: 0, revoked: 1 });
  });

  it('key rotation: new writes use the newest key; rekey lets the old key be retired', async () => {
    const file = join(dir, 'rot.json');
    const k1 = key(), k2 = key();
    const ref = `vault://t/${TA}/affiliate/one`;
    await mk(ring(k1), file).put(ref, new SecretValue(SAMPLE), asA);
    const both = mk(ring(k1, k2), file);
    expect((await both.status()).keyVersion).toBe(2);
    expect((await both.resolve(ref, asA)).reveal()).toBe(SAMPLE); // old entries still readable
    await expect(mk(new Map([[2, k2]]), file).resolve(ref, asA)).rejects.toMatchObject({ code: 'unavailable' }); // v1 not loaded
    expect(await both.rekey()).toBe(1);
    expect((await mk(new Map([[2, k2]]), file).resolve(ref, asA)).reveal()).toBe(SAMPLE);
  });

  it('keyring parsing rejects bad input without echoing it', () => {
    const good = randomBytes(32).toString('base64');
    expect(parseKeyring(`1:${good}, 2:${good}`).size).toBe(2);
    for (const bad of ['', '1:short', `0:${good}`, `1:${good},1:${good}`, good]) {
      let msg = '';
      try { parseKeyring(bad); } catch (e) { msg = (e as Error).message; }
      expect(msg, bad).not.toBe('');
      expect(msg).not.toContain(good);
    }
    expect(() => new LocalVault({ keyring: new Map([[1, randomBytes(16)]]) })).toThrow(/32 bytes/);
  });
});

describe('openVault', () => {
  it('fails closed in production (KMS adapter is blocked) and refuses the local driver there', () => {
    expect(() => openVault({ NODE_ENV: 'production' }, dir)).toThrow(/BLOCKED/);
    expect(() => openVault({ NODE_ENV: 'production', VAULT_DRIVER: 'local' }, dir)).toThrow(/not allowed in production/);
  });
  it('in development creates a key file outside the repository and reuses it', async () => {
    const d = join(dir, 'dev');
    const v1 = openVault({ NODE_ENV: 'development' }, d);
    await v1.put('vault://p/test/one', new SecretValue(SAMPLE), { tenantId: null, purpose: 'test.write' });
    const v2 = openVault({ NODE_ENV: 'development' }, d);
    expect((await v2.resolve('vault://p/test/one', { tenantId: null, purpose: 'test.read' })).reveal()).toBe(SAMPLE);
    if (process.platform !== 'win32') expect(statSync(join(d, 'vault.key')).mode & 0o777).toBe(0o600);
  });
});

describe('affiliate account credentials', () => {
  let db: Db;
  let vault: LocalVault;
  const A = { tenantId: TA, userId: IDS.users.official };
  const B = { tenantId: TB, userId: IDS.users.creatorB };
  beforeEach(async () => { db = await freshDb(); vault = new LocalVault({ keyring: ring(key()) }); });

  it('stores the secret in the Vault and only a tenant-scoped reference in the database', async () => {
    const ref = await withTenant(db, A, (q) => attachAccountCredential(q, vault, A, IDS.accounts.official, new SecretValue(SAMPLE)));
    expect(ref).toBe(`vault://t/${TA}/affiliate/${IDS.accounts.official}`);
    const row = (await db.query<Record<string, unknown>>(`select * from affiliate_accounts where id = $1`, [IDS.accounts.official])).rows[0]!;
    expect(row.credential_ref).toBe(ref);
    expect(JSON.stringify(row)).not.toContain(SAMPLE);
    const dump = (await db.query<{ t: string }>(`select string_agg(row_to_json(a)::text, '') as t from audit_events a`)).rows[0]!.t;
    expect(dump).not.toContain(SAMPLE);
    expect(dump).toContain('affiliate.credential_attach');
    const got = await withTenant(db, A, (q) => resolveAccountCredential(q, vault, A, IDS.accounts.official, 'affiliate.report_fetch'));
    expect(got.reveal()).toBe(SAMPLE);
  });

  it('another tenant cannot attach to or resolve this account', async () => {
    await withTenant(db, A, (q) => attachAccountCredential(q, vault, A, IDS.accounts.official, new SecretValue(SAMPLE)));
    await expect(withTenant(db, B, (q) => attachAccountCredential(q, vault, B, IDS.accounts.official, new SecretValue('x123')))).rejects.toMatchObject({ code: 'not_found' });
    await expect(withTenant(db, B, (q) => resolveAccountCredential(q, vault, B, IDS.accounts.official, 'affiliate.report_fetch'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('the database refuses a reference that names another tenant, or that is not a vault:// reference', async () => {
    await expect(db.query(`update affiliate_accounts set credential_ref = $2 where id = $1`,
      [IDS.accounts.official, `vault://t/${TB}/affiliate/${IDS.accounts.official}`])).rejects.toThrow(/credential_ref_tenant/);
    await expect(db.query(`update affiliate_accounts set credential_ref = 'plaintext-token-value' where id = $1`, [IDS.accounts.official])).rejects.toThrow(/check constraint/);
    await expect(db.query(`update affiliate_accounts set credential_ref = 'vault://anything' where id = $1`, [IDS.accounts.official])).rejects.toThrow(/check constraint/);
  });

  it('revoking the account destroys the secret and clears the reference', async () => {
    await withTenant(db, A, (q) => attachAccountCredential(q, vault, A, IDS.accounts.official, new SecretValue(SAMPLE)));
    await withTenant(db, A, (q) => revokeAccount(q, vault, A, IDS.accounts.official));
    expect((await db.query<{ state: string; credential_ref: string | null }>(`select state, credential_ref from affiliate_accounts where id = $1`, [IDS.accounts.official])).rows[0])
      .toEqual({ state: 'revoked', credential_ref: null });
    await expect(vault.resolve(`vault://t/${TA}/affiliate/${IDS.accounts.official}`, { tenantId: TA, purpose: 'test.read' })).rejects.toMatchObject({ code: 'revoked' });
    await expect(withTenant(db, A, (q) => resolveAccountCredential(q, vault, A, IDS.accounts.official, 'affiliate.report_fetch'))).rejects.toMatchObject({ code: 'rule_violation' });
  });

  it('an account without a credential reports that plainly', async () => {
    await expect(withTenant(db, B, (q) => resolveAccountCredential(q, vault, B, IDS.accounts.creatorB, 'affiliate.report_fetch'))).rejects.toThrow(/尚未設定憑證/);
  });
});

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseVaultRef, VaultError, type VaultRef } from './ref.ts';
import { SecretValue } from './secret.ts';
import type { Vault, VaultAccessor, VaultAccessRecord, VaultStatus } from './vault.ts';

/** Encryption keys by version. Version numbers only grow; the highest one encrypts new writes. */
export type Keyring = ReadonlyMap<number, Buffer>;

interface Entry { v: number; iv: string; ct: string; tag: string; updated_at: string }
interface Store { format: 1; entries: Record<string, Entry>; revoked: Record<string, string> }

export interface LocalVaultOptions {
  keyring: Keyring;
  /** JSON file for the ciphertexts. Omit to keep them in memory (tests). Never inside the repository. */
  file?: string;
  onAccess?: (r: VaultAccessRecord) => void;
  now?: () => Date;
}

const ALG = 'aes-256-gcm';
const PURPOSE = /^[a-z][a-z0-9_.-]{1,79}$/;

/** AAD binds the ciphertext to its reference (which names the tenant) and key version: a row copied to
 *  another tenant's reference, or relabelled with another key version, fails to decrypt. */
const aad = (ref: string, v: number) => Buffer.from(`snowrealm-vault/1|${ref}|k${v}`, 'utf8');

/**
 * Local Vault for development and tests: AES-256-GCM with a fresh 96-bit nonce per write, keys kept apart
 * from the database (env var or a key file in the OS temp dir). Not for production — see `openVault`.
 */
export class LocalVault implements Vault {
  readonly driver = 'local';
  private store: Store;
  private readonly activeVersion: number;

  constructor(private readonly opts: LocalVaultOptions) {
    if (opts.keyring.size === 0) throw new VaultError('unavailable', 'vault keyring is empty');
    for (const [v, k] of opts.keyring) {
      if (!Number.isInteger(v) || v < 1) throw new VaultError('unavailable', 'key versions must be positive integers');
      if (k.length !== 32) throw new VaultError('unavailable', `vault key v${v} must be 32 bytes`);
    }
    this.activeVersion = Math.max(...opts.keyring.keys());
    this.store = opts.file && existsSync(opts.file) ? JSON.parse(readFileSync(opts.file, 'utf8')) as Store : { format: 1, entries: {}, revoked: {} };
    if (this.store.format !== 1) throw new VaultError('unavailable', 'unknown vault file format');
  }

  async put(ref: string, value: SecretValue, accessor: VaultAccessor): Promise<string> {
    const r = this.authorize(ref, accessor, 'put');
    if (!(value instanceof SecretValue)) throw new TypeError('wrap the secret in SecretValue');
    this.store.entries[r.ref] = this.encrypt(r.ref, value.reveal());
    delete this.store.revoked[r.ref];
    this.persist();
    this.log(r.ref, 'put', 'succeeded', accessor);
    return r.ref;
  }

  async resolve(ref: string, accessor: VaultAccessor): Promise<SecretValue> {
    const r = this.authorize(ref, accessor, 'resolve');
    if (this.store.revoked[r.ref]) { this.log(r.ref, 'resolve', 'denied', accessor); throw new VaultError('revoked', 'credential was revoked'); }
    const e = this.store.entries[r.ref];
    if (!e) { this.log(r.ref, 'resolve', 'failed', accessor); throw new VaultError('not_found', 'no secret stored for this reference'); }
    try {
      const out = new SecretValue(this.decrypt(r.ref, e));
      this.log(r.ref, 'resolve', 'succeeded', accessor);
      return out;
    } catch (err) {
      this.log(r.ref, 'resolve', 'failed', accessor);
      if (err instanceof VaultError) throw err;
      throw new VaultError('integrity', 'stored secret failed its integrity check');
    }
  }

  async revoke(ref: string, accessor: VaultAccessor): Promise<void> {
    const r = this.authorize(ref, accessor, 'revoke');
    delete this.store.entries[r.ref];
    this.store.revoked[r.ref] = this.now().toISOString();
    this.persist();
    this.log(r.ref, 'revoke', 'succeeded', accessor);
  }

  async status(): Promise<VaultStatus> {
    return { driver: this.driver, keyVersion: this.activeVersion, entries: Object.keys(this.store.entries).length, revoked: Object.keys(this.store.revoked).length };
  }

  /** Re-encrypts every entry with the active key, so an old key version can be retired. Returns entries rewritten. */
  async rekey(actorId: string | null = null): Promise<number> {
    let n = 0;
    for (const [ref, e] of Object.entries(this.store.entries)) {
      if (e.v === this.activeVersion) continue;
      this.store.entries[ref] = this.encrypt(ref, this.decrypt(ref, e));
      n++;
    }
    if (n) this.persist();
    this.opts.onAccess?.({ ref: 'vault://*', action: 'rekey', result: 'succeeded', purpose: 'vault.rekey', actorId, at: this.now().toISOString() });
    return n;
  }

  // ── internals ──
  private now() { return (this.opts.now ?? (() => new Date()))(); }

  private authorize(ref: string, a: VaultAccessor, action: VaultAccessRecord['action']): VaultRef {
    const r = parseVaultRef(ref);
    if (!PURPOSE.test(a.purpose)) throw new VaultError('forbidden', 'a purpose is required to use the vault');
    if (r.tenantId !== a.tenantId) {
      this.log(r.ref, action, 'denied', a);
      throw new VaultError('forbidden', 'this credential belongs to another owner');
    }
    return r;
  }

  private encrypt(ref: string, plain: string): Entry {
    const v = this.activeVersion;
    const iv = randomBytes(12);
    const c = createCipheriv(ALG, this.opts.keyring.get(v)!, iv);
    c.setAAD(aad(ref, v));
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return { v, iv: iv.toString('base64'), ct: ct.toString('base64'), tag: c.getAuthTag().toString('base64'), updated_at: this.now().toISOString() };
  }

  private decrypt(ref: string, e: Entry): string {
    const key = this.opts.keyring.get(e.v);
    if (!key) throw new VaultError('unavailable', `key version ${e.v} is not loaded`);
    const d = createDecipheriv(ALG, key, Buffer.from(e.iv, 'base64'));
    d.setAAD(aad(ref, e.v));
    d.setAuthTag(Buffer.from(e.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(e.ct, 'base64')), d.final()]).toString('utf8');
  }

  private persist() {
    const f = this.opts.file;
    if (!f) return;
    mkdirSync(dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.store), { mode: 0o600 });
    renameSync(tmp, f); // atomic replace: a crash never leaves a half-written file
    try { chmodSync(f, 0o600); } catch { /* best effort on Windows */ }
  }

  private log(ref: string, action: VaultAccessRecord['action'], result: VaultAccessRecord['result'], a: VaultAccessor) {
    this.opts.onAccess?.({ ref, action, result, purpose: a.purpose, actorId: a.actorId ?? null, at: this.now().toISOString() });
  }
}

/**
 * Parses `VAULT_LOCAL_KEYS`: comma-separated `<version>:<base64 32-byte key>`, e.g. `1:…,2:…`.
 * Values are never echoed in errors.
 */
export function parseKeyring(spec: string): Keyring {
  const ring = new Map<number, Buffer>();
  for (const part of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d{1,6}):([A-Za-z0-9+/]{43}=)$/.exec(part);
    if (!m) throw new VaultError('unavailable', 'VAULT_LOCAL_KEYS must be "<version>:<base64 32-byte key>" entries');
    const v = Number(m[1]);
    if (v < 1 || ring.has(v)) throw new VaultError('unavailable', 'VAULT_LOCAL_KEYS has a bad or duplicate version');
    ring.set(v, Buffer.from(m[2]!, 'base64'));
  }
  if (ring.size === 0) throw new VaultError('unavailable', 'VAULT_LOCAL_KEYS is empty');
  return ring;
}

/** Dev only: a random key kept in a 0600 file next to the vault file (outside the repository). */
export function devKeyring(keyFile: string): Keyring {
  if (!existsSync(keyFile)) {
    mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, `1:${randomBytes(32).toString('base64')}\n`, { mode: 0o600, flag: 'wx' });
  }
  return parseKeyring(readFileSync(keyFile, 'utf8'));
}

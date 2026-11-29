import type { SecretValue } from './secret.ts';

/** Who is asking. The tenant comes from the verified membership (never from the reference itself). */
export interface VaultAccessor {
  /** null = platform worker; may only read platform references. */
  tenantId: string | null;
  /** Why the secret is needed, e.g. `affiliate.report_fetch`. Goes to the access log. */
  purpose: string;
  actorId?: string | null;
}

export interface VaultAccessRecord {
  ref: string;
  action: 'put' | 'resolve' | 'revoke' | 'rekey';
  result: 'succeeded' | 'denied' | 'failed';
  purpose: string | null;
  actorId: string | null;
  at: string;
}

export interface VaultStatus {
  driver: string;
  /** Active key version used for new writes. */
  keyVersion: number;
  entries: number;
  revoked: number;
}

/**
 * The Vault port (SPEC §17/§22). Dev and tests use `LocalVault` (AES-256-GCM, key outside the DB);
 * production plugs in a KMS / managed-vault adapter behind the same interface (BLOCKED: needs the provider).
 */
export interface Vault {
  readonly driver: string;
  /** Stores (or replaces) a secret and returns its reference. */
  put(ref: string, value: SecretValue, accessor: VaultAccessor): Promise<string>;
  resolve(ref: string, accessor: VaultAccessor): Promise<SecretValue>;
  /** Destroys the ciphertext. The reference stays known as revoked, so stale rows fail loudly. */
  revoke(ref: string, accessor: VaultAccessor): Promise<void>;
  status(): Promise<VaultStatus>;
}

import { join } from 'node:path';
import { devKeyring, LocalVault, parseKeyring } from './local.ts';
import { VaultError } from './ref.ts';
import type { Vault, VaultAccessRecord } from './vault.ts';

export * from './local.ts';
export * from './ref.ts';
export * from './secret.ts';
export * from './vault.ts';

export interface OpenVaultEnv {
  NODE_ENV?: string;
  VAULT_DRIVER?: string;
  VAULT_LOCAL_KEYS?: string;
  VAULT_LOCAL_FILE?: string;
}

/**
 * Picks the Vault adapter from the environment.
 * - `VAULT_DRIVER=local` (default outside production): `LocalVault`; keys from `VAULT_LOCAL_KEYS`, or a dev
 *   key file created in `devDir` (OS temp, outside the repo).
 * - production: refuses unless a production adapter is configured. KMS / managed vault is BLOCKED, so
 *   production fails closed instead of silently using a file.
 */
export function openVault(env: OpenVaultEnv, devDir: string, onAccess?: (r: VaultAccessRecord) => void): Vault {
  const driver = env.VAULT_DRIVER ?? (env.NODE_ENV === 'production' ? 'kms' : 'local');
  if (driver === 'local') {
    if (env.NODE_ENV === 'production') throw new VaultError('unavailable', 'the local vault is not allowed in production');
    const keyring = env.VAULT_LOCAL_KEYS ? parseKeyring(env.VAULT_LOCAL_KEYS) : devKeyring(join(devDir, 'vault.key'));
    return new LocalVault({ keyring, file: env.VAULT_LOCAL_FILE ?? join(devDir, 'vault.json'), onAccess });
  }
  throw new VaultError('unavailable', `vault driver "${driver}" is not available yet (KMS / managed vault adapter is BLOCKED)`);
}

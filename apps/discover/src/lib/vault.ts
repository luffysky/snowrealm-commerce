import 'server-only';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordVaultKeyVersion, vaultAuditRecorder } from '@sr/core';
import { openVault, type Vault } from '@sr/vault';
import { getDb } from './db.ts';

const g = globalThis as unknown as { __srVault?: Promise<Vault> };

/**
 * The one place the app opens the Vault. Every access (never the secret) is written to audit_events.
 * Dev: local AES-256-GCM file next to the dev database (outside the repo). Production: fails closed until a
 * KMS / managed-vault adapter exists (BLOCKED).
 */
export function getVault(): Promise<Vault> {
  g.__srVault ??= (async () => {
    const db = await getDb();
    const vault = openVault(process.env, join(tmpdir(), 'snowrealm-commerce-dev', 'vault'), vaultAuditRecorder(db));
    const st = await vault.status();
    await recordVaultKeyVersion(db, st.driver, st.keyVersion); // remember when this key version was first used (rotation reminder)
    return vault;
  })();
  g.__srVault.catch(() => { g.__srVault = undefined; });
  return g.__srVault;
}

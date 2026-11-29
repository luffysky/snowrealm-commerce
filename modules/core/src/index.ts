import type { Db } from '@sr/db';
import { manifestHash, validateManifests } from './manifest.ts';
import { MODULES } from './registry.ts';

export * from './manifest.ts';
export * from './registry.ts';
export * from './outbox.ts';
export * from './retention.ts';
export * from './notifications.ts';

/** Writes the validated manifests into module_registry. Refuses to start on an invalid graph. */
export async function syncModuleRegistry(db: Db): Promise<void> {
  const issues = validateManifests(MODULES);
  if (issues.length) throw new Error('module graph invalid: ' + issues.map((i) => `${i.module}: ${i.problem}`).join('; '));
  for (const m of MODULES) {
    await db.query(
      `insert into module_registry (module_id, version, manifest_hash, status) values ($1,$2,$3,$4)
       on conflict (module_id) do update set version = excluded.version, manifest_hash = excluded.manifest_hash,
         status = excluded.status, updated_at = now()`,
      [m.id, m.version, manifestHash(m), m.status],
    );
  }
}

/**
 * `vault://` references (SPEC §17, §19): the only thing the main database, logs, the browser or an AI prompt
 * may ever hold for a credential.
 *
 *   vault://t/<tenant uuid>/<kind>/<id>   a tenant's credential (affiliate report token, social OAuth …)
 *   vault://p/<kind>/<id>                 a platform credential (no tenant)
 *
 * `kind` and `id` are lowercase slugs; nothing in a reference is secret.
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SLUG = '[a-z0-9][a-z0-9_-]{0,62}';
const TENANT_REF = new RegExp(`^vault://t/(${UUID})/(${SLUG})/(${SLUG})$`);
const PLATFORM_REF = new RegExp(`^vault://p/(${SLUG})/(${SLUG})$`);
const SLUG_ONLY = new RegExp(`^${SLUG}$`);

export interface VaultRef {
  /** null = platform credential */
  tenantId: string | null;
  kind: string;
  id: string;
  ref: string;
}

export class VaultError extends Error {
  constructor(public readonly code: 'bad_ref' | 'not_found' | 'forbidden' | 'revoked' | 'integrity' | 'unavailable', message: string) {
    super(message);
    this.name = 'VaultError';
  }
}

export function parseVaultRef(ref: string): VaultRef {
  const t = TENANT_REF.exec(ref);
  if (t) return { tenantId: t[1]!, kind: t[2]!, id: t[3]!, ref };
  const p = PLATFORM_REF.exec(ref);
  if (p) return { tenantId: null, kind: p[1]!, id: p[2]!, ref };
  throw new VaultError('bad_ref', 'not a valid vault:// reference');
}

export function isVaultRef(ref: unknown): ref is string {
  if (typeof ref !== 'string') return false;
  try { parseVaultRef(ref); return true; } catch { return false; }
}

export function formatVaultRef(owner: { tenantId: string | null }, kind: string, id: string): string {
  if (!SLUG_ONLY.test(kind) || !SLUG_ONLY.test(id)) throw new VaultError('bad_ref', 'kind and id must be lowercase slugs');
  if (owner.tenantId !== null && !new RegExp(`^${UUID}$`).test(owner.tenantId)) throw new VaultError('bad_ref', 'tenant id must be a lowercase uuid');
  return owner.tenantId === null ? `vault://p/${kind}/${id}` : `vault://t/${owner.tenantId}/${kind}/${id}`;
}

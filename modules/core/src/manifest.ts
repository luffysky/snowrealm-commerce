import { createHash } from 'node:crypto';

/** Module manifest (SPEC §15). Every field is required; missing data is explicit, not omitted. */
export interface ModuleManifest {
  id: string;
  version: string; // semver
  status: 'enabled' | 'disabled' | 'planned';
  phase: 'P0' | 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7' | 'P8';
  owner: string; // work line A–I (SPEC §28)
  dependencies: Array<{ id: string; range: string }>; // range: "^0.1" style major/minor pin
  routes: string[];
  permissions: string[];
  entitlements: string[];
  events: { emits: string[]; consumes: string[] };
  migration: string | null;
  marketFlags: string[];
  health: string | null;
  rollback: string;
}

export interface ManifestIssue { module: string; problem: string }

function satisfies(version: string, range: string): boolean {
  const m = /^\^(\d+)\.(\d+)$/.exec(range);
  const v = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m || !v) return false;
  const [rMaj, rMin] = [Number(m[1]), Number(m[2])];
  const [vMaj, vMin] = [Number(v[1]), Number(v[2])];
  // 0.x: minor is breaking
  if (rMaj === 0) return vMaj === 0 && vMin === rMin;
  return vMaj === rMaj && vMin >= rMin;
}

/** Validates the module graph: unknown deps, incompatible versions, cycles, enabled→planned deps. */
export function validateManifests(manifests: ModuleManifest[]): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  const byId = new Map<string, ModuleManifest>();
  for (const m of manifests) {
    if (byId.has(m.id)) issues.push({ module: m.id, problem: 'duplicate module id' });
    byId.set(m.id, m);
    if (!/^\d+\.\d+\.\d+$/.test(m.version)) issues.push({ module: m.id, problem: `invalid version ${m.version}` });
    if (!m.rollback) issues.push({ module: m.id, problem: 'missing rollback' });
  }
  for (const m of manifests) {
    for (const d of m.dependencies) {
      const dep = byId.get(d.id);
      if (!dep) { issues.push({ module: m.id, problem: `unknown dependency ${d.id}` }); continue; }
      if (!satisfies(dep.version, d.range)) issues.push({ module: m.id, problem: `dependency ${d.id}@${dep.version} does not satisfy ${d.range}` });
      if (m.status === 'enabled' && dep.status !== 'enabled') issues.push({ module: m.id, problem: `enabled module depends on ${dep.status} module ${d.id}` });
    }
  }
  // cycle detection (DFS, colours)
  const colour = new Map<string, 0 | 1 | 2>();
  const visit = (id: string, path: string[]) => {
    const c = colour.get(id) ?? 0;
    if (c === 1) { issues.push({ module: id, problem: `dependency cycle: ${[...path, id].join(' → ')}` }); return; }
    if (c === 2) return;
    colour.set(id, 1);
    for (const d of byId.get(id)?.dependencies ?? []) if (byId.has(d.id)) visit(d.id, [...path, id]);
    colour.set(id, 2);
  };
  for (const id of byId.keys()) visit(id, []);
  return issues;
}

export function manifestHash(m: ModuleManifest): string {
  return createHash('sha256').update(JSON.stringify(m)).digest('hex');
}

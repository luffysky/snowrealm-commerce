import { describe, expect, it } from 'vitest';
import { validateManifests, type ModuleManifest } from '../src/manifest.ts';
import { MODULES } from '../src/registry.ts';

const mk = (id: string, deps: string[], status: ModuleManifest['status'] = 'enabled'): ModuleManifest => ({
  id, version: '0.1.0', status, phase: 'P0', owner: 'A', dependencies: deps.map((d) => ({ id: d, range: '^0.1' })),
  routes: [], permissions: [], entitlements: [], events: { emits: [], consumes: [] }, migration: null,
  marketFlags: [], health: null, rollback: 'x',
});

describe('module manifests', () => {
  it('the shipped registry has all 16 SPEC modules and is valid', () => {
    expect(validateManifests(MODULES)).toEqual([]);
    for (const id of ['identity', 'tenancy', 'catalog', 'content', 'sites', 'tools', 'affiliate', 'social', 'analytics',
      'intelligence', 'academy', 'billing', 'markets', 'guardian', 'aegis', 'market_radar']) {
      expect(MODULES.some((m) => m.id === id), id).toBe(true);
    }
  });
  it('rejects cycles', () => {
    const issues = validateManifests([mk('a', ['b']), mk('b', ['a'])]);
    expect(issues.some((i) => i.problem.includes('cycle'))).toBe(true);
  });
  it('rejects incompatible versions and unknown deps', () => {
    const b = { ...mk('b', []), version: '0.2.0' };
    expect(validateManifests([mk('a', ['b']), b]).some((i) => i.problem.includes('does not satisfy'))).toBe(true);
    expect(validateManifests([mk('a', ['zzz'])]).some((i) => i.problem.includes('unknown dependency'))).toBe(true);
  });
  it('an enabled module cannot depend on a planned one', () => {
    expect(validateManifests([mk('a', ['b']), mk('b', [], 'planned')]).length).toBeGreaterThan(0);
  });
});

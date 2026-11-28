/** OpenAPI is the single interface source (SPEC §19): every route handler must be in the contract and vice versa. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const appDir = join(root, 'apps', 'discover', 'src', 'app');

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return routeFiles(p);
    return f === 'route.ts' ? [p] : [];
  });
}

describe('OpenAPI ↔ route handlers', () => {
  const spec = readFileSync(join(root, 'packages', 'contracts', 'openapi.yaml'), 'utf8');
  const documented = new Set([...spec.matchAll(/^ {2}(\/[^:]+):\s*$/gm)].map((m) => m[1]!));
  const implemented = routeFiles(appDir)
    .map((f) => '/' + relative(appDir, f).split(sep).slice(0, -1).join('/'))
    .filter((p) => !p.startsWith('/dev/'))
    .map((p) => p.replace(/\[(\w+)\]/g, '{$1}'));

  it('every implemented route is documented', () => {
    expect(implemented.filter((p) => !documented.has(p))).toEqual([]);
  });
  it('every documented route is implemented', () => {
    expect([...documented].filter((p) => !implemented.includes(p))).toEqual([]);
  });
});

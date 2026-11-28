import { validateManifests } from '../src/manifest.ts';
import { MODULES } from '../src/registry.ts';

const issues = validateManifests(MODULES);
for (const m of MODULES) console.log(`${m.status.padEnd(8)} ${m.phase} ${m.id}@${m.version}`);
if (issues.length) {
  for (const i of issues) console.error(`✗ ${i.module}: ${i.problem}`);
  process.exit(1);
}
console.log(`✓ ${MODULES.length} manifests valid`);

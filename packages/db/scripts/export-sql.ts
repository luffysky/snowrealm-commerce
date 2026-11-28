// Writes migrations to packages/db/migrations/*.sql (for Neon / CI tooling).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIGRATIONS } from '../src/migrations.ts';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
mkdirSync(out, { recursive: true });
for (const m of MIGRATIONS) {
  writeFileSync(join(out, `${m.id}.sql`), `-- generated from packages/db/src/migrations.ts — do not edit\n${m.sql.trim()}\n`);
  console.log(`wrote migrations/${m.id}.sql`);
}

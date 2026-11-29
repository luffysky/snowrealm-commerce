import type { Db } from './client.ts';
import { IDS } from './seed.ts';

/** Two MOCK channel accounts for 創作者 B (no real platform): one normal, one that rate-limits the first attempt. Idempotent. */
export async function seedStudio(db: Db): Promise<void> {
  const id = (n: number) => `b0000024-0000-4000-8000-${String(n).padStart(12, '0')}`;
  await db.query(
    `insert into social_accounts (id, tenant_id, provider, display_name, settings) values
       ($1, $3, 'mock', '模擬渠道 A（合成）', '{"mock_mode":"ok"}'),
       ($2, $3, 'mock', '模擬渠道 B・會限流（合成）', '{"mock_mode":"rate_limit_once"}')
     on conflict (id) do nothing`, [id(1), id(2), IDS.tenants.creatorB]);
}

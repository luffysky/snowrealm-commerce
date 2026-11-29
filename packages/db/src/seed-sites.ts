import type { Db } from './client.ts';
import { IDS } from './seed.ts';

/**
 * Synthetic creator site for 創作者 B (published) plus one featured pick without a link, so the page shows
 * both a buy button (creator's own link) and the honest "no link" state. Idempotent.
 */
export const SITE_IDS = { creatorB: 'b0000015-0000-4000-8000-000000000001' } as const;

export async function seedSites(db: Db): Promise<void> {
  await db.transaction(async (q) => {
    const snapshot = {
      title: '創作者 B 的選物室（合成）', tagline: '剪片、上課、通勤都用得到的實用 3C（合成示範）',
      about: '這是合成示範站，內容與人物皆為虛構。\n我只推薦自己會用的東西；連結是我自己的聯盟連結，你買東西的價格不變。',
      theme: 'forest', seo_description: '創作者 B（合成）的 3C 選物：剪片筆電、學生預算款與通勤耳機。', version: 1,
    };
    await q.query(
      `insert into sites (id, tenant_id, slug, status, title, tagline, about, theme, seo_description, published, published_version, published_at, review_state, verified_at)
       values ($1,$2,'creator-b','published',$3,$4,$5,$6,$7,$8,1,'2026-11-28T02:00:00Z','approved','2026-11-28T01:00:00Z') on conflict (id) do nothing`,
      [SITE_IDS.creatorB, IDS.tenants.creatorB, snapshot.title, snapshot.tagline, snapshot.about, snapshot.theme, snapshot.seo_description, JSON.stringify(snapshot)]);
    await q.query(`insert into site_versions (site_id, tenant_id, version, snapshot, published_by, published_at) values ($1,$2,1,$3,$4,'2026-11-28T02:00:00Z') on conflict do nothing`,
      [SITE_IDS.creatorB, IDS.tenants.creatorB, JSON.stringify(snapshot), IDS.users.creatorB]);
    const has = await q.query(`select 1 from tenant_recommendations where tenant_id = $1 and variant_id = $2`, [IDS.tenants.creatorB, IDS.variant(107)]);
    if (!has.rows.length) {
      await q.query(`insert into tenant_recommendations (tenant_id, variant_id, link_id, editorial_note, status) values ($1,$2,null,$3,'featured')`,
        [IDS.tenants.creatorB, IDS.variant(107), '通勤降噪耳機，我每天在捷運上用（合成）']);
    }
  });
}

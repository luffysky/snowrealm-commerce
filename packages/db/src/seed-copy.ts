import type { Db } from './client.ts';
import { IDS } from './seed.ts';

/**
 * Copy Studio demo data (synthetic, idempotent): plans for the two workspaces (no payments), and 創作者 B's brand voice
 * and a few knowledge items. Knowledge "facts" carry a source label, as the AI may only cite numbers from them.
 */
export async function seedCopy(db: Db): Promise<void> {
  await db.query(`insert into tenant_plans (tenant_id, plan) values ($1,'business'), ($2,'plus') on conflict (tenant_id) do nothing`,
    [IDS.tenants.official, IDS.tenants.creatorB]);
  await db.query(
    `insert into copy_brand_profiles (tenant_id, voice, audience, positioning, preferred_terms, banned_terms, updated_by)
     values ($1, '口語、像朋友分享，先講結論再講原因；不誇大、不用驚嘆號連發', '預算有限的學生與剛出社會的上班族',
             '用規格和總成本幫人少花冤枉錢（合成示範）', $2, $3, $4) on conflict (tenant_id) do nothing`,
    [IDS.tenants.creatorB, ['總成本', '實際用起來', '取捨'], ['最便宜', '保證', '神器', '必買'], IDS.users.creatorB]);
  const id = (n: number) => `c0000026-0000-4000-8000-${String(n).padStart(12, '0')}`;
  await db.query(
    `insert into copy_knowledge (id, tenant_id, kind, title, body, source_label, created_by) values
       ($1, $4, 'example', '過去寫得好的開場（合成）', '先說結論：這台適合每天帶出門、但不打大型遊戲的人。下面三個取捨你看完再決定。', null, $5),
       ($2, $4, 'fact', '剪片筆電重量（合成）', 'Northwind Air 14 重 1.29 公斤，電池 72Wh。', '合成規格表 2026-11', $5),
       ($3, $4, 'product_note', '寫商品文的提醒', '價格會變動，文中只寫「撰文當下」的價格並附日期；沒有實際用過就不要寫「實測」。', null, $5)
     on conflict (id) do nothing`, [id(1), id(2), id(3), IDS.tenants.creatorB, IDS.users.creatorB]);
}

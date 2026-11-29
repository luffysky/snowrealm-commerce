import type { Db } from './client.ts';
import { IDS, seedContentHash } from './seed.ts';

/**
 * Synthetic Academy course for creators (official tenant). Lessons are articles on the `academy` channel; three are
 * published through the normal approval data (approved_hash = content hash), one is a draft that readers must not see.
 * Idempotent: fixed IDs + `on conflict do nothing`.
 */
const id = (n: number) => `f0000019-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ACADEMY_IDS = { course: id(1), lesson: (n: number) => id(100 + n) } as const;

type B = { type: 'p' | 'h2' | 'tip'; text: string } | { type: 'list'; items: string[] } | { type: 'callout'; variant: 'info' | 'warn' | 'success'; text: string }
  | { type: 'quiz'; question: string; options: string[]; answer: number; explain?: string };
const REFS = [{ label: 'SnowRealm Commerce 創作者規範（合成示範）' }];
const LESSONS: Array<{ n: number; slug: string; title: string; excerpt: string; status: 'published' | 'draft'; blocks: B[] }> = [
  { n: 1, slug: 'creator-affiliate-basics', status: 'published', title: '第 1 課：用你自己的聯盟帳號',
    excerpt: '在 SnowRealm 推薦商品，用的是你自己向商城申請的聯盟連結，佣金直接給你，本站不抽成。',
    blocks: [
      { type: 'p', text: '這是合成示範教材。SnowRealm 不代收佣金，也不會把你的連結換成我們的。你先到各商城的聯盟計畫申請帳號，再把連結貼進推薦。' },
      { type: 'h2', text: '你需要準備的' },
      { type: 'list', items: ['商城聯盟計畫的帳號（自己申請）', '每個商品的推薦連結', '報表：之後可以匯入，用來看成效'] },
      { type: 'callout', variant: 'info', text: '憑證（例如報表 API 金鑰）只會存在加密的 Vault，資料庫裡只有參照。' },
      { type: 'quiz', question: '在 SnowRealm 推薦商品時，購買連結用的是誰的聯盟帳號？', options: ['SnowRealm 的', '你自己申請的', '商城隨機分配'], answer: 1,
        explain: '用你自己的聯盟帳號，本站不換連結也不抽佣。' },
    ] },
  { n: 2, slug: 'disclosure-rules', status: 'published', title: '第 2 課：合作揭露怎麼寫',
    excerpt: '讀者有權知道你可能從連結獲得佣金。品牌站會自動顯示揭露，文章裡也要寫清楚。',
    blocks: [
      { type: 'p', text: '只要連結可能帶來佣金，就要清楚揭露。品牌站頁面上方已經固定顯示揭露文字；在文章裡，請在第一次出現連結前就說明。' },
      { type: 'list', items: ['寫在讀者看得到的地方，不要藏在頁尾', '說明「你付的價格不變」', '收到公關品也要說'] },
      { type: 'tip', text: '不確定要不要揭露時，就揭露。' },
      { type: 'quiz', question: '合作揭露應該放在哪裡？', options: ['頁尾小字', '讀者第一次看到連結之前', '不需要揭露'], answer: 1 },
      { type: 'quiz', question: '收到廠商公關品寫推薦，需要揭露嗎？', options: ['需要', '不需要'], answer: 0 },
    ] },
  { n: 3, slug: 'brand-site-first-publish', status: 'published', title: '第 3 課：品牌站第一次公開',
    excerpt: '建立品牌站、排好首頁區塊、送審，通過後就能公開；之後的更新可以直接發布。',
    blocks: [
      { type: 'p', text: '在創作者後台的「品牌站」填好站名與介紹，用區塊排好首頁（精選、文章、關於、單一商品），先按「預覽草稿」看看。' },
      { type: 'h2', text: '送審' },
      { type: 'p', text: '第一次公開前要送審。平台核准的是你送審當下的內容；送審後如果改了內容，需要重新送審。' },
      { type: 'callout', variant: 'warn', text: '品牌站只接受純文字；網址與 HTML 會被移除。商品請用你自己的聯盟連結加入推薦。' },
    ] },
  { n: 4, slug: 'reading-your-reports', status: 'draft', title: '第 4 課：看懂成效報表（草稿）',
    excerpt: '點擊、轉換與佣金分開看，未知不當 0。',
    blocks: [{ type: 'p', text: '草稿：尚未發布，讀者不應看到這一課。' }] },
];

export async function seedAcademy(db: Db): Promise<void> {
  await db.transaction(async (q) => {
    await q.query(
      `insert into academy_courses (id, tenant_id, slug, title, summary, sort, status) values ($1,$2,'creator-starter','創作者入門（合成）',$3,1,'published') on conflict (id) do nothing`,
      [ACADEMY_IDS.course, IDS.tenants.official, '從申請聯盟帳號、合作揭露到品牌站第一次公開，四堂課帶你上手。']);
    for (const l of LESSONS) {
      const published = l.status === 'published';
      const hash = seedContentHash({ title: l.title, excerpt: l.excerpt, blocks: l.blocks, source_refs: REFS });
      const at = `2026-11-2${l.n}T02:00:00Z`;
      await q.query(
        `insert into articles (id, tenant_id, slug, status, current_version, published_version, approved_version, approved_hash, approved_by, published_at,
                               author_user_id, hero_art, hero_accent, channel)
         values ($1,$2,$3,$4,1,$5,$5,$6,$7,$8,$9,'box','#2F5D4A','academy') on conflict (id) do nothing`,
        [ACADEMY_IDS.lesson(l.n), IDS.tenants.official, l.slug, l.status, published ? 1 : null, published ? hash : null,
          published ? IDS.users.official : null, published ? at : null, IDS.users.official]);
      await q.query(
        `insert into article_versions (tenant_id, article_id, version, title, excerpt, blocks, source_refs, content_hash, created_by)
         values ($1,$2,1,$3,$4,$5,$6,$7,$8) on conflict do nothing`,
        [IDS.tenants.official, ACADEMY_IDS.lesson(l.n), l.title, l.excerpt, JSON.stringify(l.blocks), JSON.stringify(REFS), hash, IDS.users.official]);
      await q.query(`insert into academy_lessons (course_id, tenant_id, article_id, sort) values ($1,$2,$3,$4) on conflict do nothing`,
        [ACADEMY_IDS.course, IDS.tenants.official, ACADEMY_IDS.lesson(l.n), l.n]);
    }
  });
}

import type { Db } from './client.ts';
import { IDS } from './seed.ts';

/**
 * Addendum V1.2.1 §3.1 PR-SEED-001..006: editorial research candidates for the official workspace's task pool.
 * Not SKUs, not offers, not authorised products: prices, commissions, platform item IDs and links start unknown.
 * Search entries are plain public search URLs without any tracking ID; mainland terms need an authorised adapter or a
 * person searching in the platform's own back office. Idempotent on (tenant, seed_code).
 */
const S = (kw: string) => encodeURIComponent(kw);
const SEEDS: Array<[string, string, string[], Record<string, string>, string[], string[]]> = [
  ['PR-SEED-001', '螢幕掛燈', ['BenQ', 'Baseus', '小米'], { 'zh-TW': '螢幕掛燈', en: 'monitor light bar', 'zh-CN': '屏幕挂灯' }, ['亮度', '色溫', '供電', '螢幕厚度相容性'], ['桌面改造', '照明選購指南']],
  ['PR-SEED-002', '筆電支架', ['UGREEN', 'Baseus'], { 'zh-TW': '筆電支架', en: 'laptop stand', 'zh-CN': '笔记本电脑支架' }, ['承重', '尺寸', '角度', '材質'], ['學生與辦公設備比較']],
  ['PR-SEED-003', 'GaN 氮化鎵充電器', ['Anker', 'UGREEN', 'Baseus'], { 'zh-TW': '氮化鎵充電器', en: 'GaN charger', 'zh-CN': '氮化镓充电器' }, ['功率', 'PD/PPS', '插頭', '安規', '端口分配'], ['充電規格', '旅行用品']],
  ['PR-SEED-004', '機械鍵盤', ['Keychron', 'Logitech', 'Akko'], { 'zh-TW': '機械鍵盤', en: 'mechanical keyboard', 'zh-CN': '机械键盘' }, ['軸體', '布局', '連線', '配列', '語系'], ['鍵盤選購', '遊戲設備']],
  ['PR-SEED-005', '寵物智慧飲水機', ['PETKIT', '小米'], { 'zh-TW': '寵物飲水機', en: 'pet water fountain', 'zh-CN': '宠物智能饮水机' }, ['容量', '濾芯', '清潔', '供電', '耗材成本'], ['寵物生活', '維護成本']],
  ['PR-SEED-006', '桌面收納與理線用品', ['多品牌（待選）'], { 'zh-TW': '桌面理線收納', en: 'desk cable management', 'zh-CN': '桌面理线收纳' }, ['尺寸', '材質', '固定方式', '容納量'], ['平價桌搭', '短影音']],
];

export async function seedProductRadar(db: Db): Promise<void> {
  for (const [code, category, brands, kw, dims, angles] of SEEDS) {
    const entries = [
      { label: '蝦皮搜尋（台灣，無追蹤 ID）', url: `https://shopee.tw/search?keyword=${S(kw['zh-TW']!)}` },
      { label: 'Amazon 搜尋（國際，無追蹤 ID）', url: `https://www.amazon.com/s?k=${S(kw.en!)}` },
      { label: `大陸搜尋詞：${kw['zh-CN']}`, url: null, note: '需透過已授權的聯盟 adapter，或由本人在平台官方後台查詢' },
    ];
    await db.query(
      `insert into product_research_seeds (tenant_id, seed_code, category, brand_candidates, keywords_by_locale, spec_dimensions, content_angles, search_entries, status, source_type)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'RESEARCH_PENDING','EDITORIAL_CANDIDATE') on conflict (tenant_id, seed_code) do nothing`,
      [IDS.tenants.official, code, category, brands, JSON.stringify(kw), dims, angles, JSON.stringify(entries)]);
  }
}

import { seedEvidence } from './seed-evidence.ts';
import { seedSites } from './seed-sites.ts';
import { seedAcademy } from './seed-academy.ts';
import { seedStudio } from './seed-studio.ts';
import { seedCopy } from './seed-copy.ts';
import { seedProductRadar } from './seed-product-radar.ts';
import { seedMarketRadar } from './seed-radar.ts';
import { createHash } from 'node:crypto';
import type { Db, Queryable } from './client.ts';

/**
 * Synthetic seed (SPEC §30: 先用合成資料). Every brand, product, price, merchant and report
 * here is fictional and labelled （合成）. No real people, no real affiliate IDs, no ratings or reviews.
 */
const id = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const IDS = {
  users: { official: id('a0000001', 1), creatorB: id('a0000001', 2), buyer: id('a0000001', 3) },
  tenants: { official: id('a0000002', 1), creatorB: id('a0000002', 2) },
  program: id('e0000003', 1),
  accounts: { official: id('e0000002', 1), creatorB: id('e0000002', 2) },
  variant: (n: number) => id('c0000002', n),
  offer: (n: number) => id('d0000001', n),
  link: (n: number) => id('e0000001', n),
  product: (n: number) => id('c0000001', n),
  article: (n: number) => id('f0000001', n),
  promo: (n: number) => id('f0000002', n),
  series: (n: number) => id('f0000003', n),
} as const;

export const DEV_SUBJECTS = {
  official: 'dev|official-owner',
  creatorB: 'dev|creator-b',
  buyer: 'dev|buyer',
} as const;

async function insert(q: Queryable, table: string, rows: Array<Record<string, unknown>>) {
  for (const row of rows) {
    const cols = Object.keys(row);
    const params = cols.map((_, i) => `$${i + 1}`);
    await q.query(`insert into ${table} (${cols.join(',')}) values (${params.join(',')})`, cols.map((c) => {
      const v = row[c];
      return v !== null && typeof v === 'object' && !(Array.isArray(v) && v.every((x) => typeof x === 'string')) ? JSON.stringify(v) : v;
    }));
  }
}

const SRC_SPECS = id('b0000003', 1);
const SRC_OFFERS = id('b0000003', 2);
const VALID_UNTIL = '2027-01-31T15:59:59Z';
const OBSERVED = '2026-11-28T08:00:00Z';

// ── categories ───────────────────────────────────────────────────────────
type CatKey = 'laptop' | 'gpu' | 'home' | 'audio' | 'camera' | 'gaming' | 'kitchen' | 'outdoor' | 'fitness' | 'beauty' | 'fashion' | 'pets'
  | 'cpu' | 'motherboard' | 'memory' | 'storage' | 'psu' | 'case' | 'cooler';
const CATS: Array<[CatKey, number, string, string, string]> = [
  // [key, n, slug, name, icon]
  ['laptop', 1, 'laptops', '筆記型電腦', 'laptop'],
  ['gpu', 2, 'gpus', '顯示卡', 'cpu'],
  ['home', 3, 'home', '居家生活', 'sofa'],
  ['audio', 4, 'audio', '音訊・耳機', 'headphones'],
  ['camera', 5, 'cameras', '相機・影像', 'camera'],
  ['gaming', 6, 'gaming', '遊戲・電競', 'gamepad'],
  ['kitchen', 7, 'kitchen', '廚房・家電', 'cooking'],
  ['outdoor', 8, 'outdoor', '戶外・旅遊', 'tent'],
  ['fitness', 9, 'fitness', '運動・健身', 'dumbbell'],
  ['beauty', 10, 'beauty', '美妝・保養', 'sparkles'],
  ['fashion', 11, 'fashion', '服飾・配件', 'shirt'],
  ['pets', 12, 'pets', '寵物用品', 'paw'],
  // PC parts (T03 PC Builder)
  ['cpu', 13, 'cpus', '處理器', 'cpu'],
  ['motherboard', 14, 'motherboards', '主機板', 'circuit'],
  ['memory', 15, 'memory', '記憶體', 'memory'],
  ['storage', 16, 'storage', '固態硬碟', 'harddrive'],
  ['psu', 17, 'psus', '電源供應器', 'zap'],
  ['case', 18, 'cases', '機殼', 'box'],
  ['cooler', 19, 'coolers', '散熱器', 'fan'],
];
const CAT = Object.fromEntries(CATS.map(([k, n]) => [k, id('b0000002', n)])) as Record<CatKey, string>;

// ── brands (all fictional) ───────────────────────────────────────────────
type BrandKey = 'northwind' | 'aurora' | 'kestrel' | 'solace' | 'lumen' | 'fjord' | 'ember' | 'pawly' | 'verdant' | 'atlas';
const BRANDS: Array<[BrandKey, number, string]> = [
  ['northwind', 1, 'Northwind'], ['aurora', 2, 'Aurora Labs'], ['kestrel', 3, 'Kestrel'], ['solace', 4, 'Solace Audio'],
  ['lumen', 5, 'Lumen Optics'], ['fjord', 6, 'Fjord Outdoor'], ['ember', 7, 'Ember Home'], ['pawly', 8, 'Pawly'],
  ['verdant', 9, 'Verdant'], ['atlas', 10, 'Atlas Gear'],
];
const BRAND = Object.fromEntries(BRANDS.map(([k, n]) => [k, id('b0000001', n)])) as Record<BrandKey, string>;

// ── spec dictionary ──────────────────────────────────────────────────────
const SPEC_DEFS: Array<[number, CatKey, string, string, string, 'number' | 'text']> = [
  [1, 'laptop', 'cpu', '處理器', '', 'text'],
  [2, 'laptop', 'ram_gb', '記憶體', 'GB', 'number'],
  [3, 'laptop', 'storage_gb', '儲存空間', 'GB', 'number'],
  [4, 'laptop', 'display_in', '螢幕尺寸', 'in', 'number'],
  [5, 'laptop', 'weight_kg', '重量', 'kg', 'number'],
  [6, 'laptop', 'battery_wh', '電池容量', 'Wh', 'number'],
  [7, 'gpu', 'vram_gb', '顯示記憶體', 'GB', 'number'],
  [8, 'gpu', 'tdp_w', '功耗 TDP', 'W', 'number'],
  [9, 'gpu', 'length_mm', '卡長', 'mm', 'number'],
  [10, 'gpu', 'pcie', 'PCIe 介面', '', 'text'],
  [11, 'home', 'capacity_l', '容量', 'L', 'number'],
  [12, 'home', 'power_w', '功率', 'W', 'number'],
  [13, 'laptop', 'gpu', '顯示晶片', '', 'text'],
  [14, 'laptop', 'refresh_hz', '螢幕更新率', 'Hz', 'number'],
  [15, 'audio', 'type', '類型', '', 'text'],
  [16, 'audio', 'anc', '主動降噪', '', 'text'],
  [17, 'audio', 'battery_h', '續航', 'h', 'number'],
  [18, 'audio', 'weight_g', '重量', 'g', 'number'],
  [19, 'camera', 'sensor', '感光元件', '', 'text'],
  [20, 'camera', 'megapixels', '有效像素', 'MP', 'number'],
  [21, 'camera', 'video', '錄影規格', '', 'text'],
  [22, 'camera', 'weight_g', '機身重量', 'g', 'number'],
  [23, 'gaming', 'connection', '連線方式', '', 'text'],
  [24, 'gaming', 'battery_h', '續航', 'h', 'number'],
  [25, 'gaming', 'layout', '配置', '', 'text'],
  [26, 'kitchen', 'capacity_ml', '容量', 'ml', 'number'],
  [27, 'kitchen', 'pressure_bar', '萃取壓力', 'bar', 'number'],
  [28, 'outdoor', 'capacity', '容量', '', 'text'],
  [29, 'outdoor', 'weight_kg', '重量', 'kg', 'number'],
  [30, 'outdoor', 'waterproof_mm', '防水係數', 'mm', 'number'],
  [31, 'fitness', 'weight_range_kg', '重量範圍', 'kg', 'text'],
  [32, 'beauty', 'volume_ml', '容量', 'ml', 'number'],
  [33, 'beauty', 'key_ingredient', '主要成分', '', 'text'],
  [34, 'fashion', 'waterproof_mm', '防水係數', 'mm', 'number'],
  [35, 'fashion', 'weight_g', '重量', 'g', 'number'],
  [36, 'pets', 'capacity_l', '儲糧容量', 'L', 'number'],
  [37, 'pets', 'connectivity', '連線', '', 'text'],
  [38, 'home', 'connection', '連線方式', '', 'text'],
  // PC parts — keys are what the PC Builder rule engine reads
  [39, 'cpu', 'socket', '腳位', '', 'text'],
  [40, 'cpu', 'cores', '核心數', '', 'number'],
  [41, 'cpu', 'tdp_w', '功耗 TDP', 'W', 'number'],
  [42, 'cpu', 'memory_type', '支援記憶體', '', 'text'],
  [43, 'motherboard', 'socket', '腳位', '', 'text'],
  [44, 'motherboard', 'form_factor', '尺寸規格', '', 'text'],
  [45, 'motherboard', 'memory_type', '記憶體類型', '', 'text'],
  [46, 'motherboard', 'memory_slots', '記憶體插槽', '條', 'number'],
  [47, 'motherboard', 'max_memory_gb', '最大記憶體', 'GB', 'number'],
  [48, 'motherboard', 'm2_slots', 'M.2 插槽', '個', 'number'],
  [49, 'memory', 'memory_type', '類型', '', 'text'],
  [50, 'memory', 'capacity_gb', '總容量', 'GB', 'number'],
  [51, 'memory', 'modules', '條數', '條', 'number'],
  [52, 'storage', 'interface', '介面', '', 'text'],
  [53, 'storage', 'capacity_gb', '容量', 'GB', 'number'],
  [54, 'psu', 'wattage_w', '額定功率', 'W', 'number'],
  [55, 'psu', 'efficiency', '效率認證', '', 'text'],
  [56, 'case', 'form_factors', '支援主機板', '', 'text'],
  [57, 'case', 'max_gpu_length_mm', '顯示卡限長', 'mm', 'number'],
  [58, 'case', 'max_cooler_height_mm', '散熱器限高', 'mm', 'number'],
  [59, 'cooler', 'sockets', '支援腳位', '', 'text'],
  [60, 'cooler', 'height_mm', '高度', 'mm', 'number'],
  [61, 'cooler', 'tdp_rating_w', '散熱能力', 'W', 'number'],
];
const spec = (n: number) => id('c0000003', n);
const specId = (cat: CatKey, key: string) => {
  const d = SPEC_DEFS.find((s) => s[1] === cat && s[2] === key);
  if (!d) throw new Error(`seed: no spec ${cat}.${key}`);
  return spec(d[0]);
};

// ── merchants (fictional) and their source-declared cost rules ───────────
type MerchantKey = 'a' | 'b' | 'c' | 'd' | 'e';
const MERCHANTS: Record<MerchantKey, { provider: string; name: string; host: string; delivery: string; promo: string | null;
  shipping: { amount: string | null; label: string; reason?: string } }> = {
  a: { provider: 'mock-mall-a', name: '合成商城 A', host: 'mall-a.example', delivery: '24 小時內到貨', promo: '刷卡最高 12 期 0 利率（合成）',
       shipping: { amount: '0', label: '運費（來源標示免運）' } },
  b: { provider: 'mock-mall-b', name: '合成商城 B', host: 'mall-b.example', delivery: '1–2 個工作天', promo: null,
       shipping: { amount: null, label: '運費', reason: '來源未提供運費' } },
  c: { provider: 'mock-mall-c', name: '合成商城 C', host: 'mall-c.example', delivery: '1–3 個工作天', promo: '刷卡回饋 8%（合成）',
       shipping: { amount: '0', label: '運費（來源標示免運）' } },
  d: { provider: 'mock-mall-d', name: '合成商城 D', host: 'mall-d.example', delivery: '5–8 個工作天（跨境）', promo: '價格含稅（預估）',
       shipping: { amount: '32000', label: '跨境運費（來源標示）' } },
  e: { provider: 'mock-mall-e', name: '合成商城 E', host: 'mall-e.example', delivery: '2–4 個工作天', promo: '平台折價券（合成）',
       shipping: { amount: '0', label: '運費（來源標示免運）' } },
};

interface ProductSeed {
  n: number; brand: BrandKey; cat: CatKey; model: string; name: string; summary: string;
  art: string; accent: string; tags: string[]; released: string;
  highlights: Array<{ icon: string; label: string; value: string }>;
  pros: string[]; cons: string[];
  variants: Array<{ n: number; sku: string; label: string; specs: Record<string, unknown> }>;
  /** [offerNo, variantNo, merchant, priceTWD, validUntil?] */
  offers: Array<[number, number, MerchantKey, number, string?]>;
}

const P: ProductSeed[] = [
  // ── original slice products (IDs are referenced by tests and sample reports) ──
  { n: 1, brand: 'northwind', cat: 'laptop', model: 'AIR14', name: 'Northwind Air 14', summary: '14 吋輕薄筆電，適合通勤與文書。',
    art: 'laptop', accent: '#4C7A9B', tags: ['lightweight'], released: '2026-03-10',
    highlights: [{ icon: 'cpu', label: '處理器', value: 'SR-Mobile 7' }, { icon: 'weight', label: '重量', value: '1.29 kg' }, { icon: 'battery', label: '電池', value: '60 Wh' }],
    pros: ['重量輕', '續航規格完整'], cons: ['僅 2 個 USB-C'],
    variants: [
      { n: 1, sku: 'NW-AIR14-16-512', label: '16GB / 512GB', specs: { cpu: 'SR-Mobile 7', ram_gb: 16, storage_gb: 512, display_in: 14, weight_kg: 1.29, battery_wh: 60 } },
      { n: 2, sku: 'NW-AIR14-32-1T', label: '32GB / 1TB', specs: { cpu: 'SR-Mobile 7', ram_gb: 32, storage_gb: 1024, display_in: 14, weight_kg: 1.31, battery_wh: 60 } },
    ],
    offers: [[1, 1, 'a', 32900], [2, 1, 'b', 33500], [3, 2, 'a', 39900]] },
  { n: 2, brand: 'aurora', cat: 'laptop', model: 'BOOK16PRO', name: 'Aurora Book Pro 16', summary: '16 吋大螢幕創作者筆電，色彩與續航兼顧。',
    art: 'laptop', accent: '#8E6BBF', tags: ['creator', 'editor_pick'], released: '2026-05-20',
    highlights: [{ icon: 'cpu', label: '處理器', value: 'SR-Mobile 9' }, { icon: 'monitor', label: '螢幕', value: '16 吋' }, { icon: 'battery', label: '電池', value: '90 Wh' }],
    pros: ['大螢幕', '電池容量大'], cons: ['較重'],
    variants: [{ n: 3, sku: 'AU-BOOK16-PRO', label: '32GB / 1TB', specs: { cpu: 'SR-Mobile 9', ram_gb: 32, storage_gb: 1024, display_in: 16, weight_kg: 1.95, battery_wh: 90 } }],
    offers: [[4, 3, 'a', 52900], [5, 3, 'b', 51990]] },
  { n: 3, brand: 'kestrel', cat: 'laptop', model: 'GO13', name: 'Kestrel Go 13', summary: '入門 13 吋筆電；部分規格來源未提供。',
    art: 'laptop', accent: '#5E8C6A', tags: ['student', 'value'], released: '2025-09-01',
    highlights: [{ icon: 'cpu', label: '處理器', value: 'SR-Mobile 5' }, { icon: 'monitor', label: '螢幕', value: '13.3 吋' }],
    pros: ['價格低'], cons: ['記憶體 8GB'],
    // weight & battery deliberately missing → compare must show unknown, never guess (T01)
    variants: [{ n: 4, sku: 'KS-GO13-8-256', label: '8GB / 256GB', specs: { cpu: 'SR-Mobile 5', ram_gb: 8, storage_gb: 256, display_in: 13.3 } }],
    offers: [[6, 4, 'b', 24900], [7, 4, 'a', 23900, '2026-11-01T00:00:00Z']] }, // offer 7 expired → must not show
  { n: 4, brand: 'aurora', cat: 'gpu', model: 'RX70', name: 'Aurora RX-70', summary: '1440p 遊戲顯示卡，12GB 顯示記憶體。',
    art: 'gpu', accent: '#B5473A', tags: ['editor_pick'], released: '2026-01-15',
    highlights: [{ icon: 'memory', label: 'VRAM', value: '12 GB' }, { icon: 'zap', label: 'TDP', value: '220 W' }, { icon: 'ruler', label: '卡長', value: '285 mm' }],
    pros: ['12GB VRAM'], cons: ['卡長較長'],
    variants: [{ n: 5, sku: 'AU-RX70-12G', label: '12GB', specs: { vram_gb: 12, tdp_w: 220, length_mm: 285, pcie: 'PCIe 4.0 x16' } }],
    offers: [[8, 5, 'a', 18990]] },
  { n: 5, brand: 'northwind', cat: 'gpu', model: 'GX60', name: 'Northwind GX-60', summary: '1080p 主流顯示卡，低功耗。',
    art: 'gpu', accent: '#3E7C74', tags: ['value'], released: '2025-11-02',
    highlights: [{ icon: 'memory', label: 'VRAM', value: '8 GB' }, { icon: 'zap', label: 'TDP', value: '160 W' }],
    pros: ['功耗低'], cons: ['PCIe x8'],
    variants: [{ n: 6, sku: 'NW-GX60-8G', label: '8GB', specs: { vram_gb: 8, tdp_w: 160, length_mm: 242, pcie: 'PCIe 4.0 x8' } }],
    offers: [[9, 6, 'b', 15490]] },
  { n: 6, brand: 'kestrel', cat: 'home', model: 'RICE3L', name: 'Kestrel 智能電子鍋 3L', summary: '小家庭電子鍋，體積小好收納。',
    art: 'pot', accent: '#C08A4B', tags: ['value'], released: '2025-06-01',
    highlights: [{ icon: 'box', label: '容量', value: '3 L' }, { icon: 'zap', label: '功率', value: '650 W' }],
    pros: ['體積小'], cons: [],
    variants: [{ n: 7, sku: 'KS-RICE-3L', label: '3L', specs: { capacity_l: 3, power_w: 650 } }],
    offers: [[10, 7, 'a', 2990]] },

  // ── expanded catalog (offers 101+, so official link IDs never collide with creator links 21/22) ──
  { n: 7, brand: 'kestrel', cat: 'laptop', model: 'BLADE16', name: 'Kestrel Blade 16 電競筆電', summary: '高效能電競與內容創作兼備，散熱穩定、16 吋 165Hz 高刷新率。',
    art: 'laptop', accent: '#C2185B', tags: ['editor_pick', 'value'], released: '2026-08-12',
    highlights: [{ icon: 'cpu', label: '處理器', value: 'SR-H 14' }, { icon: 'gpu', label: '顯示晶片', value: 'SR-G 60' }, { icon: 'monitor', label: '螢幕', value: '16 吋 165Hz' }, { icon: 'fan', label: '散熱', value: '三風扇' }],
    pros: ['效能強勁，遊戲與創作皆流暢', '165Hz 高刷新螢幕', '擴充性佳'], cons: ['重量較重（約 2.5 kg）', '高負載下風扇聲明顯'],
    variants: [{ n: 101, sku: 'KS-BLADE16-16-1T', label: '16GB / 1TB', specs: { cpu: 'SR-H 14', gpu: 'SR-G 60 8GB', ram_gb: 16, storage_gb: 1024, display_in: 16, refresh_hz: 165, weight_kg: 2.5, battery_wh: 90 } }],
    offers: [[101, 101, 'a', 45900], [102, 101, 'c', 46900], [103, 101, 'e', 46900], [104, 101, 'd', 47200], [105, 101, 'b', 47500]] },
  { n: 8, brand: 'aurora', cat: 'laptop', model: 'SLIM14', name: 'Aurora Slim 14 OLED', summary: '輕薄攜帶、OLED 螢幕、AI 加速晶片，長效續航。',
    art: 'laptop', accent: '#3D8BC9', tags: ['lightweight', 'new'], released: '2026-10-28',
    highlights: [{ icon: 'cpu', label: '處理器', value: 'SR-Ultra 7' }, { icon: 'monitor', label: '螢幕', value: '14 吋 OLED' }, { icon: 'weight', label: '重量', value: '1.2 kg' }],
    pros: ['OLED 螢幕', '機身輕'], cons: ['連接埠較少'],
    variants: [{ n: 102, sku: 'AU-SLIM14-32-1T', label: '32GB / 1TB', specs: { cpu: 'SR-Ultra 7', gpu: '內顯', ram_gb: 32, storage_gb: 1024, display_in: 14, refresh_hz: 120, weight_kg: 1.2, battery_wh: 75 } }],
    offers: [[106, 102, 'c', 39900], [107, 102, 'a', 40900], [108, 102, 'e', 41500]] },
  { n: 9, brand: 'northwind', cat: 'laptop', model: 'STUDIO16', name: 'Northwind Studio 16', summary: '專為創作者設計，高色準螢幕與獨立顯示晶片。',
    art: 'laptop', accent: '#E07A2F', tags: ['creator'], released: '2026-07-05',
    highlights: [{ icon: 'cpu', label: '處理器', value: 'SR-Ultra 9' }, { icon: 'gpu', label: '顯示晶片', value: 'SR-G 70' }, { icon: 'monitor', label: '螢幕', value: '16 吋' }],
    pros: ['色準螢幕', '效能高'], cons: ['價格高'],
    variants: [{ n: 103, sku: 'NW-STUDIO16-32-2T', label: '32GB / 2TB', specs: { cpu: 'SR-Ultra 9', gpu: 'SR-G 70 8GB', ram_gb: 32, storage_gb: 2048, display_in: 16, refresh_hz: 120, weight_kg: 2.1, battery_wh: 99 } }],
    offers: [[109, 103, 'a', 69900], [110, 103, 'c', 71500], [111, 103, 'd', 72900]] },
  { n: 10, brand: 'kestrel', cat: 'laptop', model: 'CAMPUS15', name: 'Kestrel Campus 15', summary: '學習辦公、高性價比、穩定耐用。',
    art: 'laptop', accent: '#2E7D6B', tags: ['student', 'value'], released: '2026-06-18',
    highlights: [{ icon: 'cpu', label: '處理器', value: 'SR-Mobile 5' }, { icon: 'monitor', label: '螢幕', value: '15.6 吋' }],
    pros: ['價格親民', '螢幕大'], cons: ['重量普通'],
    variants: [{ n: 104, sku: 'KS-CAMPUS15-16-512', label: '16GB / 512GB', specs: { cpu: 'SR-Mobile 5', gpu: '內顯', ram_gb: 16, storage_gb: 512, display_in: 15.6, weight_kg: 1.7 } }],
    offers: [[112, 104, 'b', 23900], [113, 104, 'a', 24500], [114, 104, 'e', 24900]] },
  { n: 11, brand: 'northwind', cat: 'laptop', model: 'PRO14', name: 'Northwind Pro 14 商務筆電', summary: '商務安全、輕巧耐用、混合辦公。',
    art: 'laptop', accent: '#455A64', tags: ['business'], released: '2026-04-02',
    highlights: [{ icon: 'shield', label: '安全', value: '指紋＋TPM' }, { icon: 'weight', label: '重量', value: '1.35 kg' }],
    pros: ['鍵盤手感佳', '安全功能完整'], cons: ['外型保守'],
    variants: [{ n: 105, sku: 'NW-PRO14-16-1T', label: '16GB / 1TB', specs: { cpu: 'SR-Ultra 7', gpu: '內顯', ram_gb: 16, storage_gb: 1024, display_in: 14, weight_kg: 1.35, battery_wh: 70 } }],
    offers: [[115, 105, 'a', 49900], [116, 105, 'c', 50900], [117, 105, 'e', 51900]] },
  { n: 12, brand: 'aurora', cat: 'gpu', model: 'RX80', name: 'Aurora RX-80 16GB', summary: '新一代高效能顯示卡，遊戲與創作兼備。',
    art: 'gpu', accent: '#7E57C2', tags: ['new'], released: '2026-11-10',
    highlights: [{ icon: 'memory', label: 'VRAM', value: '16 GB' }, { icon: 'zap', label: 'TDP', value: '285 W' }],
    pros: ['16GB VRAM'], cons: ['功耗高'],
    variants: [{ n: 106, sku: 'AU-RX80-16G', label: '16GB', specs: { vram_gb: 16, tdp_w: 285, length_mm: 304, pcie: 'PCIe 5.0 x16' } }],
    offers: [[118, 106, 'a', 24990], [119, 106, 'c', 25490]] },
  { n: 13, brand: 'solace', cat: 'audio', model: 'QUIET1000', name: 'Solace Quiet 1000 降噪耳機', summary: '旗艦主動降噪、沉浸音質、30 小時續航。',
    art: 'headphones', accent: '#9E9387', tags: ['editor_pick'], released: '2026-05-01',
    highlights: [{ icon: 'headphones', label: '降噪', value: '主動降噪' }, { icon: 'battery', label: '續航', value: '30 h' }],
    pros: ['降噪強', '配戴舒適'], cons: ['不可摺疊'],
    variants: [{ n: 107, sku: 'SO-Q1000', label: '霧銀', specs: { type: '耳罩式', anc: '有', battery_h: 30, weight_g: 250 } }],
    offers: [[120, 107, 'a', 11900], [121, 107, 'c', 12490], [122, 107, 'd', 12900]] },
  { n: 14, brand: 'solace', cat: 'audio', model: 'BUDSAIR', name: 'Solace Buds Air', summary: '輕巧真無線耳機，通勤好夥伴。',
    art: 'earbuds', accent: '#5C7C8A', tags: ['value'], released: '2026-02-14',
    highlights: [{ icon: 'battery', label: '續航', value: '8 h（盒 32 h）' }],
    pros: ['輕巧'], cons: ['無主動降噪'],
    variants: [{ n: 108, sku: 'SO-BUDSAIR', label: '白', specs: { type: '真無線', anc: '無', battery_h: 8, weight_g: 5 } }],
    offers: [[123, 108, 'b', 4290], [124, 108, 'e', 4490]] },
  { n: 15, brand: 'lumen', cat: 'camera', model: 'R6', name: 'Lumen R6 全片幅無反', summary: '全片幅無反光鏡相機，專業影像創作。',
    art: 'camera', accent: '#37474F', tags: ['editor_pick', 'creator'], released: '2026-03-28',
    highlights: [{ icon: 'aperture', label: '感光元件', value: '全片幅' }, { icon: 'video', label: '錄影', value: '6K' }],
    pros: ['高感光表現', '對焦快'], cons: ['機身偏重'],
    variants: [{ n: 109, sku: 'LU-R6-BODY', label: '單機身', specs: { sensor: '全片幅', megapixels: 24, video: '6K 30p', weight_g: 670 } }],
    offers: [[125, 109, 'a', 82900], [126, 109, 'd', 84900]] },
  { n: 16, brand: 'lumen', cat: 'camera', model: 'V30', name: 'Lumen V30 Vlog 相機', summary: '輕巧 Vlog 相機，翻轉螢幕適合自拍。',
    art: 'camera', accent: '#8D6E63', tags: ['creator', 'new'], released: '2026-09-09',
    highlights: [{ icon: 'aperture', label: '感光元件', value: 'APS-C' }, { icon: 'video', label: '錄影', value: '4K' }],
    pros: ['輕巧', '收音佳'], cons: ['無觀景窗'],
    variants: [{ n: 110, sku: 'LU-V30-KIT', label: '標準組', specs: { sensor: 'APS-C', megapixels: 26, video: '4K 60p', weight_g: 350 } }],
    offers: [[127, 110, 'c', 21900], [128, 110, 'a', 22900]] },
  { n: 17, brand: 'atlas', cat: 'gaming', model: 'PADPRO', name: 'Atlas Pad Pro 無線手把', summary: '低延遲無線手把，支援多平台。',
    art: 'controller', accent: '#263238', tags: ['value'], released: '2026-01-20',
    highlights: [{ icon: 'wifi', label: '連線', value: '2.4G／藍牙' }, { icon: 'battery', label: '續航', value: '40 h' }],
    pros: ['延遲低'], cons: ['背鍵較少'],
    variants: [{ n: 111, sku: 'AT-PADPRO', label: '黑', specs: { connection: '2.4G／藍牙／有線', battery_h: 40 } }],
    offers: [[129, 111, 'a', 2390], [130, 111, 'e', 2490]] },
  { n: 18, brand: 'atlas', cat: 'gaming', model: 'K8', name: 'Atlas K8 Pro 機械鍵盤', summary: '75% 配置熱插拔機械鍵盤。',
    art: 'keyboard', accent: '#6D4C41', tags: ['editor_pick'], released: '2026-04-11',
    highlights: [{ icon: 'keyboard', label: '配置', value: '75%' }, { icon: 'wifi', label: '連線', value: '三模' }],
    pros: ['手感佳', '熱插拔'], cons: ['較重'],
    variants: [{ n: 112, sku: 'AT-K8PRO', label: '茶軸', specs: { connection: '三模', battery_h: 200, layout: '75%' } }],
    offers: [[131, 112, 'c', 3690], [132, 112, 'a', 3890]] },
  { n: 19, brand: 'ember', cat: 'home', model: 'LAMP', name: 'Ember 護眼檯燈', summary: '無頻閃護眼檯燈，可調色溫。',
    art: 'lamp', accent: '#B58A50', tags: ['value'], released: '2025-12-01',
    highlights: [{ icon: 'zap', label: '功率', value: '12 W' }],
    pros: ['可調色溫'], cons: [],
    variants: [{ n: 113, sku: 'EM-LAMP', label: '木紋', specs: { power_w: 12 } }],
    offers: [[133, 113, 'b', 1890], [134, 113, 'a', 1990]] },
  { n: 20, brand: 'ember', cat: 'home', model: 'SPK', name: 'Ember 藍牙喇叭', summary: '復古外型藍牙喇叭，居家音響。',
    art: 'speaker', accent: '#3E2723', tags: ['new'], released: '2026-10-05',
    highlights: [{ icon: 'wifi', label: '連線', value: '藍牙 5.3' }],
    pros: ['外型好看'], cons: ['無防水'],
    variants: [{ n: 114, sku: 'EM-SPK', label: '黑', specs: { power_w: 30, connection: '藍牙 5.3' } }],
    offers: [[135, 114, 'a', 7990], [136, 114, 'c', 8490]] },
  { n: 21, brand: 'ember', cat: 'kitchen', model: 'ESPGO', name: 'Ember Espresso Go 攜帶式咖啡機', summary: '旅行露營必備，隨時一杯好咖啡。',
    art: 'coffee', accent: '#4E342E', tags: ['editor_pick'], released: '2026-06-30',
    highlights: [{ icon: 'gauge', label: '壓力', value: '18 bar' }],
    pros: ['免插電'], cons: ['需手動加壓'],
    variants: [{ n: 115, sku: 'EM-ESPGO', label: '黑', specs: { capacity_ml: 80, pressure_bar: 18 } }],
    offers: [[137, 115, 'a', 3280], [138, 115, 'e', 3480]] },
  { n: 22, brand: 'fjord', cat: 'outdoor', model: 'DOME4', name: 'Fjord Dome 4P 帳篷', summary: '北歐風格、舒適露營體驗。',
    art: 'tent', accent: '#A1887F', tags: ['new'], released: '2026-08-01',
    highlights: [{ icon: 'users', label: '容量', value: '4 人' }, { icon: 'droplet', label: '防水', value: '3000 mm' }],
    pros: ['空間大'], cons: ['收納體積大'],
    variants: [{ n: 116, sku: 'FJ-DOME4', label: '4 人', specs: { capacity: '4 人', weight_kg: 6.2, waterproof_mm: 3000 } }],
    offers: [[139, 116, 'c', 8980], [140, 116, 'a', 9480]] },
  { n: 23, brand: 'fjord', cat: 'outdoor', model: 'TRAIL40', name: 'Fjord Trail 40 登山背包', summary: '40L 輕量登山背包，背負系統可調。',
    art: 'backpack', accent: '#556B2F', tags: ['value'], released: '2026-03-15',
    highlights: [{ icon: 'box', label: '容量', value: '40 L' }],
    pros: ['背負舒適'], cons: [],
    variants: [{ n: 117, sku: 'FJ-TRAIL40', label: '40L', specs: { capacity: '40 L', weight_kg: 1.4 } }],
    offers: [[141, 117, 'a', 6580], [142, 117, 'b', 6880]] },
  { n: 24, brand: 'atlas', cat: 'fitness', model: 'DB24', name: 'Atlas 可調式啞鈴 24kg', summary: '快速調重，節省居家空間。',
    art: 'dumbbell', accent: '#424242', tags: ['value'], released: '2025-10-10',
    highlights: [{ icon: 'weight', label: '範圍', value: '2.5–24 kg' }],
    pros: ['調重快'], cons: ['單支販售'],
    variants: [{ n: 118, sku: 'AT-DB24', label: '單支', specs: { weight_range_kg: '2.5–24' } }],
    offers: [[143, 118, 'a', 5990], [144, 118, 'c', 6290]] },
  { n: 25, brand: 'verdant', cat: 'beauty', model: 'SERUM30', name: 'Verdant 修護精華 30ml', summary: '溫和修護精華；功效聲明依來源標示。',
    art: 'bottle', accent: '#9CAF88', tags: ['new'], released: '2026-09-20',
    highlights: [{ icon: 'droplet', label: '容量', value: '30 ml' }],
    pros: ['質地清爽'], cons: [],
    variants: [{ n: 119, sku: 'VD-SERUM30', label: '30ml', specs: { volume_ml: 30, key_ingredient: '菸鹼醯胺' } }],
    offers: [[145, 119, 'b', 1280], [146, 119, 'e', 1380]] },
  { n: 26, brand: 'fjord', cat: 'fashion', model: 'SHELL', name: 'Fjord 防水機能外套', summary: '輕量防水透氣，城市與山林兩用。',
    art: 'jacket', accent: '#2F4F4F', tags: ['editor_pick'], released: '2026-10-01',
    highlights: [{ icon: 'droplet', label: '防水', value: '10000 mm' }],
    pros: ['輕量'], cons: ['版型偏大'],
    variants: [{ n: 120, sku: 'FJ-SHELL-M', label: 'M', specs: { waterproof_mm: 10000, weight_g: 380 } }],
    offers: [[147, 120, 'a', 4980], [148, 120, 'c', 5280]] },
  { n: 27, brand: 'pawly', cat: 'pets', model: 'FEEDER', name: 'Pawly 智能餵食器', summary: '定時定量餵食，App 遠端管理。',
    art: 'feeder', accent: '#D4A373', tags: ['new'], released: '2026-07-22',
    highlights: [{ icon: 'wifi', label: '連線', value: 'Wi-Fi' }, { icon: 'box', label: '容量', value: '4 L' }],
    pros: ['App 管理'], cons: ['需 2.4GHz Wi-Fi'],
    variants: [{ n: 121, sku: 'PW-FEEDER4', label: '4L', specs: { capacity_l: 4, connectivity: 'Wi-Fi 2.4GHz' } }],
    offers: [[149, 121, 'a', 2690], [150, 121, 'b', 2890]] },
  { n: 28, brand: "aurora", cat: "cpu", model: "AU-R7-8C", name: "Aurora R7 8 核心處理器", summary: "8 核心桌上型處理器，遊戲與創作兼顧。",
    art: "cpu", accent: "#B5473A", tags: ["editor_pick"], released: '2026-02-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 122, sku: "AU-R7-8C", label: '標準版', specs: {"socket":"SR-A5","cores":8,"tdp_w":105,"memory_type":"DDR5"} }],
    offers: [[151,122,"a",8990],[152,122,"c",9290]] },
  { n: 29, brand: "aurora", cat: "cpu", model: "AU-R5-6C", name: "Aurora R5 6 核心處理器", summary: "6 核心入門處理器，低功耗。",
    art: "cpu", accent: "#C0703E", tags: ["value"], released: '2026-03-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 123, sku: "AU-R5-6C", label: '標準版', specs: {"socket":"SR-A5","cores":6,"tdp_w":65,"memory_type":"DDR5"} }],
    offers: [[153,123,"a",5490],[154,123,"b",5690]] },
  { n: 30, brand: "northwind", cat: "cpu", model: "NW-I7-N", name: "Northwind i7-N 處理器", summary: "高時脈處理器，功耗較高。",
    art: "cpu", accent: "#3E6EA8", tags: [], released: '2026-04-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 124, sku: "NW-I7-N", label: '標準版', specs: {"socket":"SR-N18","cores":12,"tdp_w":125,"memory_type":"DDR5"} }],
    offers: [[155,124,"c",11990],[156,124,"a",12290]] },
  { n: 31, brand: "kestrel", cat: "motherboard", model: "KS-B6-ATX", name: "Kestrel B6 ATX 主機板", summary: "SR-A5 腳位 ATX 主機板，4 條 DDR5。",
    art: "board", accent: "#2E5245", tags: [], released: '2026-05-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 125, sku: "KS-B6-ATX", label: '標準版', specs: {"socket":"SR-A5","form_factor":"ATX","memory_type":"DDR5","memory_slots":4,"max_memory_gb":192,"m2_slots":2} }],
    offers: [[157,125,"a",4990],[158,125,"e",5190]] },
  { n: 32, brand: "kestrel", cat: "motherboard", model: "KS-B6-ITX", name: "Kestrel B6i ITX 主機板", summary: "SR-A5 腳位 Mini-ITX 主機板。",
    art: "board", accent: "#3D5C50", tags: [], released: '2026-06-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 126, sku: "KS-B6-ITX", label: '標準版', specs: {"socket":"SR-A5","form_factor":"ITX","memory_type":"DDR5","memory_slots":2,"max_memory_gb":96,"m2_slots":1} }],
    offers: [[159,126,"c",5990]] },
  { n: 33, brand: "atlas", cat: "motherboard", model: "AT-Z8-ATX", name: "Atlas Z8 ATX 主機板", summary: "SR-N18 腳位 ATX 主機板。",
    art: "board", accent: "#455A64", tags: [], released: '2026-07-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 127, sku: "AT-Z8-ATX", label: '標準版', specs: {"socket":"SR-N18","form_factor":"ATX","memory_type":"DDR5","memory_slots":4,"max_memory_gb":192,"m2_slots":3} }],
    offers: [[160,127,"a",7490]] },
  { n: 34, brand: "atlas", cat: "memory", model: "AT-D5-32", name: "Atlas DDR5 32GB（16GB×2）", summary: "DDR5 雙通道套裝。",
    art: "ram", accent: "#263238", tags: ["value"], released: '2026-08-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 128, sku: "AT-D5-32", label: '標準版', specs: {"memory_type":"DDR5","capacity_gb":32,"modules":2} }],
    offers: [[161,128,"a",3290],[162,128,"b",3390]] },
  { n: 35, brand: "atlas", cat: "memory", model: "AT-D5-64", name: "Atlas DDR5 64GB（16GB×4）", summary: "DDR5 四條套裝，創作與多工。",
    art: "ram", accent: "#37474F", tags: [], released: '2026-09-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 129, sku: "AT-D5-64", label: '標準版', specs: {"memory_type":"DDR5","capacity_gb":64,"modules":4} }],
    offers: [[163,129,"c",6290]] },
  { n: 36, brand: "atlas", cat: "memory", model: "AT-D4-32", name: "Atlas DDR4 32GB（16GB×2）", summary: "DDR4 套裝（舊平台用）。",
    art: "ram", accent: "#546E7A", tags: [], released: '2026-01-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 130, sku: "AT-D4-32", label: '標準版', specs: {"memory_type":"DDR4","capacity_gb":32,"modules":2} }],
    offers: [[164,130,"a",2190]] },
  { n: 37, brand: "northwind", cat: "storage", model: "NW-NV-1T", name: "Northwind NV 1TB M.2 SSD", summary: "M.2 NVMe 固態硬碟。",
    art: "ssd", accent: "#4C7A9B", tags: [], released: '2026-02-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 131, sku: "NW-NV-1T", label: '標準版', specs: {"interface":"M.2 NVMe","capacity_gb":1024} }],
    offers: [[165,131,"a",2290],[166,131,"e",2390]] },
  { n: 38, brand: "kestrel", cat: "storage", model: "KS-NV-2T", name: "Kestrel 2TB M.2 SSD", summary: "2TB M.2 NVMe 固態硬碟。",
    art: "ssd", accent: "#5E8C6A", tags: [], released: '2026-03-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 132, sku: "KS-NV-2T", label: '標準版', specs: {"interface":"M.2 NVMe","capacity_gb":2048} }],
    offers: [[167,132,"c",3990]] },
  { n: 39, brand: "atlas", cat: "psu", model: "AT-650", name: "Atlas 650W 電源供應器", summary: "650W 金牌電源。",
    art: "psu", accent: "#424242", tags: [], released: '2026-04-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 133, sku: "AT-650", label: '標準版', specs: {"wattage_w":650,"efficiency":"80 PLUS 金牌"} }],
    offers: [[168,133,"a",2490]] },
  { n: 40, brand: "atlas", cat: "psu", model: "AT-850", name: "Atlas 850W 電源供應器", summary: "850W 金牌電源，適合高階顯示卡。",
    art: "psu", accent: "#212121", tags: [], released: '2026-05-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 134, sku: "AT-850", label: '標準版', specs: {"wattage_w":850,"efficiency":"80 PLUS 金牌"} }],
    offers: [[169,134,"a",3690],[170,134,"c",3790]] },
  { n: 41, brand: "fjord", cat: "case", model: "FJ-AIR-ATX", name: "Fjord Air ATX 機殼", summary: "通風網孔 ATX 機殼。",
    art: "pccase", accent: "#2F4F4F", tags: [], released: '2026-06-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 135, sku: "FJ-AIR-ATX", label: '標準版', specs: {"form_factors":"ATX,mATX,ITX","max_gpu_length_mm":360,"max_cooler_height_mm":165} }],
    offers: [[171,135,"a",2990]] },
  { n: 42, brand: "fjord", cat: "case", model: "FJ-MINI-ITX", name: "Fjord Mini ITX 機殼", summary: "小型 ITX 機殼。",
    art: "pccase", accent: "#6D4C41", tags: [], released: '2026-07-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 136, sku: "FJ-MINI-ITX", label: '標準版', specs: {"form_factors":"ITX","max_gpu_length_mm":280,"max_cooler_height_mm":70} }],
    offers: [[172,136,"c",2590]] },
  { n: 43, brand: "northwind", cat: "case", model: "NW-BOX-M", name: "Northwind Box M 機殼", summary: "mATX 機殼；部分尺寸來源未提供。",
    art: "pccase", accent: "#455A64", tags: [], released: '2026-08-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 137, sku: "NW-BOX-M", label: '標準版', specs: {"form_factors":"mATX,ITX"} }],
    offers: [[173,137,"b",1990]] },
  { n: 44, brand: "ember", cat: "cooler", model: "EM-TOWER", name: "Ember Tower 塔式散熱器", summary: "155mm 塔式風冷。",
    art: "cooler", accent: "#78909C", tags: [], released: '2026-09-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 138, sku: "EM-TOWER", label: '標準版', specs: {"sockets":"SR-A5,SR-N18","height_mm":155,"tdp_rating_w":220} }],
    offers: [[174,138,"a",1290]] },
  { n: 45, brand: "ember", cat: "cooler", model: "EM-LOW", name: "Ember Low 下吹式散熱器", summary: "47mm 下吹式，適合小機殼。",
    art: "cooler", accent: "#90A4AE", tags: [], released: '2026-01-10', highlights: [], pros: [], cons: [],
    variants: [{ n: 139, sku: "EM-LOW", label: '標準版', specs: {"sockets":"SR-A5","height_mm":47,"tdp_rating_w":95} }],
    offers: [[175,139,"e",990]] },
];

export async function seed(db: Db): Promise<boolean> {
  const { rows } = await db.query<{ n: number }>('select count(*)::int as n from tenants');
  if ((rows[0]?.n ?? 0) > 0) { await seedMarketRadar(db); await seedEvidence(db); await seedSites(db); await seedAcademy(db); await seedStudio(db); await seedCopy(db); await seedProductRadar(db); return false; }

  await db.transaction(async (q) => {
    await insert(q, 'markets', [
      { id: 'TW', name: '台灣', default_locale: 'zh-TW', currency: 'TWD', timezone: 'Asia/Taipei', policy_version: 'tw-2026.11-draft', status: 'active',
        flags: { affiliate_links: true, price_display: true, ai_advisor: false, billing: false, reviews_summary: false } },
      { id: 'US', name: 'United States', default_locale: 'en-US', currency: 'USD', timezone: 'America/New_York', policy_version: 'us-draft', status: 'pending_review', flags: {} },
      { id: 'CN', name: '中国大陆', default_locale: 'zh-CN', currency: 'CNY', timezone: 'Asia/Shanghai', policy_version: 'cn-draft', status: 'pending_review', flags: {} },
      { id: 'JP', name: '日本', default_locale: 'ja-JP', currency: 'JPY', timezone: 'Asia/Tokyo', policy_version: 'jp-draft', status: 'disabled', flags: {} },
    ]);
    await insert(q, 'locales', [
      { market_id: 'TW', locale: 'zh-TW' }, { market_id: 'US', locale: 'en-US' },
      { market_id: 'CN', locale: 'zh-CN' }, { market_id: 'JP', locale: 'ja-JP' },
    ]);
    await insert(q, 'users', [
      { id: IDS.users.official, identity_subject: DEV_SUBJECTS.official, display_name: 'SnowRealm 官方營運（合成）' },
      { id: IDS.users.creatorB, identity_subject: DEV_SUBJECTS.creatorB, display_name: '創作者 B（合成）' },
      { id: IDS.users.buyer, identity_subject: DEV_SUBJECTS.buyer, display_name: '買家（合成）' },
    ]);
    await insert(q, 'tenants', [
      { id: IDS.tenants.official, owner_user_id: IDS.users.official, kind: 'official', name: 'SnowRealm Discover', slug: 'snowrealm-official', market_id: 'TW' },
      { id: IDS.tenants.creatorB, owner_user_id: IDS.users.creatorB, kind: 'creator', name: '創作者 B 的選物室（合成）', slug: 'creator-b', market_id: 'TW' },
    ]);
    const perms: Array<[string, string]> = [
      ['affiliate:manage', '管理聯盟帳號參照'], ['affiliate:write', '建立聯盟連結'], ['affiliate:import', '匯入外部報表'],
      ['analytics:read', '讀取成效報表'], ['content:edit', '編輯內容'], ['content:publish', '發布內容'], ['site:manage', '管理站點'],
      ['radar:edit', '登錄市場觀測與節日'], ['radar:manage', '審核來源授權與觀測'],
      ['privacy:manage', '處理隱私請求'], ['outbox:manage', '檢視事件投遞與重送失敗事件'], ['site:moderate', '平台站點治理（暫停／恢復品牌站）'], ['retention:manage', '資料保存期限與清理'], ['academy:manage', '管理學院課程'], ['social:edit', '編輯社群貼文'], ['social:publish', '核准與排程社群貼文'],
      ['copy:edit', '撰寫文案草稿與使用 AI 輔助'], ['copy:approve', '核准文案'], ['copy:brand', '管理品牌語氣與知識庫'],
      ['radar:search', '商品探索搜尋'], ['radar:read', '檢視商品探索結果'], ['radar:write', '匯入與管理商品探索資料'], ['radar:admin', '平台：管理 Product Radar 平台政策與緊急停用'],
    ];
    await insert(q, 'roles', [
      { role_key: 'owner', description: '租戶擁有者' }, { role_key: 'editor', description: '編輯' }, { role_key: 'analyst', description: '分析員（唯讀報表）' },
    ]);
    await insert(q, 'permissions', perms.map(([permission_key, description]) => ({ permission_key, description })));
    await insert(q, 'role_permissions', [
      ...perms.map(([p]) => ({ role_key: 'owner', permission_key: p })),
      { role_key: 'editor', permission_key: 'content:edit' }, { role_key: 'editor', permission_key: 'affiliate:write' },
      { role_key: 'editor', permission_key: 'radar:edit' }, { role_key: 'editor', permission_key: 'social:edit' }, { role_key: 'editor', permission_key: 'copy:edit' }, { role_key: 'editor', permission_key: 'radar:search' }, { role_key: 'editor', permission_key: 'radar:read' },
      { role_key: 'analyst', permission_key: 'analytics:read' },
    ]);
    await insert(q, 'memberships', [
      { tenant_id: IDS.tenants.official, user_id: IDS.users.official, role_key: 'owner' },
      { tenant_id: IDS.tenants.creatorB, user_id: IDS.users.creatorB, role_key: 'owner' },
    ]);

    await insert(q, 'brands', BRANDS.map(([k, , name]) => ({ id: BRAND[k], name: `${name}（合成）`, slug: k })));
    await insert(q, 'categories', CATS.map(([k, n, slug, name, icon]) => ({ id: CAT[k], slug, name, icon, sort: n })));
    await insert(q, 'product_sources', [
      { id: SRC_SPECS, provider: 'synthetic-fixture', license: 'internal-synthetic-only', fetched_at: '2026-11-28T00:00:00Z' },
      { id: SRC_OFFERS, provider: 'synthetic-offer-feed', license: 'internal-synthetic-only', fetched_at: OBSERVED, expires_at: VALID_UNTIL },
    ]);
    await insert(q, 'spec_definitions', SPEC_DEFS.map(([n, cat, key, label, unit, type]) => ({
      id: spec(n), category_id: CAT[cat], key, label, canonical_unit: unit || null, type, sort: n,
    })));

    for (const p of P) {
      await insert(q, 'products', [{
        id: IDS.product(p.n), brand_id: BRAND[p.brand], category_id: CAT[p.cat], model: p.model, name: p.name, status: 'published',
        source_ref: SRC_SPECS, summary: p.summary, pros: p.pros, cons: p.cons, art: p.art, accent: p.accent, tags: p.tags,
        highlights: p.highlights, released_at: p.released,
      }]);
      for (const v of p.variants) {
        await insert(q, 'product_variants', [{ id: IDS.variant(v.n), product_id: IDS.product(p.n), sku: v.sku, label: v.label }]);
        for (const [key, value] of Object.entries(v.specs)) {
          await q.query('insert into product_specs (variant_id, spec_id, value_json, source_id, verified_at) values ($1,$2,$3,$4,$5)',
            [IDS.variant(v.n), specId(p.cat, key), JSON.stringify(value), SRC_SPECS, '2026-11-28T00:00:00Z']);
        }
      }
      for (const [on, vn, mk, twd, validUntil] of p.offers) {
        const m = MERCHANTS[mk];
        await insert(q, 'offers', [{
          id: IDS.offer(on), variant_id: IDS.variant(vn), market_id: 'TW', provider: m.provider, merchant_name: m.name,
          price_minor: String(BigInt(twd) * 100n), currency: 'TWD', availability: 'in_stock',
          source_id: SRC_OFFERS, observed_at: OBSERVED, valid_until: validUntil ?? VALID_UNTIL,
          delivery_note: m.delivery, promo_note: m.promo,
        }]);
        if (on === 3) continue; // no cost components at all → engine must report shipping/tax unknown
        const comps: Array<Record<string, unknown>> = [
          { kind: 'shipping', label: m.shipping.label, amount_minor: m.shipping.amount, unknown_reason: m.shipping.reason ?? null },
          { kind: 'tax', label: '營業稅（來源標示含稅）', amount_minor: '0', unknown_reason: null },
        ];
        if (on === 5) comps.push({ kind: 'discount', label: '滿額折扣（合成）', amount_minor: '-100000', unknown_reason: null });
        for (const c of comps) {
          await insert(q, 'offer_cost_components', [{ offer_id: IDS.offer(on), currency: 'TWD', source_id: SRC_OFFERS, observed_at: OBSERVED, ...c }]);
        }
      }
    }
    // ── promotions (synthetic; each has a source, observed time and end time) ──
    for (const p of PROMOS) {
      await insert(q, 'promotions', [{
        id: IDS.promo(p.n), offer_id: IDS.offer(p.offer), kind: p.kind, title: p.title, description: p.description ?? '',
        coupon_code: p.code ?? null, was_price_minor: p.was ? String(BigInt(p.was) * 100n) : null,
        discount_minor: p.off ? String(BigInt(p.off) * 100n) : null, discount_percent: p.pct ?? null, currency: 'TWD',
        starts_at: p.starts, ends_at: p.ends, terms: p.terms ?? '', source_id: SRC_OFFERS, observed_at: OBSERVED, status: p.status ?? 'active',
      }]);
    }
    await insert(q, 'compatibility_rules', [
      { rule_key: 'gpu.length_fits_case', version: 1, category_pair: 'gpus:cases', expression: { lte: ['gpu.length_mm', 'case.max_gpu_length_mm'] }, source: 'synthetic-fixture' },
    ]);

    await insert(q, 'affiliate_programs', [{
      id: IDS.program, provider: 'mock-network', market_id: 'TW', name: 'Mock Affiliate Network（合成）', policy_version: 'mock-2026.11', status: 'mock',
      capabilities: { csv_import: true, report_api: false, price_display: true, link_cloaking: false, sub_sites: true, reward_clicks: false },
    }]);
    await insert(q, 'affiliate_accounts', [
      { id: IDS.accounts.official, tenant_id: IDS.tenants.official, program_id: IDS.program, external_ref: 'OFF-0001（合成）', state: 'active' },
      { id: IDS.accounts.creatorB, tenant_id: IDS.tenants.creatorB, program_id: IDS.program, external_ref: 'CRB-0001（合成）', state: 'active' },
    ]);
    const allOffers = P.flatMap((p) => p.offers.map((o) => ({ o, p })));
    for (const { o: [on, vn, mk, , validUntil], p } of allOffers) {
      if (validUntil) continue; // expired offers get no link
      const sku = p.variants.find((v) => v.n === vn)!.sku;
      await insert(q, 'affiliate_links', [{
        id: IDS.link(on), tenant_id: IDS.tenants.official, account_id: IDS.accounts.official, offer_id: IDS.offer(on),
        destination: `https://${MERCHANTS[mk].host}/p/${sku}?aff=OFF-0001&sub_id=${IDS.link(on)}`,
        tracking: { sub_id: IDS.link(on) }, status: 'active',
      }]);
    }
    for (const [ln, on] of [[21, 4], [22, 6]] as const) {
      const { o, p } = allOffers.find((x) => x.o[0] === on)!;
      const sku = p.variants.find((v) => v.n === o[1])!.sku;
      await insert(q, 'affiliate_links', [{
        id: IDS.link(ln), tenant_id: IDS.tenants.creatorB, account_id: IDS.accounts.creatorB, offer_id: IDS.offer(on),
        destination: `https://${MERCHANTS[o[2]].host}/p/${sku}?aff=CRB-0001&sub_id=${IDS.link(ln)}`,
        tracking: { sub_id: IDS.link(ln) }, status: 'active',
      }]);
    }
    await insert(q, 'tenant_recommendations', [
      { tenant_id: IDS.tenants.creatorB, variant_id: IDS.variant(3), link_id: IDS.link(21), editorial_note: '剪片用的大螢幕首選（合成）', status: 'reviewed' },
      { tenant_id: IDS.tenants.creatorB, variant_id: IDS.variant(4), link_id: IDS.link(22), editorial_note: '學生預算款（合成）', status: 'candidate' },
    ]);

    // ── content (synthetic guides; buying guidance only, no claims of hands-on testing) ──
    await insert(q, 'article_series', [{ id: IDS.series(1), tenant_id: IDS.tenants.official, slug: 'beginner-guides', title: '新手選購入門',
      description: '從筆電、相機到露營裝備，先搞懂怎麼挑，再比價格與總成本。' }]);
    for (const a of ARTICLES) {
      const tenant = a.tenant === 'official' ? IDS.tenants.official : IDS.tenants.creatorB;
      const author = a.tenant === 'official' ? IDS.users.official : IDS.users.creatorB;
      const published = a.status === 'published';
      const hash = seedContentHash(a);
      await insert(q, 'articles', [{
        id: IDS.article(a.n), tenant_id: tenant, slug: a.slug, status: a.status, current_version: 1,
        published_version: published ? 1 : null, approved_version: published ? 1 : null, approved_hash: published ? hash : null,
        approved_by: published ? author : null, published_at: published ? a.published_at : null, author_user_id: author,
        category_id: a.category ? CAT[a.category] : null, hero_art: a.art, hero_accent: a.accent,
        series_id: a.series ? IDS.series(a.series[0]) : null, series_order: a.series ? a.series[1] : null,
      }]);
      await insert(q, 'article_versions', [{
        tenant_id: tenant, article_id: IDS.article(a.n), version: 1, title: a.title, excerpt: a.excerpt,
        blocks: a.blocks, source_refs: a.source_refs, content_hash: hash, created_by: author,
      }]);
      if (a.feature) {
        await insert(q, 'official_features', [{ article_id: IDS.article(a.n), source_tenant_id: tenant, status: a.feature,
          reviewer_id: IDS.users.official, decided_at: a.published_at, note: '原創、來源清楚，保留原作者署名與連結（合成）' }]);
      }
    }
    // synthetic reader comments: two approved, one waiting for moderation
    await insert(q, 'article_comments', [
      { tenant_id: IDS.tenants.official, article_id: IDS.article(1), author_name: '阿哲（合成）', body: '總成本那段很有用，原本只看標價差點買貴了。', status: 'approved',
        submitter_hash: 'seed-submitter-0001', moderated_by: IDS.users.official, moderated_at: '2026-11-23T02:00:00Z', created_at: '2026-11-23T01:00:00Z' },
      { tenant_id: IDS.tenants.official, article_id: IDS.article(1), author_name: '小魚（合成）', body: '想問 14 吋跟 16 吋在通勤上差多少重量？', status: 'approved',
        submitter_hash: 'seed-submitter-0002', moderated_by: IDS.users.official, moderated_at: '2026-11-24T02:00:00Z', created_at: '2026-11-24T01:00:00Z' },
      { tenant_id: IDS.tenants.official, article_id: IDS.article(1), author_name: '路人（合成）', body: '等待審核中的合成留言。', status: 'pending',
        submitter_hash: 'seed-submitter-0003', created_at: '2026-11-25T01:00:00Z' },
    ]);
  });
  await seedMarketRadar(db);
  await seedEvidence(db);
  await seedSites(db);
  await seedAcademy(db);
  await seedStudio(db);
  await seedCopy(db);
  await seedProductRadar(db);
  return true;
}

// Same algorithm as @sr/content contentHash (db must not depend on content); a test keeps them in sync.
export function seedContentHash(v: { title: string; excerpt: string; blocks: unknown; source_refs: unknown }): string {
  return createHash('sha256').update(JSON.stringify([v.title, v.excerpt, v.blocks, v.source_refs])).digest('hex');
}

type SeedBlock = { type: 'p' | 'h2' | 'h3' | 'tip'; text: string } | { type: 'callout'; variant: 'info' | 'warn' | 'success'; text: string }
  | { type: 'list'; items: string[] } | { type: 'product'; product_id: string; note?: string };
interface ArticleSeed {
  n: number; tenant: 'official' | 'creatorB'; slug: string; status: 'draft' | 'published';
  title: string; excerpt: string; category: CatKey | null; art: string; accent: string; published_at: string;
  blocks: SeedBlock[]; source_refs: Array<{ label: string }>; feature?: 'featured' | 'candidate';
  /** [series no, order] */
  series?: [number, number];
}

const NOTE_REFS = [{ label: '本站合成規格資料（synthetic-fixture）' }, { label: '本站合成報價資料（synthetic-offer-feed）' }];

export const ARTICLES: ArticleSeed[] = [
  { n: 1, tenant: 'official', slug: 'laptop-buying-guide-2026', status: 'published', series: [1, 1], category: 'laptop', art: 'laptop', accent: '#3D8BC9', published_at: '2026-11-26T02:00:00Z',
    title: '2026 筆電怎麼選：工作、創作、遊戲一次看懂',
    excerpt: '從用途倒推規格：記憶體、螢幕、重量與總成本，四個步驟找到適合你的筆電。',
    source_refs: NOTE_REFS,
    blocks: [
      { type: 'p', text: '挑筆電最常見的錯誤，是先看價格或品牌，再回頭找理由。比較好的做法是先寫下你每天真正會做的事，再把它們換算成規格。這篇指南只根據本站規格資料整理選購原則，不是實測評測。' },
      { type: 'h2', text: '步驟一：先決定用途' },
      { type: 'list', items: ['文書、上網、視訊：16GB 記憶體已足夠，重量比效能重要', '影音剪輯、修圖：32GB 記憶體、色準螢幕、獨立顯示晶片', '3A 遊戲：獨立顯示晶片與高更新率螢幕，接受較重的機身'] },
      { type: 'h2', text: '步驟二：看會影響每天體驗的規格' },
      { type: 'p', text: '重量決定你願不願意帶出門，電池容量（Wh）決定能離插座多久，螢幕尺寸與更新率決定長時間使用的舒適度。來源沒有提供的規格，本站會標示為「未知」，請把它當成需要再確認的項目，而不是預設沒問題。' },
      { type: 'product', product_id: IDS.product(8), note: '輕薄通勤：1.2 kg、OLED 螢幕' },
      { type: 'product', product_id: IDS.product(7), note: '遊戲與創作兼顧，但重量約 2.5 kg' },
      { type: 'h2', text: '步驟三：比總成本，不只比標價' },
      { type: 'p', text: '同一台筆電在不同商城的標價可能很接近，但運費、跨境稅費與折扣會讓實付金額不同。商品頁的「總成本試算」只加總來源有標示的費用；只要有一項是未知，我們就不會說它比較便宜。' },
      { type: 'tip', text: '用「加入比較」把 2–4 台候選放在一起，差異欄位會自動標色，未知欄位一眼就看得出來。' },
      { type: 'h3', text: '跨境購買要多看一眼' },
      { type: 'callout', variant: 'warn', text: '跨境商城的標價可能未含進口稅費，若來源沒有標示，本站會列為未知費用；請以結帳頁金額為準。' },
      { type: 'h2', text: '步驟四：預留升級與售後空間' },
      { type: 'list', items: ['記憶體是否可擴充：來源未提供時請向商城確認', '保固與退貨：依外部商城與當地法規，購買前先看清楚', '連接埠數量：外接螢幕、讀卡機等需求先列出來'] },
    ] },
  { n: 2, tenant: 'official', slug: 'camera-for-creators', status: 'published', series: [1, 2], category: 'camera', art: 'camera', accent: '#37474F', published_at: '2026-11-24T02:00:00Z',
    title: '影像創作者的相機入門：全片幅與 APS-C 怎麼挑',
    excerpt: '拍 Vlog 還是拍作品？從感光元件、錄影規格與重量，整理入門相機的取捨。',
    source_refs: NOTE_REFS,
    blocks: [
      { type: 'p', text: '相機規格表很長，但對入門創作者真正關鍵的只有幾項：感光元件尺寸、錄影規格、機身重量，以及你願意為鏡頭再花多少錢。本文依本站規格資料整理，非實拍測試。' },
      { type: 'h2', text: '感光元件：全片幅與 APS-C' },
      { type: 'list', items: ['全片幅：弱光與景深表現較有餘裕，機身與鏡頭通常更大更貴', 'APS-C：機身輕巧、鏡頭選擇多，適合常帶出門與自拍 Vlog'] },
      { type: 'product', product_id: IDS.product(15), note: '全片幅、6K 錄影，機身約 670 g' },
      { type: 'product', product_id: IDS.product(16), note: 'APS-C、翻轉螢幕，機身約 350 g' },
      { type: 'h2', text: '別忘了總預算' },
      { type: 'p', text: '機身價格只是開始，記憶卡、備用電池、收音設備都要算進去。跨境購買時，運費與稅費是否已含在標價內，請以商品頁的總成本欄位為準；未知費用不會被當成零。' },
      { type: 'tip', text: '先決定你主要拍什麼，再從這兩類中挑；不確定時，輕巧的機身通常會被更常帶出門。' },
    ] },
  { n: 3, tenant: 'official', slug: 'light-camping-checklist', status: 'published', series: [1, 3], category: 'outdoor', art: 'tent', accent: '#A1887F', published_at: '2026-11-22T02:00:00Z',
    title: '輕裝露營清單：從新手到進階',
    excerpt: '帳篷、背包與隨身咖啡，按重量與用途分層準備，第一次露營就上手。',
    source_refs: NOTE_REFS,
    blocks: [
      { type: 'p', text: '第一次露營最容易帶太多。把裝備分成「一定要」、「舒適加分」、「進階再說」三層，可以讓行李減半。本文為整理型清單，非實地測試。' },
      { type: 'h2', text: '一定要' },
      { type: 'list', items: ['帳篷：人數多抓一人，防水係數看來源標示', '背包：30–40L 適合一晚行程', '頭燈與備用電池'] },
      { type: 'product', product_id: IDS.product(22), note: '4 人空間、防水 3000 mm' },
      { type: 'product', product_id: IDS.product(23), note: '40L、背負系統可調' },
      { type: 'h2', text: '舒適加分' },
      { type: 'product', product_id: IDS.product(21), note: '免插電的隨身咖啡機' },
      { type: 'tip', text: '出發前查看營地規定與天氣；本站不提供安全或氣象建議。' },
    ] },
  { n: 4, tenant: 'official', slug: 'desk-setup-upgrade', status: 'draft', category: 'gaming', art: 'keyboard', accent: '#6D4C41', published_at: '2026-11-28T00:00:00Z',
    title: '高效率桌面配置：鍵盤、手把、檯燈一次升級（草稿）',
    excerpt: '草稿，尚未送審。',
    source_refs: NOTE_REFS,
    blocks: [{ type: 'p', text: '這是一篇草稿，用來示範內容在送審前不會公開。' }] },
  { n: 5, tenant: 'creatorB', slug: 'student-laptop-picks', status: 'published', category: 'laptop', art: 'laptop', accent: '#2E7D6B', published_at: '2026-11-25T02:00:00Z',
    title: '學生筆電怎麼挑：我的預算清單（合成）',
    excerpt: '創作者 B 的個人選物：預算內兼顧螢幕與續航。已發布在創作者站，但未進入官方推薦。',
    source_refs: [{ label: '創作者 B 自行整理（合成）' }],
    blocks: [
      { type: 'p', text: '這篇由創作者 B 撰寫並發布在自己的品牌站。它是公開文章，但沒有經過官方推薦審核，所以不會出現在官方 Discover 的選購指南列表。' },
      { type: 'product', product_id: IDS.product(10), note: '15.6 吋、預算友善' },
    ] },
  { n: 6, tenant: 'creatorB', slug: 'editing-laptop-notes', status: 'published', category: 'laptop', art: 'laptop', accent: '#8E6BBF', published_at: '2026-11-27T02:00:00Z',
    title: '剪片筆電的三個取捨（創作者 B，合成）',
    excerpt: '大螢幕、電池與重量怎麼平衡？經官方推薦審核後收錄，保留原作者署名與連結。',
    source_refs: [{ label: '創作者 B 自行整理（合成）' }],
    feature: 'featured',
    blocks: [
      { type: 'p', text: '剪片時最常卡住的不是處理器，而是螢幕太小和電池撐不久。我的取捨是：螢幕至少 16 吋、電池 90Wh 以上，重量可以接受到 2 公斤。' },
      { type: 'product', product_id: IDS.product(2), note: '16 吋、90 Wh' },
      { type: 'tip', text: '這篇通過官方推薦審核，所以出現在官方選購指南；購買連結仍使用創作者 B 自己的聯盟連結。' },
    ] },
];

interface PromoSeed {
  n: number; offer: number; kind: 'price_drop' | 'coupon' | 'card_rebate' | 'bundle' | 'event'; title: string; description?: string;
  code?: string; was?: number; off?: number; pct?: number; starts: string; ends: string; terms?: string; status?: 'active' | 'withdrawn';
}
/** Fixed dates around 2026-11-29 (Black Friday / Cyber Monday / 雙12). Tests pass an explicit "now". */
export const PROMOS: PromoSeed[] = [
  { n: 1, offer: 101, kind: 'price_drop', title: '黑五限時降價', was: 49900, starts: '2026-11-27T00:00:00+08:00', ends: '2026-12-01T23:59:59+08:00', terms: '數量有限，售完為止（合成）' },
  { n: 2, offer: 102, kind: 'card_rebate', title: '指定信用卡回饋 8%', pct: 8, starts: '2026-11-01T00:00:00+08:00', ends: '2026-12-31T23:59:59+08:00', terms: '回饋上限與適用卡別依商城公告（合成）' },
  { n: 3, offer: 120, kind: 'coupon', title: '降噪耳機折價券', code: 'QUIET500', off: 500, starts: '2026-11-25T00:00:00+08:00', ends: '2026-12-02T23:59:59+08:00', terms: '滿 NT$10,000 可用，每帳號限用一次（合成）' },
  { n: 4, offer: 125, kind: 'event', title: 'Cyber Monday 相機節', description: '指定相機機身加贈記憶卡（合成）', starts: '2026-11-30T00:00:00+08:00', ends: '2026-12-03T23:59:59+08:00' },
  { n: 5, offer: 106, kind: 'price_drop', title: 'OLED 筆電週末特價', was: 42900, starts: '2026-11-28T00:00:00+08:00', ends: '2026-11-30T23:59:59+08:00' },
  { n: 6, offer: 137, kind: 'coupon', title: '露營咖啡季', code: 'CAMP200', off: 200, starts: '2026-11-20T00:00:00+08:00', ends: '2026-12-15T23:59:59+08:00', terms: '限指定商品（合成）' },
  { n: 7, offer: 139, kind: 'price_drop', title: '帳篷雙12預熱', was: 10980, starts: '2026-12-01T00:00:00+08:00', ends: '2026-12-12T23:59:59+08:00' },
  { n: 8, offer: 151, kind: 'bundle', title: '處理器＋主機板組合優惠', description: '同時購買指定主機板折 NT$800（合成）', off: 800, starts: '2026-11-15T00:00:00+08:00', ends: '2026-12-20T23:59:59+08:00' },
  { n: 9, offer: 161, kind: 'price_drop', title: 'DDR5 記憶體降價', was: 3790, starts: '2026-11-22T00:00:00+08:00', ends: '2026-12-06T23:59:59+08:00' },
  { n: 10, offer: 129, kind: 'card_rebate', title: '行動支付回饋 5%', pct: 5, starts: '2026-11-10T00:00:00+08:00', ends: '2026-12-10T23:59:59+08:00' },
  { n: 11, offer: 133, kind: 'price_drop', title: '雙11 檯燈特價（已結束）', was: 2390, starts: '2026-11-01T00:00:00+08:00', ends: '2026-11-12T23:59:59+08:00' },
  { n: 12, offer: 147, kind: 'coupon', title: '外套折價券（商城已撤回）', code: 'SHELL300', off: 300, starts: '2026-11-20T00:00:00+08:00', ends: '2026-12-31T23:59:59+08:00', status: 'withdrawn' },
];

const HEADER = 'record_type,external_id,ref_external_id,metric_type,occurred_at,sub_id,order_amount,commission,currency,status,reason';

/** Synthetic provider report #1 for the official tenant (mock-network CSV v1). */
export const SAMPLE_REPORT_OFFICIAL_1 = [
  HEADER,
  `transaction,TX-1001,,sale,2026-11-20T10:00:00Z,${IDS.link(1)},32900,987,TWD,confirmed,`,
  `transaction,TX-1002,,sale,2026-11-21T11:30:00Z,${IDS.link(4)},52900,1587,TWD,confirmed,`,
  `transaction,TX-1003,,sale,2026-11-22T09:15:00Z,${IDS.link(8)},18990,569.70,TWD,pending,`,
  `transaction,TX-1004,,sale,2026-11-23T14:00:00Z,,2990,89,TWD,confirmed,`,
  `transaction,TX-1005,,sale,2026-11-24T16:45:00Z,legacy-sub-xyz,15490,464,TWD,confirmed,`,
  `adjustment,ADJ-2001,TX-1002,,2026-11-26T08:00:00Z,,,-1587,TWD,,return_refund`,
].join('\n');

/** Report #2: TX-1003 pending→confirmed, one new sale, and a repeated row that must not double count. */
export const SAMPLE_REPORT_OFFICIAL_2 = [
  HEADER,
  `transaction,TX-1001,,sale,2026-11-20T10:00:00Z,${IDS.link(1)},32900,987,TWD,confirmed,`,
  `transaction,TX-1003,,sale,2026-11-22T09:15:00Z,${IDS.link(8)},18990,569.70,TWD,confirmed,`,
  `transaction,TX-1006,,sale,2026-11-27T20:10:00Z,${IDS.link(10)},2990,89.70,TWD,confirmed,`,
].join('\n');

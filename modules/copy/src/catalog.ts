/**
 * Copy Studio constants that are safe in the browser (no DB, no zod): kinds, platforms, templates, AI operations.
 * Platforms here are only output formats; nothing is posted anywhere from Copy Studio (publishing goes through Studio).
 */
export const COPY_KINDS = {
  product: '商品推薦文案', blog: '部落格文章', social: '社群貼文', video: '短影音腳本', ad: '廣告文案', newsletter: '電子報',
} as const;
export type CopyKind = keyof typeof COPY_KINDS;

export interface Platform { label: string; style: string; max: number; hashtags: number; kind: CopyKind }
export const PLATFORMS = {
  facebook: { label: 'Facebook', style: '社群推薦長文', max: 2000, hashtags: 3, kind: 'social' },
  instagram: { label: 'Instagram', style: '圖文及 Hashtag', max: 2200, hashtags: 10, kind: 'social' },
  threads: { label: 'Threads', style: '話題互動短文', max: 500, hashtags: 1, kind: 'social' },
  xiaohongshu: { label: '小紅書', style: '好物種草筆記', max: 1000, hashtags: 8, kind: 'social' },
  douyin: { label: '抖音', style: '短影音口播', max: 600, hashtags: 5, kind: 'video' },
  tiktok: { label: 'TikTok', style: '短影音腳本', max: 600, hashtags: 5, kind: 'video' },
  youtube: { label: 'YouTube', style: '影片腳本及描述', max: 5000, hashtags: 3, kind: 'video' },
  pinterest: { label: 'Pinterest', style: '視覺導購文案', max: 500, hashtags: 5, kind: 'social' },
  blog: { label: 'Blog', style: 'SEO 完整文章', max: 20000, hashtags: 0, kind: 'blog' },
  line: { label: 'LINE', style: '活動推播', max: 500, hashtags: 0, kind: 'social' },
  x: { label: 'X', style: '精簡話題貼文', max: 280, hashtags: 2, kind: 'social' },
  email: { label: 'Email', style: '行銷電子報', max: 8000, hashtags: 0, kind: 'newsletter' },
} as const satisfies Record<string, Platform>;
export type PlatformId = keyof typeof PLATFORMS;

/** tier: 1 basic (Free), 2 advanced (Plus), 3 full (Pro / Business) — gated by the `copy.templates_tier` entitlement. */
export interface CopyTemplate { id: string; kind: CopyKind; tier: 1 | 2 | 3; label: string; sections: string[] }
export const TEMPLATES: CopyTemplate[] = [
  { id: 'product-basic', kind: 'product', tier: 1, label: '單品推薦', sections: ['先說結論', '適合誰、不適合誰', '規格重點（附來源）', '價格與總成本（附日期）', '取捨', '合作揭露'] },
  { id: 'product-compare', kind: 'product', tier: 2, label: '多款比較', sections: ['比較對象與條件', '規格差異（附來源）', '各自適合的人', '怎麼選', '合作揭露'] },
  { id: 'blog-basic', kind: 'blog', tier: 1, label: '一般文章', sections: ['重點摘要', '背景', '方法與步驟', '常見問題', '結論'] },
  { id: 'blog-guide', kind: 'blog', tier: 2, label: '選購指南（SEO／GEO／AEO）', sections: ['一句話答案', '挑選標準', '推薦清單（依需求，不依佣金）', '常見問題', '資料來源'] },
  { id: 'social-basic', kind: 'social', tier: 1, label: '社群貼文', sections: ['開場一句', '重點', '行動呼籲', '合作揭露'] },
  { id: 'video-short', kind: 'video', tier: 1, label: '短影音（60 秒內）', sections: ['開場 3 秒', '分鏡 1', '分鏡 2', '分鏡 3', '結尾行動呼籲', '字幕重點'] },
  { id: 'video-long', kind: 'video', tier: 2, label: '長影音腳本', sections: ['開場', '章節一', '章節二', '章節三', '總結與行動呼籲', '影片描述與章節時間'] },
  { id: 'ad-basic', kind: 'ad', tier: 1, label: '廣告文案', sections: ['標題', '主文案', '行動呼籲', '廣告揭露'] },
  { id: 'ad-variants', kind: 'ad', tier: 3, label: '多版本廣告（A/B 用）', sections: ['版本 A', '版本 B', '版本 C', '投放備註'] },
  { id: 'newsletter-basic', kind: 'newsletter', tier: 1, label: '電子報', sections: ['主旨', '開場', '本期重點', '行動呼籲', '退訂說明'] },
];

/** AI operations. Rule-based versions are free and offline; with a gateway key the model is used and points are counted. */
export const AI_OPS = {
  generate: { label: 'AI 文案生成', mode: 'replace' },
  ideas: { label: 'AI 靈感發想', mode: 'suggest' },
  outline: { label: 'AI 大綱', mode: 'replace' },
  continue: { label: 'AI 續寫', mode: 'append' },
  rewrite: { label: 'AI 改寫（品牌語氣）', mode: 'replace' },
  expand: { label: 'AI 擴寫', mode: 'replace' },
  shorten: { label: 'AI 縮寫', mode: 'replace' },
  titles: { label: 'AI 標題', mode: 'suggest' },
  hashtags: { label: 'AI Hashtag', mode: 'suggest' },
  cta: { label: 'AI CTA', mode: 'suggest' },
  tone: { label: 'AI 語氣調整', mode: 'replace' },
  convert: { label: '多平台轉換', mode: 'replace' },
} as const;
export type AiOp = keyof typeof AI_OPS;
export const TONES = { professional: '專業', humorous: '幽默', casual: '生活化', premium: '精品風' } as const;
export type Tone = keyof typeof TONES;

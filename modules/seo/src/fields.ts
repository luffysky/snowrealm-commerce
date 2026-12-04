import { z } from 'zod';

export const RESOURCE_TYPES = ['home', 'journal', 'category', 'product', 'article'] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

export const KeyFact = z.object({ text: z.string().trim().min(2).max(160), source: z.string().trim().max(80).optional() });
export const Faq = z.object({ q: z.string().trim().min(4).max(120), a: z.string().trim().min(4).max(500) });

/** Hard limits (validation). Recommended ranges live in `checkSeo`. */
export const SeoFields = z.object({
  meta_title: z.string().trim().max(70),
  meta_description: z.string().trim().max(200),
  canonical_path: z.string().trim().regex(/^\/[^\s<>"']*$/, 'canonical 必須是站內路徑，例如 /products/…').max(300).nullable().or(z.literal('').transform(() => null)),
  noindex: z.boolean(),
  /** GEO/AEO: a direct, quotable answer shown on the page as 「重點摘要」 */
  answer_summary: z.string().trim().max(400),
  /** GEO: short verifiable facts with their source */
  key_facts: z.array(KeyFact).max(10),
  /** AEO: visible FAQ + FAQPage structured data */
  faqs: z.array(Faq).max(10),
});
export type SeoFields = z.infer<typeof SeoFields>;

export const EMPTY_FIELDS: SeoFields = {
  meta_title: '', meta_description: '', canonical_path: null, noindex: false, answer_summary: '', key_facts: [], faqs: [],
};

export interface Check { id: string; group: 'SEO' | 'GEO' | 'AEO'; level: 'ok' | 'warn' | 'error'; message: string }

/** Display width: CJK counts as 2 (≈ how search results truncate). */
export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += /[⺀-鿿豈-﫿＀-￯]/.test(ch) ? 2 : 1;
  return w;
}

export function checkSeo(f: SeoFields): Check[] {
  const out: Check[] = [];
  const tw = displayWidth(f.meta_title);
  const dw = displayWidth(f.meta_description);
  out.push(!f.meta_title ? { id: 'title', group: 'SEO', level: 'warn', message: '未填標題，將使用頁面預設標題' }
    : tw > 64 ? { id: 'title', group: 'SEO', level: 'warn', message: `標題約 ${tw} 字寬，搜尋結果可能被截斷（建議 ≤ 60）` }
    : tw < 20 ? { id: 'title', group: 'SEO', level: 'warn', message: '標題偏短，建議包含品項與用途關鍵字' }
    : { id: 'title', group: 'SEO', level: 'ok', message: `標題長度適中（約 ${tw} 字寬）` });
  out.push(!f.meta_description ? { id: 'desc', group: 'SEO', level: 'warn', message: '未填描述，將使用頁面預設描述' }
    : dw > 165 ? { id: 'desc', group: 'SEO', level: 'warn', message: `描述約 ${dw} 字寬，可能被截斷（建議 80–160）` }
    : dw < 70 ? { id: 'desc', group: 'SEO', level: 'warn', message: '描述偏短，建議說明比價、規格與總成本等重點' }
    : { id: 'desc', group: 'SEO', level: 'ok', message: '描述長度適中' });
  out.push(f.noindex ? { id: 'index', group: 'SEO', level: 'warn', message: '已設定 noindex：搜尋引擎不會收錄此頁' }
    : { id: 'index', group: 'SEO', level: 'ok', message: '允許收錄（實際仍受全站 SITE_INDEXABLE 控制）' });
  out.push(f.canonical_path ? { id: 'canonical', group: 'SEO', level: 'ok', message: `canonical：${f.canonical_path}` }
    : { id: 'canonical', group: 'SEO', level: 'ok', message: 'canonical 使用頁面預設網址' });
  const sw = displayWidth(f.answer_summary);
  out.push(!f.answer_summary ? { id: 'summary', group: 'GEO', level: 'warn', message: '沒有重點摘要：AI 搜尋較難引用一段完整答案' }
    : sw < 60 ? { id: 'summary', group: 'GEO', level: 'warn', message: '重點摘要偏短，建議 2–3 句直接回答「這是什麼、多少錢、適合誰」' }
    : { id: 'summary', group: 'GEO', level: 'ok', message: '重點摘要可被直接引用' });
  out.push(f.key_facts.length >= 3 ? { id: 'facts', group: 'GEO', level: 'ok', message: `${f.key_facts.length} 條可驗證重點` }
    : { id: 'facts', group: 'GEO', level: 'warn', message: '建議至少 3 條附來源的重點事實' });
  const noSource = f.key_facts.filter((k) => !k.source).length;
  if (noSource) out.push({ id: 'facts-src', group: 'GEO', level: 'warn', message: `${noSource} 條重點沒有標示來源` });
  out.push(f.faqs.length >= 2 ? { id: 'faq', group: 'AEO', level: 'ok', message: `${f.faqs.length} 組問答（會輸出 FAQPage 結構化資料）` }
    : { id: 'faq', group: 'AEO', level: 'warn', message: '建議至少 2 組常見問答，回答使用者會直接問的問題' });
  const longA = f.faqs.filter((x) => displayWidth(x.a) > 600).length;
  if (longA) out.push({ id: 'faq-len', group: 'AEO', level: 'warn', message: `${longA} 則回答太長；答案引擎偏好開頭就給結論的短答` });
  return out;
}

export function score(checks: Check[]): number {
  if (!checks.length) return 0;
  return Math.round((checks.filter((c) => c.level === 'ok').length / checks.length) * 100);
}

/** Read-only draft guidance. Headings and author-entered source labels are not verified facts. */
export function checkCopyDraftSeo(title: string, body: string): Check[] {
  const lines = body.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const prose = lines.filter(s => !/^(#|[-*>]|\[\[|\?\?)/.test(s));
  const fields: SeoFields = { ...EMPTY_FIELDS, meta_title: title.trim(), answer_summary: prose[0] ?? '' };
  const checks = checkSeo(fields).filter(c => ['title', 'summary'].includes(c.id));
  const headings = lines.filter(s => /^#{2,3}\s+\S/.test(s));
  const questions = headings.filter(s => /[?？]$/.test(s) && lines[lines.indexOf(s)+1] && !/^#/.test(lines[lines.indexOf(s)+1]!));
  const sources = lines.filter(s => /(?:來源|资料来源|資料來源|来源|Source)\s*[:：]\s*\S/i.test(s) || /^https:\/\/\S+$/.test(s));
  checks.push(
    { id: 'desc', group: 'SEO', level: 'warn', message: '草稿尚未設定獨立 Meta description，發布前請至 SEO 編輯台設定。' },
    { id: 'structure', group: 'SEO', level: headings.length >= 2 ? 'ok' : 'warn', message: headings.length >= 2 ? '具有至少兩個 Markdown 小標' : '建議使用至少兩個 Markdown 小標組織內容' },
    { id: 'facts', group: 'GEO', level: 'warn', message: sources.length ? '草稿含來源標示，仍需人工核對事實、授權及有效日期' : '請為可查證的事實補上來源；草稿文字不等於證據' },
    { id: 'faq', group: 'AEO', level: questions.length >= 2 ? 'ok' : 'warn', message: questions.length >= 2 ? '具有至少兩組問答形式；發布前仍需確認答案' : '建議加入至少兩個有直接回答的問題小標' }
  );
  return checks;
}

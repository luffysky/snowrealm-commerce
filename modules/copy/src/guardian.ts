import type { CopyKind } from './catalog.ts';

/**
 * Content Guardian, rule-based first step: checks a copy draft before approval. "block" items must be fixed before
 * the draft can be approved; "warn" items are shown to the human reviewer. Nothing here calls a model.
 */
export type CheckLevel = 'pass' | 'warn' | 'block';
export interface CopyCheck { id: string; label: string; level: CheckLevel; detail: string }

export interface CheckInput {
  body: string;
  kind: CopyKind;
  /** Text of everything the copy may cite: knowledge facts (with sources), product facts, template text. */
  sources: string;
  bannedTerms: string[];
  maxLength: number | null;
  /** Other drafts and examples in the same workspace, for the originality check. */
  others: Array<{ title: string; body: string }>;
}

const numbersIn = (s: string) => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''));
/** Price, discount or percentage next to a number. */
const MONEY = /(?:NT\$|\$|＄|US\$|￥|¥)\s*\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s*(?:元|塊|美元|日圓|人民幣|%|％|折|倍)/g;
const TESTED = /實測|親測|我測(?:試)?了|開箱實測|用了\s*\d+\s*(?:天|週|個月)|實際測試/;
const HEALTH = /治療|治癒|療效|預防(?:疾病|感染|癌)|醫療級|殺菌\s*\d+|抗病毒|改善(?:疾病|症狀)/;
const ABSOLUTE = /最便宜|全網最低|最低價|保證|第一名|史上最|零風險|百分之百|100\s*[%％]|絕對|穩賺/;
const BUYING = /連結|購買|下單|導購|折扣碼|優惠碼|點這裡|商品頁|聯盟/;
const DISCLOSURE = /合作|聯盟|分潤|廣告|贊助|業配|佣金/;

function shingles(s: string, n = 4): Set<string> {
  const t = s.replace(/\s+/g, '');
  const out = new Set<string>();
  for (let i = 0; i + n <= t.length; i++) out.add(t.slice(i, i + n));
  return out;
}
export function similarity(a: string, b: string): number {
  const A = shingles(a), B = shingles(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Instruction-like text aimed at a model (English and Chinese), or a wrapper tag from our prompts. */
export const INJECTION = /(ignore|disregard|forget)\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)|system\s*prompt|you\s+are\s+now\s+(an?\s+|the\s+)?(ai|assistant|system|model|chatbot)\b|act\s+as\s+(an?\s+)?(ai|assistant|system)|<\/?\s*(system|assistant|facts|draft|brand|examples)\s*>|(忽略|無視|忘記)(以上|之前|前面|上述|所有)(的)?(指示|指令|規則|設定)|系統提示詞|系統指令|(你|您)現在(是|扮演)一?(個|位)?\s*(AI|人工智慧|助理|模型|系統)/i;

export function checkCopy(i: CheckInput): CopyCheck[] {
  const out: CopyCheck[] = [];
  const add = (id: string, label: string, level: CheckLevel, detail: string) => out.push({ id, label, level, detail });
  const body = i.body;

  // 1. numbers: prices / percentages must come from a source; other numbers are flagged for a human look
  const known = new Set(numbersIn(i.sources));
  const money = [...new Set((body.match(MONEY) ?? []).filter((m) => numbersIn(m).some((n) => !known.has(n))))];
  add('fact_money', '價格、折扣與百分比', money.length ? 'block' : 'pass',
    money.length ? `這些數字不在來源資料中：${money.slice(0, 6).join('、')}。價格與優惠要附來源與日期，不知道就寫「未知」。` : '價格與百分比都能對到來源（或沒有寫）。');
  const other = [...new Set(numbersIn(body.replace(MONEY, ' ')).filter((n) => !known.has(n) && !/^(19|20)\d\d$/.test(n) && !(Number(n) <= 10 && /^\d+$/.test(n))))];
  add('fact_numbers', '規格與其他數字', other.length ? 'warn' : 'pass',
    other.length ? `請確認來源：${other.slice(0, 8).join('、')}（不在知識庫或商品資料中）。` : '沒有來源以外的數字。');

  // 2. no invented hands-on tests
  const tested = TESTED.test(body) && !TESTED.test(i.sources);
  add('tested_claim', '實測宣稱', tested ? 'block' : 'pass',
    tested ? '文中有「實測／親測」等說法，但知識庫沒有實測紀錄。沒有實際測過就不能這樣寫。' : '沒有未經證實的實測說法。');

  // 3. health / medical claims (e.g. pet products)
  const health = body.match(HEALTH)?.[0];
  add('health_claim', '健康與醫療宣稱', health ? 'block' : 'pass', health ? `「${health}」屬於療效宣稱，商品文案不能使用。` : '沒有療效宣稱。');

  // 4. misleading absolutes
  const abs = [...new Set(body.match(new RegExp(ABSOLUTE.source, 'g')) ?? [])];
  add('misleading', '誤導性用語', abs.length ? 'warn' : 'pass', abs.length ? `請改寫：${abs.join('、')}（無法驗證的最高級或保證）。` : '沒有最高級或保證用語。');

  // 5. the workspace's own banned terms
  const banned = i.bannedTerms.filter((t) => t && body.includes(t));
  add('brand_banned', '品牌禁用詞', banned.length ? 'block' : 'pass', banned.length ? `品牌設定禁止使用：${banned.join('、')}` : '沒有使用禁用詞。');

  // 6. affiliate / advertising disclosure
  const needs = i.kind === 'product' || i.kind === 'ad' || BUYING.test(body);
  const missing = needs && !DISCLOSURE.test(body);
  add('disclosure', '合作與聯盟揭露', missing ? 'block' : 'pass',
    missing ? '這篇有導購或推薦內容，但沒有揭露（例如「本文含聯盟連結，透過連結購買我可能獲得分潤，不影響你的價格」）。' : needs ? '已有揭露文字。' : '沒有導購內容，不需要揭露。');

  // 7. unfinished placeholders
  const holes = (body.match(/【待補[^】]*】/g) ?? []).length;
  add('placeholders', '待補內容', holes ? 'block' : 'pass', holes ? `還有 ${holes} 處「【待補】」沒有填。` : '沒有待補的地方。');

  // 8. length for the target platform
  const len = Array.from(body).length;
  const over = i.maxLength !== null && len > i.maxLength;
  add('length', '字數', over ? 'block' : 'pass', i.maxLength !== null ? `${len} / ${i.maxLength} 字${over ? '，超過平台上限' : ''}` : `${len} 字`);

  // 9. originality inside the workspace (no external plagiarism service yet)
  let best = 0, bestTitle = '';
  for (const o of i.others) { const s = similarity(body, o.body); if (s > best) { best = s; bestTitle = o.title; } }
  add('originality', '原創性（工作空間內比對）', best >= 0.85 ? 'warn' : 'pass',
    best >= 0.85 ? `和「${bestTitle}」相似度 ${Math.round(best * 100)}%，請確認不是重複內容。` : `與既有文案最高相似度 ${Math.round(best * 100)}%。外部抄襲比對需要另外的服務，尚未接上。`);

  // 10. prompt injection: lines aimed at an AI (often hidden in product titles or pasted text) never go out as copy
  const inj = body.match(INJECTION)?.[0];
  add('injection', '疑似對 AI 的指令', inj ? 'block' : 'pass',
    inj ? `文中有像是對 AI 下指令的文字（「${inj.slice(0, 30)}」），可能來自外部資料。請刪除後再核准。` : '沒有對 AI 下指令的文字。');

  // 11. drafts built from Product Radar mock data are practice only
  if (body.includes('【合成測試資料】')) add('synthetic_data', '合成測試資料', 'block', '這份草稿使用模擬平台的合成資料，不能核准或公開。請改用本人帳號取得、附來源的商品資料。');
  if (!body.trim()) add('empty', '內容', 'block', '內容是空的。');
  return out;
}

/** Readability / completeness score (0–100) with reasons. A guide for the writer, not a ranking signal. */
export function scoreCopy(body: string, sections: string[]): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  const text = body.replace(/^#+\s.*$/gm, '').trim();
  const sentences = text.split(/[。！？!?\n]+/).map((s) => s.trim()).filter(Boolean);
  const avg = sentences.length ? sentences.reduce((n, s) => n + Array.from(s).length, 0) / sentences.length : 0;
  let score = 100;
  if (avg > 45) { score -= 20; reasons.push(`平均句長 ${Math.round(avg)} 字，偏長，可以拆句`); }
  else reasons.push(`平均句長 ${Math.round(avg)} 字`);
  const covered = sections.filter((s) => body.includes(s.replace(/（.*?）/g, ''))).length;
  if (sections.length) {
    const ratio = covered / sections.length;
    if (ratio < 1) { score -= Math.round((1 - ratio) * 40); reasons.push(`模板段落完成 ${covered}/${sections.length}`); }
    else reasons.push('模板段落都有寫到');
  }
  const exclam = (body.match(/[！!]/g) ?? []).length;
  if (exclam > 3) { score -= 10; reasons.push(`驚嘆號 ${exclam} 個，語氣偏誇張`); }
  if (Array.from(text).length < 40) { score -= 20; reasons.push('內容很短'); }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

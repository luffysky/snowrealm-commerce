/**
 * Opportunity score, rubric pr-score-v1 (Addendum V1.2.1 §9). Creator-internal only: buyer-facing ordering never reads it.
 * Weights: demand 25, conversion potential 20, commission yield 20, content value 15, competition 10, credibility 10.
 * Every factor is 0–100 or null (unknown — never treated as 0). coverage = sum of the weights that are known; below 60
 * there is no headline score, only "research candidate". The known factors are re-normalised to their own weights.
 */
export const RUBRIC_VERSION = 'pr-score-v1';
export const WEIGHTS = { demand: 25, conversion: 20, commission: 20, content: 15, competition: 10, credibility: 10 } as const;
export type Factor = keyof typeof WEIGHTS;
export const FACTOR_LABEL: Record<Factor, string> = { demand: '需求', conversion: '成交潛力', commission: '佣金收益', content: '內容價值', competition: '競爭程度', credibility: '可信度' };
export const MIN_COVERAGE = 60;

export interface ScoreInput {
  price_minor: bigint | null; currency: string | null; price_observed_at: string | null; stock_status: string;
  commission_rate: number | null; commission_verified: boolean; source_url: string | null; synthetic: boolean; rights: string;
  content_angles: number | null; manual: { demand?: number; competition?: number };
}
export interface FactorResult { value: number | null; why: string }
export interface ScoreResult { factors: Record<Factor, FactorResult>; coverage: number; score: number | null; reason: string }

const DAY = 86_400_000;
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function scoreOffer(i: ScoreInput, now = new Date()): ScoreResult {
  const age = i.price_observed_at ? (now.getTime() - new Date(i.price_observed_at).getTime()) / DAY : null;
  const f = {} as Record<Factor, FactorResult>;
  f.demand = i.manual.demand !== undefined ? { value: clamp(i.manual.demand), why: '本人提供（附證據）' } : { value: null, why: '沒有可用的需求資料（可自行填入並附證據）' };
  if (i.price_minor === null || i.stock_status === 'unknown') f.conversion = { value: null, why: '價格或庫存未知' };
  else {
    let v = i.stock_status === 'in_stock' ? 60 : 10;
    if (age !== null && age <= 7) v += 20;
    f.conversion = { value: clamp(v), why: `${i.stock_status === 'in_stock' ? '有庫存' : '缺貨'}${age !== null && age <= 7 ? '、價格 7 天內觀測' : '、價格超過 7 天'}` };
  }
  if (i.commission_rate === null || i.price_minor === null) f.commission = { value: null, why: '佣金率或價格未知' };
  else if (!i.commission_verified) f.commission = { value: null, why: '佣金未經平台驗證；上限、退佣、平台費未知，不估算' };
  else if (i.currency !== 'TWD') f.commission = { value: null, why: '非新台幣，尚無帶日期的匯率，不估算' };
  else {
    const perSale = (Number(i.price_minor) / 100) * i.commission_rate; // TWD has 2 minor digits
    f.commission = { value: clamp(perSale / 5), why: `每筆約 NT$${Math.round(perSale)}（NT$500 以上為滿分）` };
  }
  f.content = i.content_angles === null ? { value: null, why: '沒有對應的選品候選' } : { value: clamp(50 + 15 * i.content_angles), why: `候選有 ${i.content_angles} 個內容方向` };
  f.competition = i.manual.competition !== undefined
    ? { value: clamp(100 - i.manual.competition), why: `本人提供：競爭程度 ${i.manual.competition}（越激烈分數越低）` }
    : { value: null, why: '沒有可用的競爭資料（可自行填入並附證據）' };
  let cred = 0;
  const notes: string[] = [];
  if (i.source_url) { cred += 40; notes.push('有來源網址'); }
  if (age !== null && age <= 30) { cred += 30; notes.push('價格 30 天內'); }
  if (i.rights === 'licensed' || i.rights === 'user_provided') { cred += 30; notes.push(i.rights === 'licensed' ? '已授權資料' : '本人匯入'); }
  if (i.synthetic) { cred = Math.min(cred, 20); notes.push('合成測試資料'); }
  f.credibility = { value: clamp(cred), why: notes.join('、') || '沒有來源與時間' };

  const all = Object.keys(WEIGHTS) as Factor[];
  const known = all.filter((k) => f[k].value !== null);
  const coverage = known.reduce((s, k) => s + WEIGHTS[k], 0);
  const score = coverage >= MIN_COVERAGE ? Math.round((known.reduce((s, k) => s + WEIGHTS[k] * f[k].value!, 0) / coverage) * 10) / 10 : null;
  const reason = score === null
    ? `研究候選：已知資料只占 ${coverage}%（需要 ${MIN_COVERAGE}%），缺 ${all.filter((k) => f[k].value === null).map((k) => FACTOR_LABEL[k]).join('、')}`
    : `依 ${coverage}% 已知資料計算：${known.map((k) => `${FACTOR_LABEL[k]} ${f[k].value}`).join('、')}`;
  return { factors: f, coverage, score, reason };
}

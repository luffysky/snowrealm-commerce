import { parseBudget } from '@sr/tools';

/**
 * Rule-based query planner (PR-007, first step): turns one sentence into a structured search the member can check
 * before it runs. No model, no network; anything it cannot read stays unset rather than guessed.
 */
export interface QueryPlan { keywords: string; market: 'TW' | 'CN' | 'GLOBAL'; minCommissionRate: number | null; maxPrice: number | null; notes: string[] }

const RATE = /佣金\s*(\d+(?:\.\d+)?)\s*[%％]\s*(?:以上)?|(\d+(?:\.\d+)?)\s*[%％]\s*(?:以上)?\s*(?:的)?\s*佣金/;

export function planQuery(text: string): QueryPlan {
  const t = String(text ?? '').normalize('NFKC').slice(0, 300);
  const notes: string[] = [];
  const market = /大陸|中國|淘寶|京東|拼多多|抖音/.test(t) ? 'CN' : /國際|美國|海外|amazon|awin/i.test(t) ? 'GLOBAL' : 'TW';
  notes.push(`市場：${market === 'TW' ? '台灣' : market === 'CN' ? '中國大陸' : '國際'}${market === 'TW' && !/台灣/.test(t) ? '（未指定，預設台灣）' : ''}`);
  const cm = RATE.exec(t);
  const minCommissionRate = cm ? Math.min(1, Number(cm[1] ?? cm[2]) / 100) : null;
  if (minCommissionRate !== null) notes.push(`佣金率至少 ${Math.round(minCommissionRate * 1000) / 10}%（佣金未知的也會列出，另外標示）`);
  const withoutRate = t.replace(new RegExp(RATE.source, 'g'), ' ');
  const maxPrice = parseBudget(withoutRate).max;
  if (maxPrice !== null) notes.push(`預算 NT$${maxPrice.toLocaleString('en-US')} 以內（價格未知的也會列出，另外標示）`);
  const keywords = withoutRate
    .replace(/幫我|請|找一下|找|搜尋|推薦|一些|有沒有|想要|我想|給我/g, ' ')
    .replace(/(?:NT\$|\$)?\s*\d[\d,.]*\s*(?:萬|千|k|w|元|塊)?\s*(?:以內|以下|左右|上下|到|-|~|至)?/gi, ' ')
    .replace(/預算|價格|價位|大陸|中國|台灣|國際|海外|市場|平台|以內|以下/g, ' ')
    .split(/[\s,，、。！？!?;；]+|的/).map((w) => w.trim()).filter((w) => w.length >= 2).slice(0, 5).join(' ');
  if (!keywords) notes.push('看不出要找的商品，請補上商品或類別');
  return { keywords, market, minCommissionRate, maxPrice, notes };
}

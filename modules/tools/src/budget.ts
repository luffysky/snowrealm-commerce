import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';
import { totalCost } from './index.ts';

/**
 * T02 預算計算 (SPEC §06): budget + needs → several configurations.
 * Totals use the *known* total cost of each item's cheapest valid offer (price + source-stated
 * shipping/tax/discounts). Unknown fees are listed, never counted as zero. Over-budget is explicit.
 */
export const BUDGET_RULE_VERSION = 'budget-2026.11.0';

export interface BudgetInput { budget_minor: bigint; currency: string; market: string; items: Array<{ category: string; quantity: number }> }

interface Candidate {
  product_id: string; name: string; offer_id: string; merchant_name: string; unit_minor: bigint; unknown: string[];
}
export interface PlanLine { category: string; category_name: string; product_id: string; name: string; merchant_name: string; quantity: number;
  unit_known_minor: string; line_known_minor: string; unknown_fees: string[] }
export interface Plan { key: 'save' | 'balanced' | 'premium'; label: string; lines: PlanLine[]; known_total_minor: string;
  within_budget: boolean; over_by_minor: string; remaining_minor: string; unknown_fee_items: number }
export interface BudgetResult { plans: Plan[]; unavailable: string[]; currency: string; budget_minor: string; rule_version: string; notes: string[] }

export async function planBudget(q: Queryable, input: BudgetInput): Promise<BudgetResult> {
  if (input.items.length < 1 || input.items.length > 6) throw new ProblemError('bad_request', '請選擇 1–6 個品項');
  if (input.budget_minor <= 0n) throw new ProblemError('bad_request', '預算必須大於 0');
  const cats = [...new Map(input.items.map((i) => [i.category, i])).values()];

  const byCat = new Map<string, { name: string; quantity: number; candidates: Candidate[] }>();
  const unavailable: string[] = [];
  for (const it of cats) {
    const c = (await q.query<{ name: string }>(`select name from categories where slug = $1`, [it.category])).rows[0];
    if (!c) throw new ProblemError('not_found', `unknown category ${it.category}`);
    const offers = (await q.query<{ product_id: string; name: string; offer_id: string; merchant_name: string; currency: string }>(
      `select distinct on (p.id) p.id as product_id, p.name, o.id as offer_id, o.merchant_name, o.currency
         from products p join categories cat on cat.id = p.category_id join product_variants v on v.product_id = p.id
         join offers o on o.variant_id = v.id
        where cat.slug = $1 and p.status = 'published' and o.market_id = $2 and o.valid_until > now()
        order by p.id, o.price_minor`, [it.category, input.market])).rows.filter((o) => o.currency === input.currency);
    if (!offers.length) { unavailable.push(c.name); continue; }
    const tc = await totalCost(q, { offer_ids: offers.map((o) => o.offer_id), market: input.market });
    const candidates = offers.map((o) => {
      const line = tc.lines.find((l) => l.offer_id === o.offer_id)!;
      return { product_id: o.product_id, name: o.name, offer_id: o.offer_id, merchant_name: o.merchant_name,
        unit_minor: BigInt(line.known_total_minor), unknown: line.unknown.map((u) => u.reason) };
    }).sort((a, b) => (a.unit_minor < b.unit_minor ? -1 : a.unit_minor > b.unit_minor ? 1 : a.name.localeCompare(b.name)));
    byCat.set(it.category, { name: c.name, quantity: Math.min(Math.max(1, Math.trunc(it.quantity)), 5), candidates });
  }
  const keys = [...byCat.keys()];
  if (!keys.length) return { plans: [], unavailable, currency: input.currency, budget_minor: input.budget_minor.toString(), rule_version: BUDGET_RULE_VERSION, notes: [] };

  const cost = (pick: Record<string, Candidate>) => keys.reduce((n, k) => n + pick[k]!.unit_minor * BigInt(byCat.get(k)!.quantity), 0n);
  const cheapest = Object.fromEntries(keys.map((k) => [k, byCat.get(k)!.candidates[0]!]));
  const median = Object.fromEntries(keys.map((k) => { const c = byCat.get(k)!.candidates; return [k, c[Math.floor((c.length - 1) / 2)]!]; }));

  // 進階: greedily upgrade the category with the biggest step while the whole plan still fits the budget
  const premium: Record<string, Candidate> = { ...cheapest };
  for (let guard = 0; guard < 100; guard++) {
    let best: { k: string; c: Candidate; total: bigint } | null = null;
    for (const k of keys) {
      for (const c of byCat.get(k)!.candidates) {
        if (c.unit_minor <= premium[k]!.unit_minor) continue;
        const total = cost({ ...premium, [k]: c });
        if (total <= input.budget_minor && (!best || total > best.total)) best = { k, c, total };
      }
    }
    if (!best) break;
    premium[best.k] = best.c;
  }

  const build = (key: Plan['key'], label: string, pick: Record<string, Candidate>): Plan => {
    const total = cost(pick);
    const lines = keys.map((k) => {
      const c = pick[k]!; const qty = byCat.get(k)!.quantity;
      return { category: k, category_name: byCat.get(k)!.name, product_id: c.product_id, name: c.name, merchant_name: c.merchant_name, quantity: qty,
        unit_known_minor: c.unit_minor.toString(), line_known_minor: (c.unit_minor * BigInt(qty)).toString(), unknown_fees: c.unknown };
    });
    return { key, label, lines, known_total_minor: total.toString(), within_budget: total <= input.budget_minor,
      over_by_minor: (total > input.budget_minor ? total - input.budget_minor : 0n).toString(),
      remaining_minor: (total <= input.budget_minor ? input.budget_minor - total : 0n).toString(),
      unknown_fee_items: lines.filter((l) => l.unknown_fees.length).length };
  };
  const plans = [build('save', '省錢方案', cheapest), build('balanced', '平衡方案', median), build('premium', '預算內進階', premium)];
  const seen = new Set<string>();
  const unique = plans.filter((p) => { const sig = p.lines.map((l) => l.product_id).join(); if (seen.has(sig)) return false; seen.add(sig); return true; });

  const notes = ['總額＝各品項最低有效報價的「已知總成本」（含來源標示的運費、稅費與折扣）× 數量。'];
  if (unique.some((p) => p.unknown_fee_items)) notes.push('部分品項有未知費用（例如來源未提供運費），實際總額可能更高。');
  if (!unique[0]!.within_budget) notes.push('連最省錢的組合都超出預算；可以減少品項或數量，或提高預算。');
  return { plans: unique, unavailable, currency: input.currency, budget_minor: input.budget_minor.toString(), rule_version: BUDGET_RULE_VERSION, notes };
}

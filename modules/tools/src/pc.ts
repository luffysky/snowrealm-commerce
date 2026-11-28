import { ProblemError } from '@sr/contracts';
import type { Queryable } from '@sr/db';
import { totalCost } from './index.ts';

/**
 * T03 PC Builder (SPEC §06): deterministic rule engine.
 * - Every rule reads only sourced specs. If a needed spec is missing on either side the result is
 *   `unknown` (a warning), never an assumed pass. AI is not the judge of compatibility.
 * - Rules are versioned; results carry the version used.
 */
export const PC_RULE_VERSION = 'pc-2026.11.0';

export const PC_SLOTS = [
  { slot: 'cpu', category: 'cpus', label: '處理器', required: true },
  { slot: 'motherboard', category: 'motherboards', label: '主機板', required: true },
  { slot: 'memory', category: 'memory', label: '記憶體', required: true },
  { slot: 'storage', category: 'storage', label: '固態硬碟', required: true },
  { slot: 'gpu', category: 'gpus', label: '顯示卡', required: false },
  { slot: 'cooler', category: 'coolers', label: '散熱器', required: true },
  { slot: 'psu', category: 'psus', label: '電源供應器', required: true },
  { slot: 'case', category: 'cases', label: '機殼', required: true },
] as const;
export type Slot = (typeof PC_SLOTS)[number]['slot'];

export type Level = 'ok' | 'error' | 'warn' | 'unknown' | 'info';
export interface Issue { rule: string; level: Level; message: string; slots: Slot[] }

type Specs = Record<string, unknown>;
export interface PartInfo { slot: Slot; variant_id: string; product_id: string; name: string; specs: Specs }

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const list = (v: unknown) => (str(v) ? str(v)!.split(',').map((x) => x.trim()) : null);

/** Base system draw besides CPU/GPU (board, RAM, storage, fans). Documented assumption, not a measurement. */
export const BASE_DRAW_W = 75;
export const PSU_HEADROOM = 1.3;

/** Pure function: parts in, issues out. Easy to unit-test and to version. */
export function evaluatePc(parts: Partial<Record<Slot, PartInfo>>): Issue[] {
  const out: Issue[] = [];
  const p = parts;
  const need = (rule: string, slots: Slot[], ...vals: Array<[unknown, string, string]>) => {
    const missing = vals.filter(([v]) => v === null).map(([, slot, label]) => `${slot}${label}`);
    if (missing.length) out.push({ rule, level: 'unknown', message: `無法確認：來源未提供 ${missing.join('、')}`, slots });
    return missing.length === 0;
  };

  for (const s of PC_SLOTS) if (s.required && !p[s.slot]) out.push({ rule: `missing.${s.slot}`, level: 'info', message: `尚未選擇${s.label}`, slots: [s.slot] });

  if (p.cpu && p.motherboard) {
    const a = str(p.cpu.specs.socket), b = str(p.motherboard.specs.socket);
    if (need('socket.cpu_board', ['cpu', 'motherboard'], [a, '處理器', '腳位'], [b, '主機板', '腳位'])) {
      out.push(a === b ? { rule: 'socket.cpu_board', level: 'ok', message: `處理器與主機板腳位相同（${a}）`, slots: ['cpu', 'motherboard'] }
        : { rule: 'socket.cpu_board', level: 'error', message: `腳位不相容：處理器 ${a}、主機板 ${b}`, slots: ['cpu', 'motherboard'] });
    }
  }
  if (p.memory && p.motherboard) {
    const a = str(p.memory.specs.memory_type), b = str(p.motherboard.specs.memory_type);
    if (need('memory.type', ['memory', 'motherboard'], [a, '記憶體', '類型'], [b, '主機板', '記憶體類型'])) {
      out.push(a === b ? { rule: 'memory.type', level: 'ok', message: `記憶體類型相符（${a}）`, slots: ['memory', 'motherboard'] }
        : { rule: 'memory.type', level: 'error', message: `記憶體類型不符：記憶體 ${a}、主機板支援 ${b}`, slots: ['memory', 'motherboard'] });
    }
    const mods = num(p.memory.specs.modules), slotsN = num(p.motherboard.specs.memory_slots);
    if (need('memory.slots', ['memory', 'motherboard'], [mods, '記憶體', '條數'], [slotsN, '主機板', '插槽數'])) {
      out.push(mods! <= slotsN! ? { rule: 'memory.slots', level: 'ok', message: `記憶體 ${mods} 條，主機板 ${slotsN} 個插槽`, slots: ['memory', 'motherboard'] }
        : { rule: 'memory.slots', level: 'error', message: `記憶體 ${mods} 條超過主機板 ${slotsN} 個插槽`, slots: ['memory', 'motherboard'] });
    }
    const cap = num(p.memory.specs.capacity_gb), max = num(p.motherboard.specs.max_memory_gb);
    if (need('memory.capacity', ['memory', 'motherboard'], [cap, '記憶體', '容量'], [max, '主機板', '最大記憶體'])) {
      if (cap! > max!) out.push({ rule: 'memory.capacity', level: 'error', message: `記憶體 ${cap}GB 超過主機板上限 ${max}GB`, slots: ['memory', 'motherboard'] });
    }
  }
  if (p.cpu && p.memory) {
    const a = str(p.cpu.specs.memory_type), b = str(p.memory.specs.memory_type);
    if (a && b && a !== b) out.push({ rule: 'memory.cpu', level: 'error', message: `處理器支援 ${a}，記憶體為 ${b}`, slots: ['cpu', 'memory'] });
  }
  if (p.storage && p.motherboard) {
    const i = str(p.storage.specs.interface), m2 = num(p.motherboard.specs.m2_slots);
    if (need('storage.m2', ['storage', 'motherboard'], [i, '固態硬碟', '介面'], [m2, '主機板', 'M.2 插槽數'])) {
      if (i!.startsWith('M.2')) out.push(m2! >= 1 ? { rule: 'storage.m2', level: 'ok', message: `主機板有 ${m2} 個 M.2 插槽`, slots: ['storage', 'motherboard'] }
        : { rule: 'storage.m2', level: 'error', message: '主機板沒有 M.2 插槽', slots: ['storage', 'motherboard'] });
    }
  }
  if (p.motherboard && p.case) {
    const ff = str(p.motherboard.specs.form_factor), ok = list(p.case.specs.form_factors);
    if (need('case.form_factor', ['motherboard', 'case'], [ff, '主機板', '尺寸規格'], [ok, '機殼', '支援主機板'])) {
      out.push(ok!.includes(ff!) ? { rule: 'case.form_factor', level: 'ok', message: `機殼支援 ${ff} 主機板`, slots: ['motherboard', 'case'] }
        : { rule: 'case.form_factor', level: 'error', message: `機殼只支援 ${ok!.join('/')}，裝不下 ${ff} 主機板`, slots: ['motherboard', 'case'] });
    }
  }
  if (p.gpu && p.case) {
    const len = num(p.gpu.specs.length_mm), max = num(p.case.specs.max_gpu_length_mm);
    if (need('case.gpu_length', ['gpu', 'case'], [len, '顯示卡', '長度'], [max, '機殼', '顯示卡限長'])) {
      out.push(len! <= max! ? { rule: 'case.gpu_length', level: 'ok', message: `顯示卡 ${len}mm ≤ 機殼限長 ${max}mm`, slots: ['gpu', 'case'] }
        : { rule: 'case.gpu_length', level: 'error', message: `顯示卡 ${len}mm 超過機殼限長 ${max}mm`, slots: ['gpu', 'case'] });
    }
  }
  if (p.cooler && p.case) {
    const h = num(p.cooler.specs.height_mm), max = num(p.case.specs.max_cooler_height_mm);
    if (need('case.cooler_height', ['cooler', 'case'], [h, '散熱器', '高度'], [max, '機殼', '散熱器限高'])) {
      out.push(h! <= max! ? { rule: 'case.cooler_height', level: 'ok', message: `散熱器 ${h}mm ≤ 機殼限高 ${max}mm`, slots: ['cooler', 'case'] }
        : { rule: 'case.cooler_height', level: 'error', message: `散熱器 ${h}mm 超過機殼限高 ${max}mm`, slots: ['cooler', 'case'] });
    }
  }
  if (p.cooler && p.cpu) {
    const sock = str(p.cpu.specs.socket), sup = list(p.cooler.specs.sockets);
    if (need('cooler.socket', ['cooler', 'cpu'], [sock, '處理器', '腳位'], [sup, '散熱器', '支援腳位'])) {
      out.push(sup!.includes(sock!) ? { rule: 'cooler.socket', level: 'ok', message: `散熱器支援 ${sock}`, slots: ['cooler', 'cpu'] }
        : { rule: 'cooler.socket', level: 'error', message: `散熱器不支援 ${sock}（支援 ${sup!.join('/')}）`, slots: ['cooler', 'cpu'] });
    }
    const tdp = num(p.cpu.specs.tdp_w), cap = num(p.cooler.specs.tdp_rating_w);
    if (need('cooler.tdp', ['cooler', 'cpu'], [tdp, '處理器', 'TDP'], [cap, '散熱器', '散熱能力'])) {
      if (cap! < tdp!) out.push({ rule: 'cooler.tdp', level: 'warn', message: `散熱能力 ${cap}W 低於處理器 TDP ${tdp}W，高負載可能降頻`, slots: ['cooler', 'cpu'] });
    }
  }
  if (p.psu && (p.cpu || p.gpu)) {
    const cpu = p.cpu ? num(p.cpu.specs.tdp_w) : 0, gpu = p.gpu ? num(p.gpu.specs.tdp_w) : 0, w = num(p.psu.specs.wattage_w);
    if (need('psu.wattage', ['psu', ...(p.cpu ? ['cpu' as const] : []), ...(p.gpu ? ['gpu' as const] : [])], [cpu, '處理器', 'TDP'], [gpu, '顯示卡', 'TDP'], [w, '電源', '額定功率'])) {
      const draw = cpu! + gpu! + BASE_DRAW_W;
      const rec = Math.ceil((draw * PSU_HEADROOM) / 50) * 50;
      const slots: Slot[] = ['psu', ...(p.cpu ? ['cpu' as const] : []), ...(p.gpu ? ['gpu' as const] : [])];
      out.push(w! < draw ? { rule: 'psu.wattage', level: 'error', message: `估計耗電約 ${draw}W，電源 ${w}W 不足`, slots }
        : w! < rec ? { rule: 'psu.wattage', level: 'warn', message: `估計耗電約 ${draw}W，建議至少 ${rec}W（目前 ${w}W，餘裕偏低）`, slots }
        : { rule: 'psu.wattage', level: 'ok', message: `估計耗電約 ${draw}W，電源 ${w}W 有足夠餘裕（建議 ≥ ${rec}W）`, slots });
    }
  }
  return out;
}

export interface PcResult {
  parts: Array<PartInfo & { category: string; offer: { offer_id: string; merchant_name: string; price_minor: string; currency: string } | null;
    known_total_minor: string | null; unknown_fees: string[] }>;
  issues: Issue[];
  summary: { errors: number; warnings: number; unknown: number; compatible: boolean | null };
  totals: { currency: string; known_total_minor: string; parts_with_unknown_fees: number; parts_without_offer: number } | null;
  rule_version: string;
  assumptions: string[];
}

export async function checkPc(q: Queryable, input: { parts: Partial<Record<Slot, string>>; market: string }): Promise<PcResult> {
  const entries = Object.entries(input.parts).filter(([, v]) => v) as Array<[Slot, string]>;
  for (const [slot] of entries) if (!PC_SLOTS.some((s) => s.slot === slot)) throw new ProblemError('bad_request', `unknown slot ${slot}`);
  const ids = entries.map(([, v]) => v);
  const rows = (await q.query<{ variant_id: string; product_id: string; name: string; category: string }>(
    `select v.id as variant_id, p.id as product_id, p.name, c.slug as category
       from product_variants v join products p on p.id = v.product_id join categories c on c.id = p.category_id
      where v.id = any($1::uuid[]) and p.status = 'published'`, [ids])).rows;
  const specRows = (await q.query<{ variant_id: string; key: string; value: unknown }>(
    `select ps.variant_id, d.key, ps.value_json as value from product_specs ps join spec_definitions d on d.id = ps.spec_id
      where ps.variant_id = any($1::uuid[])`, [ids])).rows;

  const parts: Partial<Record<Slot, PartInfo & { category: string }>> = {};
  for (const [slot, vid] of entries) {
    const r = rows.find((x) => x.variant_id === vid);
    if (!r) throw new ProblemError('not_found', `unknown part for ${slot}`);
    const expected = PC_SLOTS.find((s) => s.slot === slot)!.category;
    if (r.category !== expected) throw new ProblemError('rule_violation', `${r.name} 不是${PC_SLOTS.find((s) => s.slot === slot)!.label}`);
    parts[slot] = { slot, variant_id: vid, product_id: r.product_id, name: r.name, category: r.category,
      specs: Object.fromEntries(specRows.filter((s) => s.variant_id === vid).map((s) => [s.key, s.value])) };
  }
  const issues = evaluatePc(parts);

  // cheapest valid offer per part, with known total cost (unknown fees never become zero)
  const offers = ids.length ? (await q.query<{ variant_id: string; offer_id: string; merchant_name: string; price_minor: string; currency: string }>(
    `select distinct on (o.variant_id) o.variant_id, o.id as offer_id, o.merchant_name, o.price_minor::text as price_minor, o.currency
       from offers o where o.variant_id = any($1::uuid[]) and o.market_id = $2 and o.valid_until > now()
      order by o.variant_id, o.price_minor`, [ids, input.market])).rows : [];
  const cost = offers.length ? await totalCost(q, { offer_ids: offers.map((o) => o.offer_id), market: input.market }) : { lines: [] };

  const out = PC_SLOTS.filter((s) => parts[s.slot]).map((s) => {
    const part = parts[s.slot]!;
    const o = offers.find((x) => x.variant_id === part.variant_id) ?? null;
    const line = o ? cost.lines.find((l) => l.offer_id === o.offer_id) : undefined;
    return { ...part, offer: o ? { offer_id: o.offer_id, merchant_name: o.merchant_name, price_minor: o.price_minor, currency: o.currency } : null,
      known_total_minor: line?.known_total_minor ?? null, unknown_fees: line?.unknown.map((u) => u.reason) ?? [] };
  });
  const currencies = new Set(out.filter((x) => x.offer).map((x) => x.offer!.currency));
  const totals = currencies.size === 1 ? {
    currency: [...currencies][0]!,
    known_total_minor: out.reduce((n, x) => n + BigInt(x.known_total_minor ?? 0), 0n).toString(),
    parts_with_unknown_fees: out.filter((x) => x.unknown_fees.length).length,
    parts_without_offer: out.filter((x) => !x.offer).length,
  } : null;
  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.filter((i) => i.level === 'warn').length;
  const unknown = issues.filter((i) => i.level === 'unknown').length;
  return {
    parts: out, issues,
    summary: { errors, warnings, unknown, compatible: errors > 0 ? false : unknown > 0 || out.length < PC_SLOTS.filter((s) => s.required).length ? null : true },
    totals, rule_version: PC_RULE_VERSION,
    assumptions: [`耗電估算 = 處理器 TDP + 顯示卡 TDP + 其他元件約 ${BASE_DRAW_W}W；建議電源 = 估算 × ${PSU_HEADROOM}（取整到 50W）`, '相容性只依來源規格判斷，未涵蓋 BIOS 版本、散熱器扣具方向等細節'],
  };
}

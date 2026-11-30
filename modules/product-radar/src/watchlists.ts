import { ProblemError } from '@sr/contracts';
import { formatMinor } from '@sr/contracts/money';
import { createCopyDraft, DISCLOSURE_LINE } from '@sr/copy';
import type { Queryable } from '@sr/db';
import { asDataLine } from './security.ts';
import { FACTOR_LABEL, RUBRIC_VERSION, scoreOffer, type Factor, type ScoreResult } from './score.ts';

/**
 * Watchlists (PR-UI-04), the member's own factor inputs, stored opportunity scores (PR-007) and the hand-off to Copy
 * Studio. All rows belong to the workspace (FORCE RLS). Scores are internal: nothing buyer-facing reads them.
 */
type Ctx = { tenantId: string; userId: string };
const audit = (q: Queryable, ctx: Ctx, action: string, ref: string) =>
  q.query(`insert into audit_events (tenant_id, actor_id, action, resource_ref, result) values ($1,$2,$3,$4,'succeeded')`, [ctx.tenantId, ctx.userId, action, ref]);
const clean = (s: string, max: number, what: string) => {
  const t = String(s ?? '').normalize('NFC').replace(/[\u0000-\u001F\u007F<>​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
  if (Array.from(t).length > max) throw new ProblemError('bad_request', `${what}最多 ${max} 字`);
  return t;
};
/** Marker the Content Guardian blocks on: a draft built from synthetic data can never be approved. */
export const SYNTHETIC_MARKER = '【合成測試資料】';

// ── scores ──
type OfferForScore = { id: string; price_minor: string | null; currency: string | null; price_observed_at: string | null; stock_status: string;
  commission_rate: string | null; commission_verified: boolean; source_url: string | null; synthetic: boolean; rights: string; angles: number | null };

/** Recomputes and stores scores for the given offers (or all of the workspace's offers). */
export async function recomputeScores(q: Queryable, ctx: Ctx, offerIds?: string[], now = new Date()): Promise<number> {
  const offers = (await q.query<OfferForScore>(
    `select o.id, o.price_minor::text as price_minor, o.currency, o.price_observed_at, o.stock_status, o.commission_rate::text as commission_rate,
            o.commission_verified, o.source_url, o.synthetic, o.rights, cardinality(s.content_angles) as angles
       from pr_offers o left join product_research_seeds s on s.id = o.seed_id
      where $1::uuid[] is null or o.id = any($1::uuid[])`, [offerIds ?? null])).rows;
  const inputs = (await q.query<{ offer_id: string; factor: 'demand' | 'competition'; value: number }>(
    `select offer_id, factor, value from pr_score_inputs where $1::uuid[] is null or offer_id = any($1::uuid[])`, [offerIds ?? null])).rows;
  for (const o of offers) {
    const manual = Object.fromEntries(inputs.filter((x) => x.offer_id === o.id).map((x) => [x.factor, x.value]));
    const r = scoreOffer({ price_minor: o.price_minor === null ? null : BigInt(o.price_minor), currency: o.currency,
      price_observed_at: o.price_observed_at ? new Date(o.price_observed_at).toISOString() : null, stock_status: o.stock_status,
      commission_rate: o.commission_rate === null ? null : Number(o.commission_rate), commission_verified: o.commission_verified, source_url: o.source_url,
      synthetic: o.synthetic, rights: o.rights, content_angles: o.angles === null ? null : Number(o.angles), manual }, now);
    await q.query(
      `insert into pr_opportunity_scores (tenant_id, offer_id, rubric_version, factors, coverage, score, reason, calculated_at) values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (offer_id, rubric_version) do update set factors = excluded.factors, coverage = excluded.coverage, score = excluded.score,
         reason = excluded.reason, calculated_at = excluded.calculated_at`,
      [ctx.tenantId, o.id, RUBRIC_VERSION, JSON.stringify(r.factors), r.coverage, r.score, r.reason.slice(0, 500), now.toISOString()]);
  }
  return offers.length;
}

export interface StoredScore { offer_id: string; coverage: number; score: number | null; reason: string; factors: ScoreResult['factors']; calculated_at: string }
export async function getScores(q: Queryable, offerIds: string[]): Promise<Map<string, StoredScore>> {
  if (!offerIds.length) return new Map();
  const rows = (await q.query<StoredScore & { coverage: string; score: string | null }>(
    `select offer_id, coverage, score, reason, factors, calculated_at from pr_opportunity_scores where rubric_version = $2 and offer_id = any($1::uuid[])`,
    [offerIds, RUBRIC_VERSION])).rows;
  return new Map(rows.map((r) => [r.offer_id, { ...r, coverage: Number(r.coverage), score: r.score === null ? null : Number(r.score), calculated_at: new Date(r.calculated_at).toISOString() }]));
}

/** The member's own evidence-backed value for a factor no data source covers yet. Evidence is required. */
export async function setScoreInput(q: Queryable, ctx: Ctx, offerId: string, factor: Factor, value: number, evidence: string): Promise<void> {
  if (factor !== 'demand' && factor !== 'competition') throw new ProblemError('bad_request', `「${FACTOR_LABEL[factor] ?? factor}」由資料計算，不能手動填`);
  if (!Number.isFinite(value) || value < 0 || value > 100) throw new ProblemError('bad_request', '分數要介於 0–100');
  const ev = clean(evidence, 300, '證據');
  if (Array.from(ev).length < 4) throw new ProblemError('bad_request', '請寫下依據（例如：Market Radar 觀測、搜尋趨勢截圖日期）');
  if (!(await q.query(`select 1 from pr_offers where id = $1`, [offerId])).rows.length) throw new ProblemError('not_found', 'offer not found');
  await q.query(`insert into pr_score_inputs (tenant_id, offer_id, factor, value, evidence, set_by) values ($1,$2,$3,$4,$5,$6)
    on conflict (offer_id, factor) do update set value = excluded.value, evidence = excluded.evidence, set_by = excluded.set_by, set_at = now()`,
  [ctx.tenantId, offerId, factor, Math.round(value), ev, ctx.userId]);
  await recomputeScores(q, ctx, [offerId]);
  await audit(q, ctx, `product_radar.score_input:${factor}`, `pr_offers/${offerId}`);
}
export async function clearScoreInput(q: Queryable, ctx: Ctx, offerId: string, factor: 'demand' | 'competition') {
  await q.query(`delete from pr_score_inputs where offer_id = $1 and factor = $2`, [offerId, factor]);
  await recomputeScores(q, ctx, [offerId]);
}

// ── watchlists ──
export interface WatchlistItem { offer_id: string; title: string; provider_name: string; synthetic: boolean; price_minor: string | null; currency: string | null;
  commission_rate: number | null; tags: string[]; note: string; added_at: string; score: StoredScore | null;
  inputs: Array<{ factor: 'demand' | 'competition'; value: number; evidence: string }> }
export interface Watchlist { id: string; name: string; created_at: string; items: WatchlistItem[] }

export async function listWatchlists(q: Queryable): Promise<Watchlist[]> {
  const lists = (await q.query<{ id: string; name: string; created_at: string }>(`select id, name, created_at from pr_watchlists order by created_at`)).rows;
  const items = (await q.query<Omit<WatchlistItem, 'score' | 'inputs' | 'commission_rate'> & { watchlist_id: string; commission_rate: string | null }>(
    `select i.watchlist_id, i.offer_id, o.title, p.name as provider_name, o.synthetic, o.price_minor::text as price_minor, o.currency, o.commission_rate::text as commission_rate,
            i.tags, i.note, i.added_at
       from pr_watchlist_items i join pr_offers o on o.id = i.offer_id join pr_providers p on p.code = o.provider_code order by i.added_at`)).rows;
  const scores = await getScores(q, [...new Set(items.map((i) => i.offer_id))]);
  const inputs = (await q.query<{ offer_id: string; factor: 'demand' | 'competition'; value: number; evidence: string }>(`select offer_id, factor, value, evidence from pr_score_inputs`)).rows;
  return lists.map((l) => ({ ...l, created_at: new Date(l.created_at).toISOString(),
    items: items.filter((i) => i.watchlist_id === l.id).map(({ watchlist_id: _w, ...i }) => ({ ...i, commission_rate: i.commission_rate === null ? null : Number(i.commission_rate),
      added_at: new Date(i.added_at).toISOString(), score: scores.get(i.offer_id) ?? null, inputs: inputs.filter((x) => x.offer_id === i.offer_id).map(({ offer_id: _o, ...x }) => x) }))
      .sort((a, b) => (b.score?.score ?? -1) - (a.score?.score ?? -1)) }));
}

export async function createWatchlist(q: Queryable, ctx: Ctx, name: string): Promise<string> {
  const n = clean(name, 60, '清單名稱');
  if (!n) throw new ProblemError('bad_request', '請輸入清單名稱');
  const r = await q.query<{ id: string }>(`insert into pr_watchlists (tenant_id, name, created_by) values ($1,$2,$3) on conflict (tenant_id, name) do nothing returning id`, [ctx.tenantId, n, ctx.userId]);
  if (!r.rows.length) throw new ProblemError('conflict', '已經有同名的清單');
  await audit(q, ctx, 'product_radar.watchlist_create', `pr_watchlists/${r.rows[0]!.id}`);
  return r.rows[0]!.id;
}
export async function deleteWatchlist(q: Queryable, ctx: Ctx, id: string) {
  const r = await q.query(`delete from pr_watchlists where id = $1 returning 1`, [id]);
  if (!r.rows.length) throw new ProblemError('not_found', 'watchlist not found');
  await audit(q, ctx, 'product_radar.watchlist_delete', `pr_watchlists/${id}`);
}

/** Batch add (PR-UI-04). Offers already on the list are skipped. Scores are refreshed for what was added. */
export async function addToWatchlist(q: Queryable, ctx: Ctx, watchlistId: string, offerIds: string[], tags: string[] = []): Promise<number> {
  if (!offerIds.length) throw new ProblemError('bad_request', '請先勾選商品');
  if (offerIds.length > 100) throw new ProblemError('bad_request', '一次最多 100 筆');
  if (!(await q.query(`select 1 from pr_watchlists where id = $1`, [watchlistId])).rows.length) throw new ProblemError('not_found', 'watchlist not found');
  const t = [...new Set(tags.map((x) => clean(x, 20, '標籤')).filter(Boolean))].slice(0, 10);
  let n = 0;
  for (const id of [...new Set(offerIds)]) {
    if (!(await q.query(`select 1 from pr_offers where id = $1`, [id])).rows.length) throw new ProblemError('not_found', '找不到商品');
    const r = await q.query(`insert into pr_watchlist_items (tenant_id, watchlist_id, offer_id, tags, added_by) values ($1,$2,$3,$4,$5) on conflict do nothing returning 1`,
      [ctx.tenantId, watchlistId, id, t, ctx.userId]);
    n += r.rows.length;
  }
  await recomputeScores(q, ctx, offerIds);
  await audit(q, ctx, `product_radar.watchlist_add:${n}`, `pr_watchlists/${watchlistId}`);
  return n;
}
export async function updateWatchlistItem(q: Queryable, ctx: Ctx, watchlistId: string, offerId: string, tags: string[], note: string) {
  const t = [...new Set(tags.map((x) => clean(x, 20, '標籤')).filter(Boolean))].slice(0, 10);
  const r = await q.query(`update pr_watchlist_items set tags = $3, note = $4 where watchlist_id = $1 and offer_id = $2 returning 1`, [watchlistId, offerId, t, clean(note, 500, '備註')]);
  if (!r.rows.length) throw new ProblemError('not_found', 'item not found');
  await audit(q, ctx, 'product_radar.watchlist_edit', `pr_watchlists/${watchlistId}/${offerId}`);
}
export async function removeFromWatchlist(q: Queryable, ctx: Ctx, watchlistId: string, offerId: string) {
  await q.query(`delete from pr_watchlist_items where watchlist_id = $1 and offer_id = $2`, [watchlistId, offerId]);
  await audit(q, ctx, 'product_radar.watchlist_remove', `pr_watchlists/${watchlistId}/${offerId}`);
}

// ── hand-off to Copy Studio ──
const STOCK: Record<string, string> = { in_stock: '有庫存', out_of_stock: '缺貨', unknown: '未知' };
/**
 * Creates one Copy Studio product draft per offer, filled only with sourced fields (commission is never shown to
 * readers). Synthetic offers produce a draft carrying SYNTHETIC_MARKER, which the Content Guardian blocks from approval.
 */
export async function draftCopyFromOffers(q: Queryable, ctx: Ctx, offerIds: string[]): Promise<string[]> {
  if (!offerIds.length) throw new ProblemError('bad_request', '請先選擇商品');
  if (offerIds.length > 20) throw new ProblemError('bad_request', '一次最多 20 筆');
  const offers = (await q.query<{ id: string; title: string; brand: string | null; model: string | null; price_minor: string | null; currency: string | null;
    price_observed_at: string | null; stock_status: string; source_url: string | null; synthetic: boolean; rights: string; provider_name: string }>(
    `select o.id, o.title, o.brand, o.model, o.price_minor::text as price_minor, o.currency, o.price_observed_at, o.stock_status, o.source_url, o.synthetic, o.rights,
            p.name as provider_name
       from pr_offers o join pr_providers p on p.code = o.provider_code where o.id = any($1::uuid[])`, [offerIds])).rows;
  if (offers.length !== new Set(offerIds).size) throw new ProblemError('not_found', '找不到商品');
  const ids: string[] = [];
  for (const raw of offers) {
    // external text: one line, no tags, no forged headings (see security.ts)
    const o = { ...raw, title: asDataLine(raw.title, 200) || '（無標題）', brand: raw.brand === null ? null : asDataLine(raw.brand, 60),
      model: raw.model === null ? null : asDataLine(raw.model, 80), source_url: raw.source_url === null ? null : asDataLine(raw.source_url, 500) };
    const src = `${o.provider_name}・${o.synthetic ? '合成測試資料' : o.rights === 'user_provided' ? '本人匯入' : o.rights}`;
    const price = o.price_minor === null ? '未知' : `${formatMinor(o.price_minor, o.currency!)}（${new Date(o.price_observed_at!).toISOString().slice(0, 10)} 觀測，價格會變動，以商品頁為準）`;
    const body = [
      ...(o.synthetic ? [`${SYNTHETIC_MARKER}這份草稿使用模擬平台的合成資料，只能練習，不能核准或公開。`, ''] : []),
      `# ${o.title}`, '',
      `## 商品資料（來源：${src}）`,
      `- 品牌：${o.brand ?? '未知'}`, `- 型號：${o.model ?? '未知'}`, `- 價格：${price}`, `- 庫存：${STOCK[o.stock_status] ?? '未知'}`,
      ...(o.source_url ? [`- 資料來源：${o.source_url}`] : []), '',
      '## 先說結論', '【待補：先說結論】', '',
      '## 適合誰、不適合誰', '【待補：適合誰、不適合誰】', '',
      '## 取捨', '【待補：取捨；沒有實際用過就不要寫「實測」】', '',
      '## 合作揭露', DISCLOSURE_LINE,
    ].join('\n');
    ids.push(await createCopyDraft(q, ctx, { kind: 'product', title: `${o.synthetic ? '（合成）' : ''}${o.title}`.slice(0, 120), body, origin: 'human' }));
  }
  await audit(q, ctx, `product_radar.copy_handoff:${ids.length}`, `copy_drafts/${ids[0]}`);
  return ids;
}

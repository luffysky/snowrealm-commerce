import { z } from 'zod';
import { ProblemError } from '@sr/contracts';

/**
 * Page Builder blocks (SPEC §28: 模板只接受經驗證 JSON schema，不可任意 JS). Each block is data, never markup:
 * the page renders it with fixed components. Unknown keys are rejected, text is length-capped and cleaned again
 * by the module before it is stored.
 */
const title = z.string().max(40).optional();
const limit = z.number().int().min(1).max(12).optional();

export const SiteBlock = z.discriminatedUnion('type', [
  z.object({ type: z.literal('picks'), title, limit }).strict(),
  z.object({ type: z.literal('articles'), title, limit }).strict(),
  z.object({ type: z.literal('about'), title }).strict(),
  z.object({ type: z.literal('product'), product_id: z.string().uuid(), note: z.string().max(140).optional() }).strict(),
]);
export type SiteBlock = z.infer<typeof SiteBlock>;
export type SiteBlockType = SiteBlock['type'];

export const BLOCK_TYPES: Record<SiteBlockType, { label: string; once: boolean; hint: string }> = {
  picks: { label: '精選推薦', once: true, hint: '你標為已審核或精選的商品，購買按鈕用你自己的聯盟連結' },
  articles: { label: '文章', once: true, hint: '你已發布的文章' },
  about: { label: '關於', once: true, hint: '「關於」文字' },
  product: { label: '單一商品', once: false, hint: '指定一項商品＋一句話推薦' },
};

export const MAX_BLOCKS = 12;
export const MAX_PRODUCT_BLOCKS = 6;
export const DEFAULT_BLOCKS: SiteBlock[] = [{ type: 'picks' }, { type: 'articles' }, { type: 'about' }];

/** Validates a whole layout. Throws a ProblemError a creator can read. */
export function parseBlocks(input: unknown): SiteBlock[] {
  const r = z.array(SiteBlock).min(1).max(MAX_BLOCKS).safeParse(input);
  if (!r.success) throw new ProblemError('bad_request', `區塊格式不正確（最多 ${MAX_BLOCKS} 個，只接受精選、文章、關於、單一商品）`);
  const blocks = r.data;
  for (const t of Object.keys(BLOCK_TYPES) as SiteBlockType[]) {
    if (BLOCK_TYPES[t].once && blocks.filter((b) => b.type === t).length > 1) throw new ProblemError('bad_request', `「${BLOCK_TYPES[t].label}」區塊只能放一個`);
  }
  if (blocks.filter((b) => b.type === 'product').length > MAX_PRODUCT_BLOCKS) throw new ProblemError('bad_request', `單一商品區塊最多 ${MAX_PRODUCT_BLOCKS} 個`);
  const ids = blocks.filter((b) => b.type === 'product').map((b) => (b as { product_id: string }).product_id);
  if (new Set(ids).size !== ids.length) throw new ProblemError('bad_request', '同一項商品只能放一個區塊');
  return blocks;
}

/** Blocks of an older snapshot that predates the Page Builder. */
export const blocksOf = (snapshot: { blocks?: unknown } | null | undefined): SiteBlock[] => {
  try { return snapshot?.blocks ? parseBlocks(snapshot.blocks) : DEFAULT_BLOCKS; } catch { return DEFAULT_BLOCKS; }
};

import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * Article body = structured blocks, never HTML. Renderers map each block to fixed React elements,
 * so user content can't inject markup, scripts or iframes (SPEC §07, §22 XSS/UGC).
 */
export const Block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('p'), text: z.string().min(1).max(2000) }),
  z.object({ type: z.literal('h2'), text: z.string().min(1).max(120) }),
  z.object({ type: z.literal('h3'), text: z.string().min(1).max(120) }),
  z.object({ type: z.literal('callout'), variant: z.enum(['info', 'warn', 'success']), text: z.string().min(1).max(600) }),
  z.object({ type: z.literal('list'), items: z.array(z.string().min(1).max(300)).min(1).max(20) }),
  z.object({ type: z.literal('tip'), text: z.string().min(1).max(600) }),
  z.object({ type: z.literal('product'), product_id: z.string().uuid(), note: z.string().max(200).optional() }),
]);
export type Block = z.infer<typeof Block>;
export const Blocks = z.array(Block).min(1).max(200);

export const SourceRef = z.object({ label: z.string().min(1).max(120), url: z.string().url().startsWith('https://').optional() });
export type SourceRef = z.infer<typeof SourceRef>;

/**
 * Tiny authoring syntax for the admin textarea:
 *   ## heading   ### subheading   - list item   > tip   > [!info] / [!warn] / [!success] callout
 *   [[product:<uuid>|optional note]]   blank line = new paragraph
 */
export function parseDraftText(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) { blocks.push({ type: 'p', text: para.join('') }); para = []; }
    if (list.length) { blocks.push({ type: 'list', items: list }); list = []; }
  };
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const prod = /^\[\[product:([0-9a-f-]{36})(?:\|(.{1,200}))?\]\]$/i.exec(line);
    const callout = /^>\s*\[!(info|warn|success)\]\s*(.+)$/i.exec(line);
    if (line.startsWith('### ')) { flush(); blocks.push({ type: 'h3', text: line.slice(4).trim() }); }
    else if (line.startsWith('## ')) { flush(); blocks.push({ type: 'h2', text: line.slice(3).trim() }); }
    else if (callout) { flush(); blocks.push({ type: 'callout', variant: callout[1]!.toLowerCase() as 'info' | 'warn' | 'success', text: callout[2]!.trim() }); }
    else if (line.startsWith('- ')) { if (para.length) { blocks.push({ type: 'p', text: para.join('') }); para = []; } list.push(line.slice(2).trim()); }
    else if (line.startsWith('> ')) { flush(); blocks.push({ type: 'tip', text: line.slice(2).trim() }); }
    else if (prod) { flush(); blocks.push({ type: 'product', product_id: prod[1]!.toLowerCase(), ...(prod[2] ? { note: prod[2].trim() } : {}) }); }
    else { if (list.length) { blocks.push({ type: 'list', items: list }); list = []; } para.push(line); }
  }
  flush();
  return blocks;
}

/** Inverse of parseDraftText, for editing an existing version. */
export function blocksToDraftText(blocks: Block[]): string {
  return blocks.map((b) => {
    switch (b.type) {
      case 'h2': return `## ${b.text}`;
      case 'h3': return `### ${b.text}`;
      case 'callout': return `> [!${b.variant}] ${b.text}`;
      case 'list': return b.items.map((i) => `- ${i}`).join('\n');
      case 'tip': return `> ${b.text}`;
      case 'product': return `[[product:${b.product_id}${b.note ? `|${b.note}` : ''}]]`;
      default: return b.text;
    }
  }).join('\n\n');
}

/** Table of contents from headings. Anchor ids are positional (`sec-N`) so CJK headings get stable ids. */
export function tableOfContents(blocks: Block[]): Array<{ id: string; text: string; level: 2 | 3 }> {
  const out: Array<{ id: string; text: string; level: 2 | 3 }> = [];
  blocks.forEach((b, i) => { if (b.type === 'h2' || b.type === 'h3') out.push({ id: `sec-${i}`, text: b.text, level: b.type === 'h2' ? 2 : 3 }); });
  return out;
}
export const headingId = (index: number) => `sec-${index}`;

/** Reading time: CJK ≈ 400 chars/min, other words ≈ 200 words/min; product cards ≈ 10 s each. */
export function readingStats(blocks: Block[]): { chars: number; words: number; minutes: number } {
  const text = blocks.map((b) => (b.type === 'list' ? b.items.join(' ') : b.type === 'product' ? b.note ?? '' : b.text)).join(' ');
  const cjk = (text.match(/[㐀-鿿豈-﫿]/g) ?? []).length;
  const words = (text.replace(/[㐀-鿿豈-﫿]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length;
  const products = blocks.filter((b) => b.type === 'product').length;
  const minutes = Math.max(1, Math.round(cjk / 400 + words / 200 + products / 6));
  return { chars: cjk, words, minutes };
}

/** Approval is bound to this hash; publishing different content than what was approved is refused (SPEC §20). */
export function contentHash(v: { title: string; excerpt: string; blocks: Block[]; source_refs: SourceRef[] }): string {
  return createHash('sha256').update(JSON.stringify([v.title, v.excerpt, v.blocks, v.source_refs])).digest('hex');
}

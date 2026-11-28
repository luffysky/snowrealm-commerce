import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * Article body = structured blocks, never HTML. Renderers map each block to fixed React elements,
 * so user content can't inject markup, scripts or iframes (SPEC §07, §22 XSS/UGC).
 */
export const Block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('p'), text: z.string().min(1).max(2000) }),
  z.object({ type: z.literal('h2'), text: z.string().min(1).max(120) }),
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
 *   ## heading   - list item   > tip   [[product:<uuid>|optional note]]   blank line = new paragraph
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
    if (line.startsWith('## ')) { flush(); blocks.push({ type: 'h2', text: line.slice(3).trim() }); }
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
      case 'list': return b.items.map((i) => `- ${i}`).join('\n');
      case 'tip': return `> ${b.text}`;
      case 'product': return `[[product:${b.product_id}${b.note ? `|${b.note}` : ''}]]`;
      default: return b.text;
    }
  }).join('\n\n');
}

/** Approval is bound to this hash; publishing different content than what was approved is refused (SPEC §20). */
export function contentHash(v: { title: string; excerpt: string; blocks: Block[]; source_refs: SourceRef[] }): string {
  return createHash('sha256').update(JSON.stringify([v.title, v.excerpt, v.blocks, v.source_refs])).digest('hex');
}

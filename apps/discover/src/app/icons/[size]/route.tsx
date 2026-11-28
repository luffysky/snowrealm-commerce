import { ImageResponse } from 'next/og';
import { BrandMark } from '../brand.tsx';

const SIZES: Record<string, { px: number; maskable: boolean }> = {
  '192': { px: 192, maskable: false }, '512': { px: 512, maskable: false }, 'maskable-512': { px: 512, maskable: true },
};

/** PWA icons rendered from the brand mark: /icons/192, /icons/512, /icons/maskable-512 */
export async function GET(_req: Request, ctx: { params: Promise<{ size: string }> }) {
  const s = SIZES[(await ctx.params).size];
  if (!s) return new Response('Not found', { status: 404 });
  return new ImageResponse(<BrandMark size={s.px} maskable={s.maskable} />, {
    width: s.px, height: s.px, headers: { 'cache-control': 'public, max-age=86400, immutable' },
  });
}

import { ART_KINDS, ProductArtSvg } from '@/components/art/ProductArt.tsx';
import { svgToString } from '@/components/art/svgString.ts';

// Rendered on first request per (kind, accent), then served from cache.
export const dynamic = 'force-static';
export function generateStaticParams() { return []; }

/** Illustrated product art: /art/p/<kind>-<rrggbb>.svg */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const m = /^([a-z]+)-([0-9a-f]{6})\.svg$/.exec(file);
  if (!m || !ART_KINDS.includes(m[1]!)) return new Response('Not found', { status: 404 });
  const svg = svgToString(ProductArtSvg({ kind: m[1]!, accent: `#${m[2]}` }));
  return new Response(svg, {
    headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' },
  });
}

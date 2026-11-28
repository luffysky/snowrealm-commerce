import { LANDSCAPE_VARIANTS, landscapeSvg, type Variant } from '@/components/art/Landscape.tsx';

export const dynamic = 'force-static';
export function generateStaticParams() {
  return LANDSCAPE_VARIANTS.map((v) => ({ file: `landscape-${v}.svg` }));
}

/** Decorative landscape art, generated at build time and cached by browsers and the CDN. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const v = /^landscape-(hero|band|footer)\.svg$/.exec(file)?.[1] as Variant | undefined;
  if (!v) return new Response('Not found', { status: 404 });
  return new Response(landscapeSvg(v), {
    headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' },
  });
}

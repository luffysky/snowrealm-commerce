import { getPublicArticle } from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';

/** GET /v1/articles/{slug}?site={tenant slug} — published version only. */
export const GET = handler(async (req, ctx: { params: Promise<{ ref: string }> }) => {
  const { ref } = await ctx.params;
  const site = req.nextUrl.searchParams.get('site') ?? OFFICIAL_TENANT_SLUG;
  if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(ref) || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(site)) throw new ProblemError('not_found', 'article not found');
  return withPublic(await getDb(), (q) => getPublicArticle(q, site, ref));
});

import { ProblemError } from '@sr/contracts';
import { withPublic } from '@sr/db';
import { getPublicSite } from '@sr/sites';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

/** SPEC §20 GET /sites/{slug}: the published snapshot of a creator site, its picks (creator's own links) and articles. */
export const GET = handler(async (_req, ctx: { params: Promise<{ slug: string }> }) => {
  const { slug } = await ctx.params;
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug)) throw new ProblemError('not_found', 'site not found');
  return withPublic(await getDb(), (q) => getPublicSite(q, slug));
});

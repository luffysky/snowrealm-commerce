import { parseDraftText, saveVersion, transition, type Action } from '@sr/content';
import { ProblemError, Uuid } from '@sr/contracts';
import { withTenant } from '@sr/db';
import { z } from 'zod';
import { assertSameOrigin, handler, parseBody } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

const ACTIONS = ['submit', 'reject', 'approve', 'publish', 'schedule', 'unschedule', 'archive'] as const;

const SaveBody = z.object({
  base_version: z.number().int().positive(),
  title: z.string().max(120),
  excerpt: z.string().max(300).default(''),
  blocks: z.array(z.unknown()).optional(),
  body_text: z.string().max(50_000).optional(),
});
const TransitionBody = z.object({ version: z.number().int().positive(), scheduled_at: z.string().max(40).optional() });

/**
 * POST /v1/articles/{id}/versions   — save a new version (optimistic concurrency via base_version)
 * POST /v1/articles/{id}/{action}   — submit | reject | approve | publish | schedule | unschedule | archive
 */
export const POST = handler(async (req, ctx: { params: Promise<{ ref: string; action: string }> }) => {
  assertSameOrigin(req);
  const { ref, action } = await ctx.params;
  if (!Uuid.safeParse(ref).success) throw new ProblemError('not_found', 'article not found');
  const workspace = req.nextUrl.searchParams.get('workspace') ?? undefined;

  if (action === 'versions') {
    const t = await requireTenant('content:edit', workspace);
    const body = await parseBody(req, SaveBody);
    const blocks = body.blocks ?? (body.body_text ? parseDraftText(body.body_text) : undefined);
    if (!blocks) throw new ProblemError('bad_request', 'blocks or body_text is required');
    return withTenant(await getDb(), t, (q) => saveVersion(q, t, ref, { ...body, blocks }));
  }
  if (!(ACTIONS as readonly string[]).includes(action)) throw new ProblemError('not_found', 'unknown action');
  const t = await requireTenant('content:edit', workspace);
  const body = await parseBody(req, TransitionBody);
  return withTenant(await getDb(), t, (q) => transition(q, t, ref, action as Action, body));
});

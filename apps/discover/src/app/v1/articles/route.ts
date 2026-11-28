import { createArticle, listJournal, parseDraftText } from '@sr/content';
import { ProblemError } from '@sr/contracts';
import { withPublic, withTenant } from '@sr/db';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { assertSameOrigin, handler, parseBody } from '@/lib/api.ts';
import { getDb, OFFICIAL_TENANT_SLUG } from '@/lib/db.ts';
import { requireTenant } from '@/lib/session.ts';

/** Public journal: official articles + creator articles that passed official review. */
export const GET = handler(async (req) => {
  const category = req.nextUrl.searchParams.get('category') ?? undefined;
  const limit = Math.min(Number(req.nextUrl.searchParams.get('limit') ?? 20) || 20, 50);
  return { items: await withPublic(await getDb(), (q) => listJournal(q, { officialSlug: OFFICIAL_TENANT_SLUG, category, limit })) };
});

const CreateArticle = z.object({
  slug: z.string().max(81),
  title: z.string().max(120),
  excerpt: z.string().max(300).default(''),
  /** either structured blocks or the authoring text syntax */
  blocks: z.array(z.unknown()).optional(),
  body_text: z.string().max(50_000).optional(),
  category_slug: z.string().max(64).nullable().optional(),
});

export const POST = handler(async (req) => {
  assertSameOrigin(req);
  const ctx = await requireTenant('content:edit', req.nextUrl.searchParams.get('workspace') ?? undefined);
  const body = await parseBody(req, CreateArticle);
  const blocks = body.blocks ?? (body.body_text ? parseDraftText(body.body_text) : undefined);
  if (!blocks) throw new ProblemError('bad_request', 'blocks or body_text is required');
  const r = await withTenant(await getDb(), ctx, (q) => createArticle(q, ctx, { ...body, blocks }));
  return NextResponse.json(r, { status: 201 });
});

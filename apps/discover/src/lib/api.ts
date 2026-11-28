import 'server-only';
import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { ProblemError, toProblem, zodErrors } from '@sr/contracts';
import type { z } from 'zod';

/** Wraps a route handler: request id, RFC 9457 errors, no stack traces leaked (SPEC §19). */
export function handler<C>(fn: (req: NextRequest, ctx: C, requestId: string) => Promise<Response | unknown>) {
  return async (req: NextRequest, ctx: C) => {
    const requestId = randomUUID();
    try {
      const out = await fn(req, ctx, requestId);
      if (out instanceof Response) { out.headers.set('x-request-id', requestId); return out; }
      return NextResponse.json(out, { headers: { 'x-request-id': requestId, 'cache-control': 'no-store' } });
    } catch (err) {
      if (!(err instanceof ProblemError)) console.error(`[${requestId}]`, err);
      const p = toProblem(err, requestId);
      return NextResponse.json(p, { status: p.status, headers: { 'content-type': 'application/problem+json', 'x-request-id': requestId } });
    }
  };
}

export async function parseBody<S extends z.ZodType>(req: NextRequest, schema: S): Promise<z.infer<S>> {
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) throw new ProblemError('bad_request', 'content-type must be application/json');
  let raw: unknown;
  try { raw = await req.json(); } catch { throw new ProblemError('bad_request', 'invalid JSON body'); }
  const r = schema.safeParse(raw);
  if (!r.success) throw new ProblemError('bad_request', 'request validation failed', zodErrors(r.error));
  return r.data;
}

/** CSRF defence for cookie-authenticated writes: same-origin only. */
export function assertSameOrigin(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (origin && origin !== req.nextUrl.origin) throw new ProblemError('forbidden', 'cross-origin write rejected');
}

// ── naive in-memory rate limit for public tools (replace with WAF/edge limits in prod) ──
const buckets = new Map<string, { tokens: number; at: number }>();
export function rateLimit(req: NextRequest, key: string, perMinute = 60) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const id = `${key}:${ip}`;
  const now = Date.now();
  const b = buckets.get(id) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
  b.at = now;
  if (b.tokens < 1) throw new ProblemError('rate_limited', 'too many requests');
  b.tokens -= 1;
  buckets.set(id, b);
}

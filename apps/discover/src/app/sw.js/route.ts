/**
 * Service worker, served from a route so behaviour depends on the environment:
 * - development: a kill switch (clears caches, unregisters) so there are no stale assets while
 *   developing, and a worker left on this port by another project is retired.
 * - production: network-first pages with an offline fallback; cache-first only for hashed
 *   /_next/static assets and icons. API, /go redirects, admin and prices are never cached.
 */
const KILL = [
  "self.addEventListener('install', () => self.skipWaiting());",
  "self.addEventListener('activate', (e) => e.waitUntil((async () => {",
  '  for (const k of await caches.keys()) await caches.delete(k);',
  '  await self.registration.unregister();',
  "  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);",
  '})()));',
].join('\n');

const prod = (version: string) => [
  `const VERSION = 'sr-${version}';`,
  "const STATIC = VERSION + '-static';",
  "const PAGES = VERSION + '-pages';",
  "const OFFLINE = '/offline';",
  'const NEVER = /^\\/(v1|api|go|admin|dev)(\\/|$)/;',
  "self.addEventListener('install', (e) => {",
  "  e.waitUntil(caches.open(PAGES).then((c) => c.add(new Request(OFFLINE, { cache: 'reload' }))).then(() => self.skipWaiting()));",
  '});',
  "self.addEventListener('activate', (e) => e.waitUntil((async () => {",
  '  for (const k of await caches.keys()) if (!k.startsWith(VERSION)) await caches.delete(k);',
  '  await self.clients.claim();',
  '})()));',
  "self.addEventListener('fetch', (e) => {",
  '  const req = e.request;',
  "  if (req.method !== 'GET') return;",
  '  const url = new URL(req.url);',
  '  if (url.origin !== location.origin || NEVER.test(url.pathname)) return;',
  "  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/') || url.pathname === '/icon.svg') {",
  '    e.respondWith(caches.open(STATIC).then(async (c) => {',
  '      const hit = await c.match(req);',
  '      if (hit) return hit;',
  '      const res = await fetch(req);',
  '      if (res.ok) c.put(req, res.clone());',
  '      return res;',
  '    }));',
  '    return;',
  '  }',
  "  if (req.mode === 'navigate') {",
  '    e.respondWith(fetch(req).catch(async () => (await caches.match(OFFLINE)) || Response.error()));',
  '  }',
  '});',
].join('\n');

export function GET() {
  const isProd = process.env.NODE_ENV === 'production';
  const body = isProd ? prod(process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ?? 'v1') : KILL;
  return new Response(body, {
    headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-cache', 'service-worker-allowed': '/' },
  });
}

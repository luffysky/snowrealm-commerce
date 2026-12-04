/** Public route names must not be shadowed by an administrator-configured prefix. */
const RESERVED = new Set(['admin','studio','api','v1','dev','_next','me','login','logout','search','products','compare','wishlist','journal','academy','calendar','deals','tools','c','research','offline','go','art','banners','favicon','robots','sitemap','llms']);
export function resolveAdminRoot(raw: string | undefined, development: boolean): string | null {
  const segment = (raw ?? '').trim().replace(/^\//, '');
  if (!segment) return development ? '/admin' : null;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(segment) || RESERVED.has(segment.toLowerCase())) return null;
  return '/' + segment;
}
export function routeAdminPath(path: string, root: string | null): string {
  if (!/^\/admin(?:\/|\?|#|$)/.test(path)) return path;
  return root ? root + path.slice(6) : '/me';
}
export function classifyAdminRequest(path: string, root: string | null, development: boolean): { kind: 'pass' | 'deny' } | { kind: 'rewrite'; path: string } {
  let decoded: string;
  try { decoded = decodeURIComponent(path); } catch { return {kind:'deny'}; }
  if (/^\/admin(?:[\/\\;]|$)/i.test(decoded)) return development && root === '/admin' && path === decoded ? {kind:'pass'} : {kind:'deny'};
  if (root && root !== '/admin' && (path === root || path.startsWith(root+'/'))) {
    if (decoded !== path || /[\\;]/.test(path) || path.split('/').some(s => s === '.' || s === '..')) return {kind:'deny'};
    return {kind:'rewrite',path:'/admin'+path.slice(root.length)};
  }
  return {kind:'pass'};
}

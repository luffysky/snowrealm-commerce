import 'server-only';
import { resolveAdminRoot, routeAdminPath } from './admin-route-policy.ts';
export function adminRoot(): string {
  return resolveAdminRoot(process.env.ADMIN_ROUTER, process.env.NODE_ENV !== 'production') ?? '/me';
}
export function adminPath(path: string): string {
  return routeAdminPath(path, resolveAdminRoot(process.env.ADMIN_ROUTER, process.env.NODE_ENV !== 'production'));
}
/** Only known same-site admin targets may be used as form return paths. */
export function adminReturnPath(input: string, fallback: string): string {
  const root = adminRoot();
  if (root === '/me') return '/me';
  const path = routeAdminPath(input, root);
  return (path === root || path.startsWith(root+'/')) && !/[\\?#%\r\n]/.test(path) && !path.split('/').some(s=>s==='.'||s==='..') ? path : adminPath(fallback);
}

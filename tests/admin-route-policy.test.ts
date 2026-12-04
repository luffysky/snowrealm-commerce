import { describe, expect, it } from 'vitest';
import { classifyAdminRequest, resolveAdminRoot, routeAdminPath } from '../apps/discover/src/lib/admin-route-policy.ts';
describe('admin route policy',()=>{
 const root='/private-test-42';
 it('fails closed without valid production configuration',()=>{
  for(const raw of [undefined,'','admin','/studio','api','_next','a/b','https://example.com','../admin','%61dmin']) expect(resolveAdminRoot(raw,false)).toBeNull();
  expect(resolveAdminRoot(undefined,true)).toBe('/admin');
  expect(resolveAdminRoot(root,false)).toBe(root);
 });
 it('blocks original admin routes and encoded variants',()=>{
  for(const p of ['/admin','/admin/copy','/ADMIN','/%61dmin','/admin%2Fcopy']) expect(classifyAdminRequest(p,root,false).kind).toBe('deny');
  expect(classifyAdminRequest('/admin',null,false).kind).toBe('deny');
 });
 it('rewrites all nested pages only at exact prefix boundary',()=>{
  expect(classifyAdminRequest(root,root,false)).toEqual({kind:'rewrite',path:'/admin'});
  expect(classifyAdminRequest(root+'/copy/id/compare',root,false)).toEqual({kind:'rewrite',path:'/admin/copy/id/compare'});
  expect(classifyAdminRequest(root+'-other',root,false).kind).toBe('pass');
  expect(classifyAdminRequest('/me',root,false).kind).toBe('pass');
  expect(classifyAdminRequest(root+'/%2e%2e/admin',root,false).kind).toBe('deny');
 });
 it('preserves path/query/hash for legacy stored notification links',()=>{
  expect(routeAdminPath('/admin/site?workspace=x#section',root)).toBe(root+'/site?workspace=x#section');
  expect(routeAdminPath('/admin',null)).toBe('/me');
  expect(routeAdminPath('/admin-other',root)).toBe('/admin-other');
 });
});

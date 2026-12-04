
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { Lock } from 'lucide-react';
import { COPY_KINDS, copyEntitlements, templatesFor } from '@sr/copy';
import { withTenant } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { CopyNav, copyWorkspace, isWorkspace } from '../workspace.tsx';

export const dynamic = 'force-dynamic';
export const metadata = { title: '模板與方案・Copy Studio', robots: { index: false, follow: false } };

const PLANS = ['free', 'plus', 'pro', 'business'] as const;
const ROWS: Array<[string, string, 'bool' | 'count' | 'tier']> = [
  ['copy.editor', '文案編輯器、草稿與版本管理', 'bool'], ['copy.ai_points_monthly', '每月 AI 點數（規則式不扣點）', 'count'],
  ['copy.templates_tier', '文案模板庫', 'tier'], ['copy.convert_monthly', '每月多平台轉換', 'count'], ['copy.knowledge_items', '品牌知識庫筆數', 'count'],
  ['copy.agents', '專業文案 Agent（尚未開放）', 'tier'], ['copy.ab_testing', '文案 A/B Testing（尚未開放）', 'bool'], ['copy.custom_skills', '自訂文案 Skills（尚未開放）', 'bool'],
];
const TIER = ['—', '基礎', '進階', '完整'];

/** Templates available to this workspace, and the plan table read from plan_entitlements (no prices; Billing is not built). */
export default async function TemplatesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const ws = await copyWorkspace(sp.workspace, '模板與方案');
  if (!isWorkspace(ws)) return ws;
  const { e, table } = await withTenant(await getDb(), { tenantId: ws.tenantId, userId: ws.userId }, async (q) => ({
    e: await copyEntitlements(q),
    table: (await q.query<{ plan: string; key: string; value: number }>(`select plan, key, value from plan_entitlements where key like 'copy.%'`)).rows,
  }));
  const val = (plan: string, key: string) => table.find((r) => r.plan === plan && r.key === key)?.value ?? 0;
  const cell = (v: number, kind: 'bool' | 'count' | 'tier') => kind === 'bool' ? (v ? '✓' : '—') : kind === 'tier' ? TIER[v] ?? '—' : v >= 100000 ? '不限' : String(v);
  return (
    <div className="wrap page-pad copy-page">
      <span className="tiny muted"><Link href={`${adminRoot()}/copy?workspace=${ws.slug}`}>Copy Studio</Link> / 模板與方案</span>
      <h1 style={{ margin: 0 }}>文案模板與方案權益</h1>
      <div className="copy-shell">
        <CopyNav ws={ws} active="templates" />
        <div className="copy-main">
          <section aria-labelledby="tpl-h">
            <h2 id="tpl-h">模板</h2>
            <ul className="copy-templates">
              {templatesFor(e).map((t) => (
                <li key={t.id} className={`panel box ${t.locked ? 'is-locked' : ''}`}>
                  <b className="small">{COPY_KINDS[t.kind]}・{t.label}{t.locked && <span className="tiny muted"><Lock size={12} aria-hidden="true" />需要更高方案</span>}</b>
                  <span className="tiny muted">{t.sections.join(' → ')}</span>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="plan-h" style={{ marginTop: 'var(--sp-5)' }}>
            <h2 id="plan-h">方案權益</h2>
            <p className="small muted">目前方案：<b>{e.plan.toUpperCase()}</b>（示範資料，未收費；正式付費等 Billing 模組）。所有方案零抽佣。</p>
            <div className="table-scroll" tabIndex={0} role="region" aria-label="方案權益表">
              <table className="copy-plan-table">
                <thead><tr><th scope="col">功能</th>{PLANS.map((p) => <th key={p} scope="col" aria-current={p === e.plan ? 'true' : undefined}>{p[0]!.toUpperCase() + p.slice(1)}</th>)}</tr></thead>
                <tbody>{ROWS.map(([key, label, kind]) => (
                  <tr key={key}><th scope="row">{label}</th>{PLANS.map((p) => <td key={p} className={p === e.plan ? 'is-current' : ''}>{cell(val(p, key), kind)}</td>)}</tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

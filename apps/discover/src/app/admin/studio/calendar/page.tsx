
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { withTenant, withUser } from '@sr/db';
import { socialCalendar, TARGET_STATE_LABEL, type SocialCalendarItem } from '@sr/social';
import { getDb } from '@/lib/db.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Studio 發布行事曆', robots: { index: false, follow: false } };

/** Asia/Taipei is UTC+8 all year (no DST), so day boundaries are fixed offsets from UTC. Stored times stay UTC. */
const TPE = 8 * 3_600_000;
const DAY = 86_400_000;
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const POST_STATUS: Record<string, string> = { scheduled: '已排程', done: '已完成', cancelled: '已取消' };

/** Taipei calendar day → its UTC start instant. */
const dayStart = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d) - TPE);
const parts = (t: Date) => { const x = new Date(t.getTime() + TPE); return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate(), dow: (x.getUTCDay() + 6) % 7 }; };
const ymd = (t: Date) => { const p = parts(t); return `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
const hm = (iso: string) => new Date(new Date(iso).getTime() + TPE).toISOString().slice(11, 16);
const md = (t: Date) => { const p = parts(t); return `${p.m + 1}/${p.d}（${WEEKDAYS[p.dow]}）`; };

function parseDay(s: string | undefined): Date {
  const mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  if (mm) { const t = dayStart(+mm[1]!, +mm[2]! - 1, +mm[3]!); if (!Number.isNaN(t.getTime())) return t; }
  const p = parts(new Date());
  return dayStart(p.y, p.m, p.d);
}

function Item({ it, ws, compact }: { it: SocialCalendarItem; ws: string; compact?: boolean }) {
  const summary = it.targets.map((t) => `${t.account_name} ${TARGET_STATE_LABEL[t.state]}`).join('・');
  return (
    <li className={`cal-item cal-${it.status}`}>
      <Link href={`${adminRoot()}/studio?workspace=${ws}#post-${it.post_id}`}>
        <b className="tiny">{hm(it.at)}</b> <span className="cal-item-title">{it.article_title}</span>
      </Link>
      {!compact && <div className="tiny muted">{POST_STATUS[it.status] ?? it.status}・{summary}</div>}
      {compact && <span className="sr-only">，{POST_STATUS[it.status] ?? it.status}，{summary}</span>}
    </li>
  );
}

export default async function StudioCalendar({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>發布行事曆</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  if (!perms.includes('social:edit')) return <div className="wrap page-pad"><h1>發布行事曆</h1><p className="notice">你的角色沒有「編輯社群貼文」權限。</p></div>;

  const view = sp.view === 'month' ? 'month' : 'week';
  const anchor = parseDay(sp.d);
  const a = parts(anchor);
  let from: Date, to: Date, prev: Date, next: Date, label: string;
  if (view === 'week') {
    from = new Date(anchor.getTime() - a.dow * DAY); to = new Date(from.getTime() + 7 * DAY);
    prev = new Date(from.getTime() - 7 * DAY); next = to;
    label = `${ymd(from)} – ${ymd(new Date(to.getTime() - DAY))}`;
  } else {
    from = dayStart(a.y, a.m, 1); to = dayStart(a.y, a.m + 1, 1);
    prev = dayStart(a.y, a.m - 1, 1); next = to;
    label = `${a.y} 年 ${a.m + 1} 月`;
  }
  const items = await withTenant(db, { tenantId: m.tenant_id, userId: session.user.id }, (q) => socialCalendar(q, from, to));
  const byDay = new Map<string, SocialCalendarItem[]>();
  for (const it of items) { const k = ymd(new Date(it.at)); byDay.set(k, [...(byDay.get(k) ?? []), it]); }
  const href = (v: string, d: Date) => `${adminRoot()}/studio/calendar?workspace=${m.tenant_slug}&view=${v}&d=${ymd(d)}`;
  const today = ymd(new Date());

  // month grid: Monday-first weeks covering the month
  const gridStart = new Date(from.getTime() - parts(from).dow * DAY);
  const weeks: Date[][] = [];
  if (view === 'month') for (let w = gridStart; w < to; w = new Date(w.getTime() + 7 * DAY)) weeks.push(Array.from({ length: 7 }, (_, i) => new Date(w.getTime() + i * DAY)));

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${m.tenant_slug}`}>Admin</Link> / <Link href={`${adminRoot()}/studio?workspace=${m.tenant_slug}`}>Studio</Link> / 行事曆</span>
      <h1 style={{ margin: 0 }}>發布行事曆</h1>
      <p className="small muted" style={{ marginTop: 6 }}>顯示已排程、已完成與已取消的社群貼文，時間為台北時間（UTC+8）；草稿要排程後才會出現在這裡。</p>
      <nav className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 12 }} aria-label="行事曆切換">
        <Link className="btn btn-outline btn-sm" href={href(view, prev)}>← 上一{view === 'week' ? '週' : '個月'}</Link>
        <Link className="btn btn-outline btn-sm" href={href(view, parseDay(undefined))}>今天</Link>
        <Link className="btn btn-outline btn-sm" href={href(view, next)}>下一{view === 'week' ? '週' : '個月'} →</Link>
        <Link className={`btn btn-sm ${view === 'week' ? 'btn-ink' : 'btn-outline'}`} href={href('week', anchor)} aria-current={view === 'week' ? 'page' : undefined}>週</Link>
        <Link className={`btn btn-sm ${view === 'month' ? 'btn-ink' : 'btn-outline'}`} href={href('month', anchor)} aria-current={view === 'month' ? 'page' : undefined}>月</Link>
      </nav>
      <h2 style={{ marginTop: 16 }}>{label}<span className="tiny muted">（{items.length} 則）</span></h2>

      {view === 'week' ? (
        <ol className="cal-week">
          {Array.from({ length: 7 }, (_, i) => new Date(from.getTime() + i * DAY)).map((d) => {
            const list = byDay.get(ymd(d)) ?? [];
            return (
              <li key={ymd(d)} className={`panel box cal-day ${ymd(d) === today ? 'is-today' : ''}`} aria-label={`${md(d)}，${list.length} 則`}>
                <h3 className="small" style={{ margin: 0 }}>{md(d)}{ymd(d) === today && <span className="tiny muted">・今天</span>}</h3>
                {list.length ? <ul className="cal-items">{list.map((it) => <Item key={it.post_id} it={it} ws={m.tenant_slug} />)}</ul> : <p className="tiny muted" style={{ margin: 0 }}>沒有排程</p>}
              </li>
            );
          })}
        </ol>
      ) : (
        <table className="cal-month">
          <caption className="sr-only">{label}的社群貼文</caption>
          <thead><tr>{WEEKDAYS.map((w) => <th key={w} scope="col">{w}</th>)}</tr></thead>
          <tbody>
            {weeks.map((wk) => (
              <tr key={ymd(wk[0]!)}>
                {wk.map((d) => {
                  const inMonth = parts(d).m === a.m;
                  const list = inMonth ? byDay.get(ymd(d)) ?? [] : [];
                  return (
                    <td key={ymd(d)} className={`${inMonth ? '' : 'is-out'} ${ymd(d) === today ? 'is-today' : ''}`}>
                      <div className="tiny"><b>{parts(d).d}</b>{list.length > 0 && <span className="cal-count">{list.length} 則</span>}</div>
                      {list.length > 0 && (
                        <ul className="cal-items">
                          {list.slice(0, 3).map((it) => <Item key={it.post_id} it={it} ws={m.tenant_slug} compact />)}
                          {list.length > 3 && <li className="tiny muted">還有 {list.length - 3} 則，請切換到週檢視</li>}
                        </ul>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

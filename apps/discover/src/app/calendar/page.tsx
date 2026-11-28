import Link from 'next/link';
import { BarChart3, CalendarDays, CheckCircle2, ChevronRight, CircleDashed, ExternalLink, Gift, Home, Info, Tag } from 'lucide-react';
import { OCCASIONS } from '@sr/tools';
import { withPublic } from '@sr/db';
import { EVENT_KIND, localDate, publicObservations, upcomingEvents, type CalendarEvent } from '@sr/market-radar';
import { Landscape } from '@/components/art/Landscape.tsx';
import { DEFAULT_MARKET, getDb } from '@/lib/db.ts';
import { seoMetadata } from '@/lib/seo.ts';

export const dynamic = 'force-dynamic';
export function generateMetadata() {
  return seoMetadata({ title: '購物節日曆・雙十二、農曆新年、618 一次看', description: '台灣全年購物節與送禮節日；每個日期標示是否已依官方公告確認，搭配優惠與送禮推薦。', path: '/calendar' }, null);
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const day = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y!, m! - 1, dd!)); };
const fmt = (d: string) => { const x = day(d); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}（${WEEK[x.getUTCDay()]}）`; };
const diffDays = (a: string, b: string) => Math.round((day(a).getTime() - day(b).getTime()) / 86_400_000);

function countdown(e: CalendarEvent, today: string): { text: string; tone: 'now' | 'soon' | 'later' } {
  if (e.starts_on <= today && e.ends_on >= today) return { text: e.starts_on === e.ends_on ? '就是今天' : '進行中', tone: 'now' };
  const n = diffDays(e.starts_on, today);
  return { text: n === 1 ? '明天' : `還有 ${n} 天`, tone: n <= 14 ? 'soon' : 'later' };
}

function themeLinks(themes: string[]) {
  return themes.flatMap((t) => {
    if (t === 'deals') return [{ href: '/deals', label: '看目前優惠', icon: Tag }];
    const [kind, occ] = t.split(':');
    if (kind === 'gifts' && occ && occ in OCCASIONS) return [{ href: `/tools/gifts?occasion=${occ}`, label: `${OCCASIONS[occ as keyof typeof OCCASIONS].label}送禮`, icon: Gift }];
    return [];
  });
}

export default async function CalendarPage() {
  const { events, obs, today } = await withPublic(await getDb(), async (q) => {
    const tz = (await q.query<{ timezone: string }>(`select timezone from markets where id = $1`, [DEFAULT_MARKET])).rows[0]?.timezone ?? 'Asia/Taipei';
    return { events: await upcomingEvents(q, DEFAULT_MARKET, { limit: 60, timezone: tz }), obs: await publicObservations(q, DEFAULT_MARKET), today: localDate(tz) };
  });
  const months = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const k = e.starts_on < today ? today.slice(0, 7) : e.starts_on.slice(0, 7);
    months.set(k, [...(months.get(k) ?? []), e]);
  }
  const next = events[0];

  return (
    <>
      <section className="search-band">
        <Landscape variant="band" className="search-band-bg" />
        <div className="wrap search-band-inner">
          <h1 className="search-band-title"><CalendarDays size={26} style={{ display: 'inline', verticalAlign: '-4px', marginRight: 8 }} aria-hidden="true" />購物節日曆</h1>
          <p className="band-sub">{next ? <>下一個：<b>{next.name}</b>・{countdown(next, today).text}</> : '目前沒有排定的節日。'}</p>
        </div>
      </section>
      <div className="wrap">
        <nav className="crumbs" aria-label="麵包屑"><Link href="/" aria-label="首頁"><Home size={14} aria-hidden="true" /></Link> 首頁 <ChevronRight size={14} /> 購物節日曆</nav>
        <p className="disclose"><Info size={18} aria-hidden="true" />日期以台灣時間計算。標示「候選」的日期還沒對照官方公告，各平台活動實際起訖可能不同；「已確認」會附上公告連結。</p>

        {events.length === 0 ? <div className="empty">目前沒有排定的節日。</div> : [...months].map(([ym, list]) => (
          <section key={ym} className="cal-month" aria-labelledby={`m-${ym}`}>
            <h2 id={`m-${ym}`}>{Number(ym.slice(0, 4))} 年 {Number(ym.slice(5))} 月</h2>
            <ul className="cal-list">
              {list.map((e) => {
                const c = countdown(e, today);
                return (
                  <li key={e.id} className={`cal-item panel tone-${c.tone}`}>
                    <div className="cal-date" aria-hidden="true"><b>{day(e.starts_on).getUTCDate()}</b><small>{WEEK[day(e.starts_on).getUTCDay()]}</small></div>
                    <div className="cal-body">
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <h3>{e.name}</h3>
                        <span className="badge">{EVENT_KIND[e.kind] ?? e.kind}</span>
                        {e.date_status === 'confirmed'
                          ? <span className="badge ok"><CheckCircle2 size={12} aria-hidden="true" /> 已確認</span>
                          : <span className="badge warn"><CircleDashed size={12} aria-hidden="true" /> 候選日期</span>}
                      </div>
                      <p className="small muted">
                        {e.starts_on === e.ends_on ? fmt(e.starts_on) : `${fmt(e.starts_on)} – ${fmt(e.ends_on)}`}・<b className={`cal-count ${c.tone}`}>{c.text}</b>
                        {e.notes && <>・{e.notes}</>}
                        {e.source_url && <> ・<a href={e.source_url} target="_blank" rel="noopener nofollow"><u>官方公告</u><ExternalLink size={12} aria-hidden="true" /></a></>}
                      </p>
                      {themeLinks(e.themes).length > 0 && (
                        <div className="row small" style={{ gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                          {themeLinks(e.themes).map((l) => <Link key={l.href} href={l.href} className="chip"><l.icon size={14} aria-hidden="true" />{l.label}</Link>)}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

        {obs.length > 0 && (
          <section className="section" aria-labelledby="obs-h">
            <div className="section-head"><h2 id="obs-h"><BarChart3 size={20} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-3px', marginRight: 6 }} />本站觀察</h2></div>
            <p className="small muted" style={{ marginBottom: 12 }}>以下只列出已驗證、且來源允許公開的數字。這些是本站的瀏覽行為，不是銷量。</p>
            <div className="table-scroll">
              <table className="data">
                <thead><tr><th>指標</th><th>數值</th><th>期間</th><th>統計方式</th><th>來源</th></tr></thead>
                <tbody>
                  {obs.map((o) => (
                    <tr key={o.id}>
                      <td>{o.metric}{o.category_slug && <span className="tiny muted">・{o.category_slug}</span>}</td>
                      <td><b>{Number(o.value).toLocaleString('zh-TW')}</b> {o.unit}{o.sample_size == null && o.denominator && <div className="tiny muted">分母：{o.denominator}</div>}</td>
                      <td className="small">{o.period_start} – {o.period_end}</td>
                      <td className="small">{o.method}</td>
                      <td className="small">{o.source_url ? <a href={o.source_url} rel="noopener nofollow" target="_blank"><u>{o.source_name}</u></a> : o.source_name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </>
  );
}

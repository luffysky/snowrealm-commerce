
import { adminPath, adminRoot } from '@/lib/admin-router.ts';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { lessonCandidates, listOwnCourses, myCertificates, myProgress } from '@sr/academy';
import { withTenant, withUser } from '@sr/db';
import { getDb } from '@/lib/db.ts';
import { when } from '@/lib/format.ts';
import { devAuthEnabled, getSession } from '@/lib/session.ts';
import { SortableList } from '@/components/client/SortableList.tsx';
import { academyAction } from './actions.ts';

export const dynamic = 'force-dynamic';
export const metadata = { title: '創作者學院', robots: { index: false, follow: false } };

export default async function AcademyAdmin({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const session = devAuthEnabled() ? await getSession() : null;
  const m = session && ((sp.workspace && session.memberships.find((x) => x.tenant_slug === sp.workspace)) || session.memberships[0]);
  if (!session || !m) return <div className="wrap page-pad"><h1>創作者學院</h1><p className="notice">需要工作空間的權限。請先到 <Link href={adminPath("/admin")}><u>Admin</u></Link> 登入。</p></div>;
  const db = await getDb();
  const perms = await withUser(db, session.user.id, async (q) =>
    (await q.query<{ permission_key: string }>(`select permission_key from role_permissions where role_key = $1`, [m.role_key])).rows.map((r) => r.permission_key));
  const manage = perms.includes('academy:manage') && m.kind === 'official';
  const ctx = { tenantId: m.tenant_id, userId: session.user.id };
  const { progress, courses, candidates, certs } = await withTenant(db, ctx, async (q) => ({
    progress: await myProgress(q), certs: await myCertificates(q),
    courses: manage ? await listOwnCourses(q) : [],
    candidates: manage ? await lessonCandidates(q) : [],
  }));
  const hidden = (extra: Record<string, string>) => (
    <>{Object.entries({ workspace: m.tenant_slug, ...extra }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}</>
  );

  return (
    <div className="wrap page-pad">
      <span className="tiny muted"><Link href={`${adminRoot()}?workspace=${m.tenant_slug}`}>Admin</Link> / 創作者學院</span>
      <h1 style={{ margin: 0 }}>創作者學院</h1>
      <p className="small muted" style={{ marginTop: 6 }}>學習進度只記在你自己的工作空間，別人看不到；本站不追蹤讀者的閱讀紀錄。<Link href="/academy"><u>看公開的學院頁</u></Link></p>
      {sp.error && <p className="notice err" role="alert" style={{ marginTop: 12 }}>{sp.error}</p>}
      {sp.ok && <p className="notice ok" role="status" style={{ marginTop: 12 }}>{sp.ok}</p>}

      <section style={{ marginTop: 16 }} aria-labelledby="my-h">
        <h2 id="my-h">我的進度</h2>
        {progress.length === 0 ? <div className="empty">目前沒有公開的課程。</div> : progress.map((c) => (
          <div key={c.slug} className="panel box" style={{ marginBottom: 12 }}>
            <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
              <b>{c.title}{c.certified && <span className="tag tag-gold" style={{ marginLeft: 8 }}>已完成</span>}</b>
              <span className="muted">{c.done}/{c.total} 已讀完</span>
            </div>
            <progress max={c.total || 1} value={c.done} aria-label={`${c.title} 進度`} style={{ width: '100%', accentColor: 'var(--forest)' }} />
            <ul className="cost-list">
              {c.lessons.map((l) => (
                <li key={l.article_id} className="lesson-progress">
                  <div className="row spread" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <span>{l.done && <Check size={14} aria-hidden="true" />}<Link href={`/academy/${c.slug}/${l.slug}`}>{l.title}</Link>
                      {l.quiz && <span className={`tiny ${l.quiz.passed ? '' : 'muted'}`}>・測驗{l.quiz.passed ? '已通過' : l.quiz.correct === null ? '未作答' : `答對 ${l.quiz.correct}/${l.quiz.total}`}</span>}</span>
                    <form action={academyAction}>
                      {hidden({ op: l.done ? 'undo' : 'done', article: l.article_id })}
                      <button className="btn btn-outline btn-sm" type="submit" aria-label={`${l.done ? '取消讀完' : '標記讀完'}：${l.title}`}>{l.done ? '取消' : '標記讀完'}</button>
                    </form>
                  </div>
                  {l.quiz && !l.quiz.passed && (
                    <form action={academyAction} className="quiz-form">
                      {hidden({ op: 'quiz', article: l.article_id, count: String(l.quiz.total) })}
                      {l.quiz.questions.map((qq) => (
                        <fieldset key={qq.index} className="quiz-q">
                          <legend>{qq.index + 1}. {qq.question}</legend>
                          {qq.options.map((o, k) => (
                            <label key={k}><input type="radio" name={`q${qq.index}`} value={k} required /> {o}</label>
                          ))}
                        </fieldset>
                      ))}
                      <button className="btn btn-ink btn-sm" type="submit" aria-label={`送出測驗：${l.title}`}>送出答案</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 24 }} aria-labelledby="cert-h">
        <h2 id="cert-h">完成證明</h2>
        <p className="small muted">讀完全部章節並通過每一課的測驗後自動取得。只有你看得到；可以選擇在工作空間的品牌站顯示課程名稱（不顯示姓名、日期或分數）。</p>
        {certs.length === 0 ? <div className="empty small">還沒有完成的課程。</div> : (
          <ul className="cost-list">
            {certs.map((cert) => (
              <li key={cert.course_slug}>
                <span><b>{cert.course_title}</b>・{when(cert.issued_at)} 完成</span>
                <form action={academyAction}>
                  {hidden({ op: cert.show_on_site ? 'cert_hide' : 'cert_show', course: cert.course_slug })}
                  <button className="btn btn-outline btn-sm" type="submit">{cert.show_on_site ? '從品牌站隱藏' : '顯示在品牌站'}</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      {manage && (
        <section style={{ marginTop: 24 }} aria-labelledby="mg-h">
          <h2 id="mg-h">管理課程</h2>
          <p className="small muted">章節就是文章：先在「內容管理」寫好並經審核發布，再加進課程。加入課程的文章會從選購指南移出；移出課程後會回到選購指南。課程要有已發布的章節才能公開。</p>
          {courses.map((c) => (
            <div key={c.id} className="panel box" style={{ marginBottom: 12 }}>
              <div className="row spread small" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span><b>{c.title}</b>・<code className="tiny">/academy/{c.slug}</code></span>
                <span className="mod-actions">
                  <span className="muted">{c.status === 'published' ? '公開中' : '草稿'}</span>
                  <form action={academyAction}>{hidden({ op: c.status === 'published' ? 'unpublish' : 'publish', course: c.id })}
                    <button className="btn btn-outline btn-sm" type="submit">{c.status === 'published' ? '取消公開' : '公開課程'}</button></form>
                </span>
              </div>
              <div style={{ marginTop: 8 }}>
                <SortableList listLabel={`「${c.title}」章節順序`} saveAction={academyAction}
                  hidden={{ workspace: m.tenant_slug, op: 'order', course: c.id }}
                  items={c.lessons.map((l, i) => ({
                    key: l.article_id,
                    name: l.title,
                    label: <>{l.title} <span className="tiny muted">・{l.published ? '已發布' : `文章狀態：${l.status}（讀者看不到）`}</span></>,
                    actions: (['up', 'down', 'remove'] as const).map((op) => (
                      <form key={op} action={academyAction}>{hidden({ op, course: c.id, article: l.article_id })}
                        <button className="btn btn-outline btn-sm" type="submit" disabled={(op === 'up' && i === 0) || (op === 'down' && i === c.lessons.length - 1)}
                          aria-label={`${op === 'up' ? '上移' : op === 'down' ? '下移' : '移出課程'}：${l.title}`}>{op === 'up' ? '上移' : op === 'down' ? '下移' : '移出'}</button>
                      </form>
                    )),
                  }))} />
              </div>
              {candidates.length > 0 && (
                <form action={academyAction} className="mod-actions" style={{ marginTop: 8 }}>{hidden({ op: 'add', course: c.id })}
                  <select name="article" aria-label={`加入「${c.title}」的文章`}>
                    {candidates.map((a) => <option key={a.article_id} value={a.article_id}>{a.title}（{a.status}）</option>)}
                  </select>
                  <button className="btn btn-outline btn-sm" type="submit">加入課程</button>
                </form>
              )}
            </div>
          ))}
          <form action={academyAction} className="panel box mod-actions">{hidden({ op: 'create' })}
            <input name="slug" required pattern="[a-z0-9][a-z0-9\-]{1,62}" placeholder="課程代稱（英文）" aria-label="課程代稱" />
            <input name="title" required maxLength={60} placeholder="課程名稱" aria-label="課程名稱" />
            <input name="summary" maxLength={300} placeholder="一句話介紹" aria-label="課程介紹" />
            <button className="btn btn-ink btn-sm" type="submit">新增課程</button>
          </form>
        </section>
      )}
    </div>
  );
}

'use client';

import { useActionState } from 'react';
import { saveArticleAction, type FormState } from './actions.ts';

const SYNTAX = `## 小標題
### 次標題
一般段落直接輸入，空一行換新段落。
- 清單項目
> 小提醒（會顯示成提示框）
> [!warn] 注意事項（也可用 [!info]、[!success]）
[[product:商品ID|編輯備註]]`;

export function ArticleForm(props: {
  workspace: string;
  categories: Array<{ slug: string; name: string }>;
  article?: { id: string; slug: string; title: string; excerpt: string; body_text: string; category_slug: string | null; version: number; status: string };
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveArticleAction, { status: 'idle' });
  const a = props.article;
  return (
    <form action={action} className="panel box stack">
      <h2>{a ? `編輯：${a.title}` : '新增文章'}</h2>
      {a && a.status !== 'draft' && <p className="notice">儲存會建立 v{a.version + 1} 並退回「草稿」；{a.status === 'published' ? '已發布的版本會繼續公開，直到新版本核准並發布。' : '原本的審核／核准會失效。'}</p>}
      <input type="hidden" name="workspace" value={props.workspace} />
      {a && <><input type="hidden" name="id" value={a.id} /><input type="hidden" name="base_version" value={a.version} /></>}
      <div className="form-grid">
        <label>標題<input name="title" defaultValue={a?.title} required maxLength={120} /></label>
        <label>網址代稱（slug）<input name="slug" defaultValue={a?.slug} disabled={!!a} required={!a} pattern="[a-z0-9][a-z0-9-]{1,80}" placeholder="例如 tablet-buying-guide" /></label>
        <label>分類
          <select name="category_slug" defaultValue={a?.category_slug ?? ''}>
            <option value="">（不分類）</option>
            {props.categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </select>
        </label>
        {!a && (
          <label>封面插圖
            <select name="hero_art" defaultValue="laptop">
              {['laptop', 'camera', 'headphones', 'gpu', 'tent', 'backpack', 'keyboard', 'coffee', 'lamp', 'box'].map((k) => <option key={k}>{k}</option>)}
            </select>
          </label>
        )}
      </div>
      <label>摘要<input name="excerpt" defaultValue={a?.excerpt} maxLength={300} /></label>
      <label>內文
        <textarea name="body_text" rows={14} defaultValue={a?.body_text} required spellCheck={false} placeholder={SYNTAX} />
      </label>
      <p className="tiny muted">格式：<code>## 小標題</code>、<code>### 次標題</code>、<code>- 清單</code>、<code>&gt; 提示</code>、<code>&gt; [!warn] 注意</code>（info／success）、<code>[[product:商品ID|備註]]</code>。3 個以上標題會自動產生目錄。不支援 HTML，所有內容都以安全區塊呈現。</p>
      <div className="row">
        <button className="btn btn-ink" type="submit" disabled={pending}>{pending ? '儲存中…' : a ? `儲存為 v${a.version + 1}` : '建立草稿'}</button>
      </div>
      {state.status === 'error' && (
        <div className="notice err" role="alert">{state.message}
          {state.errors && <ul className="small" style={{ margin: '4px 0 0' }}>{state.errors.map((e) => <li key={e.path + e.message}>{e.path}：{e.message}</li>)}</ul>}
        </div>
      )}
    </form>
  );
}

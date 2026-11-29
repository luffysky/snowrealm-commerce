'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GripVertical } from 'lucide-react';

export interface SortableItem {
  key: string;
  label: ReactNode;
  /** Plain-text name used in screen-reader announcements and handle labels. */
  name: string;
  /** Server-rendered per-item actions (forms). Disabled while there is an unsaved order. */
  actions?: ReactNode;
}

/**
 * Drag-to-reorder list (Page Builder). Works three ways:
 * - pointer (mouse / touch / pen) on the grip handle,
 * - keyboard: focus the handle, ArrowUp / ArrowDown move the item (announced to screen readers),
 * - without JavaScript: the handle is not rendered and the server-rendered per-item actions (up / down) still work.
 * Nothing is saved until "儲存順序"; the server checks the submitted order is a permutation of what it rendered.
 */
export function SortableList({ items, saveAction, hidden, listLabel }: {
  items: SortableItem[];
  saveAction: (form: FormData) => void | Promise<void>;
  hidden: Record<string, string>;
  listLabel: string;
}) {
  const [order, setOrder] = useState(items.map((i) => i.key));
  const [mounted, setMounted] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [say, setSay] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const serverOrder = items.map((i) => i.key).join('|');
  useEffect(() => setMounted(true), []);
  useEffect(() => setOrder(serverOrder.split('|').filter(Boolean)), [serverOrder]); // after a save the server order is the truth
  const dirty = order.join('|') !== serverOrder;

  const move = (key: string, to: number) => {
    setOrder((cur) => {
      const from = cur.indexOf(key);
      const t = Math.max(0, Math.min(cur.length - 1, to));
      if (from < 0 || from === t) return cur;
      const next = [...cur];
      next.splice(from, 1);
      next.splice(t, 0, key);
      setSay(`「${byKey.get(key)?.name ?? ''}」移到第 ${t + 1} 個，共 ${cur.length} 個`);
      return next;
    });
  };

  const onPointerDown = (key: string) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(key);
  };
  const onPointerMove = (key: string) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragging !== key || !listRef.current) return;
    const rows = [...listRef.current.querySelectorAll<HTMLLIElement>(':scope > li')];
    const y = e.clientY;
    let target = rows.length - 1;
    for (const [i, r] of rows.entries()) {
      const box = r.getBoundingClientRect();
      if (y < box.top + box.height / 2) { target = i; break; }
    }
    move(key, target);
  };
  const endDrag = () => setDragging(null);

  const onKeyDown = (key: string) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const at = order.indexOf(key);
    if (e.key === 'ArrowUp') { e.preventDefault(); move(key, at - 1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(key, at + 1); }
    else if (e.key === 'Home') { e.preventDefault(); move(key, 0); }
    else if (e.key === 'End') { e.preventDefault(); move(key, order.length - 1); }
  };
  // keep keyboard focus on the moved handle after re-render
  useEffect(() => {
    if (!say || !listRef.current) return;
    const active = document.activeElement as HTMLElement | null;
    if (active?.dataset.sortKey) listRef.current.querySelector<HTMLButtonElement>(`[data-sort-key="${CSS.escape(active.dataset.sortKey)}"]`)?.focus();
  }, [order, say]);

  return (
    <div className="sortable">
      <ol className="block-list" ref={listRef} aria-label={listLabel}>
        {order.map((key) => {
          const it = byKey.get(key);
          if (!it) return null;
          return (
            <li key={key} className={`block-item ${dragging === key ? 'is-dragging' : ''}`}>
              {mounted && (
                <button type="button" className="drag-handle" data-sort-key={key}
                  aria-label={`移動：${it.name}（用上下方向鍵調整位置）`}
                  onPointerDown={onPointerDown(key)} onPointerMove={onPointerMove(key)} onPointerUp={endDrag} onPointerCancel={endDrag}
                  onKeyDown={onKeyDown(key)}>
                  <GripVertical size={16} aria-hidden="true" />
                </button>
              )}
              <span>{it.label}</span>
              {it.actions && <fieldset className="mod-actions sortable-actions" disabled={dirty}>{it.actions}</fieldset>}
            </li>
          );
        })}
      </ol>
      <p className="sr-only" aria-live="polite">{say}</p>
      {mounted && dirty && (
        <form action={saveAction} className="mod-actions" style={{ marginTop: 8 }}>
          {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <input type="hidden" name="order" value={JSON.stringify(order)} />
          <button className="btn btn-ink btn-sm" type="submit">儲存順序</button>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => { setOrder(serverOrder.split('|')); setSay('已還原為原本的順序'); }}>取消</button>
          <span className="tiny muted">順序有變更，儲存前其他按鈕暫停使用</span>
        </form>
      )}
    </div>
  );
}

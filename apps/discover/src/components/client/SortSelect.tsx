'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';

export function SortSelect({ options, value }: { options: Record<string, string>; value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <label className="sort-form">
      排序：
      <select value={value} onChange={(e) => {
        const p = new URLSearchParams(params.toString());
        p.set('sort', e.target.value);
        p.delete('page');
        router.push(`${pathname}?${p}`);
      }}>
        {Object.entries(options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  );
}

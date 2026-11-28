import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

export const GET = handler(async () => {
  const db = await getDb();
  const { rows } = await db.query<{ module_id: string; status: string }>('select module_id, status from module_registry order by module_id');
  return { status: 'ok', modules: rows };
});

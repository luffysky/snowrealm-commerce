import { listMarkets } from '@sr/catalog';
import { withPublic } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

export const GET = handler(async () => ({ items: await withPublic(await getDb(), (q) => listMarkets(q)) }));

import { listCourses } from '@sr/academy';
import { withPublic } from '@sr/db';
import { handler } from '@/lib/api.ts';
import { getDb } from '@/lib/db.ts';

/** Published Academy courses with their published lesson counts. */
export const GET = handler(async () => ({ courses: await withPublic(await getDb(), (q) => listCourses(q)) }));

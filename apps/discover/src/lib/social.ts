import 'server-only';
import type { Db } from '@sr/db';
import { mockAdapter, type SocialAdapter } from '@sr/social';

/** Channel adapters available to the publishing runner. Only the mock exists; real platforms need their own approval. */
export function socialAdapters(db: Db): Record<string, SocialAdapter> {
  return { mock: mockAdapter(db) };
}

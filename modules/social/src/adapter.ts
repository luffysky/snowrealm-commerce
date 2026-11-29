import type { Db } from '@sr/db';

/**
 * Social channel adapters (SPEC §09, adapters/social). Every adapter goes mock → sandbox → real authorisation before use
 * (SPEC §21); only the mock exists. An adapter must be idempotent on `idempotencyKey` and should support `lookup`, so a
 * result that came back unknown can be checked instead of blindly re-posted.
 */
import type { SecretValue } from '@sr/vault';

/** `credential` is resolved from the Vault just before the call (null = none stored, e.g. seeded demo accounts). Reveal it only inside the provider call. */
export interface ChannelAccount { id: string; provider: string; settings: Record<string, unknown>; credential: SecretValue | null }

export type AdapterFailure =
  | { kind: 'rate_limited'; retryAfterSec: number }
  | { kind: 'unauthorized' }
  | { kind: 'unknown'; detail: string }
  | { kind: 'rejected'; detail: string };

export class SocialAdapterError extends Error {
  constructor(public readonly failure: AdapterFailure) { super(failure.kind); }
}

export interface SocialAdapter {
  provider: string;
  /** Max characters this channel accepts. */
  maxLength: number;
  publish(input: { account: ChannelAccount; text: string; idempotencyKey: string; attempt: number }): Promise<{ externalId: string }>;
  /** Returns the external ID if the platform already has this post, null if it does not. */
  lookup(input: { account: ChannelAccount; idempotencyKey: string }): Promise<string | null>;
}

export const MOCK_MODES = {
  ok: '正常',
  rate_limit_once: '第一次會被限流（429）',
  unknown_once: '第一次結果不明（逾時，但其實已收到）',
  unauthorized: '授權失效（401）',
} as const;
export type MockMode = keyof typeof MOCK_MODES;

/**
 * Mock channel: a fake platform that stores what it "received" in `mock_channel_posts` (owner connection). It is
 * idempotent on the key like a real API with idempotency support, and can be told to misbehave per account
 * (`settings.mock_mode`) so the retry, re-auth and unknown-result paths can be exercised without a real platform.
 */
export function mockAdapter(db: Db): SocialAdapter {
  const existing = async (key: string) =>
    (await db.query<{ external_id: string }>(`select external_id from mock_channel_posts where idempotency_key = $1`, [key])).rows[0]?.external_id ?? null;
  return {
    provider: 'mock',
    maxLength: 280,
    async publish({ account, text, idempotencyKey, attempt }) {
      const mode = String(account.settings.mock_mode ?? 'ok') as MockMode;
      if (mode === 'unauthorized') throw new SocialAdapterError({ kind: 'unauthorized' });
      if (account.credential && !account.credential.reveal().startsWith('mock-cred-')) throw new SocialAdapterError({ kind: 'unauthorized' });
      if (mode === 'rate_limit_once' && attempt <= 1) throw new SocialAdapterError({ kind: 'rate_limited', retryAfterSec: 60 });
      const before = await existing(idempotencyKey);
      if (before) return { externalId: before }; // same key → same post, never a second one
      const externalId = `mock-${idempotencyKey.slice(0, 8)}`;
      await db.query(`insert into mock_channel_posts (idempotency_key, account_id, external_id, text) values ($1,$2,$3,$4) on conflict do nothing`,
        [idempotencyKey, account.id, externalId, text]);
      if (mode === 'unknown_once' && attempt <= 1) throw new SocialAdapterError({ kind: 'unknown', detail: '連線逾時，平台可能已收到' });
      return { externalId };
    },
    async lookup({ idempotencyKey }) { return existing(idempotencyKey); },
  };
}

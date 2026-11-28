/** Buyer privacy: append-only consent, request rules + deadlines, step-up, deletion + backup drill (SEC-06). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildExport, cancelRequest, completeCorrection, createRequest, currentConsents, executeDeletion, extendRequest, fulfillSelfService,
  listMyRequests, privacyQueue, reapplyDeletions, rejectRequest, responseWindowDays, setConsent, startRequest,
} from '@sr/privacy';
import { IDS, withUser, type Db } from '@sr/db';
import { freshDb } from './helpers.ts';

const BUYER = IDS.users.buyer;
const OFFICIAL = IDS.users.official;
const NOW = new Date('2026-11-29T04:00:00Z');
let db: Db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe('consent', () => {
  it('defaults to withdrawn and keeps an append-only history', async () => {
    const before = await withUser(db, BUYER, (q) => currentConsents(q));
    expect(before.every((c) => c.state === 'withdrawn' && c.recorded_at === null)).toBe(true);
    expect(await withUser(db, BUYER, (q) => setConsent(q, BUYER, 'price_alerts', 'granted'))).toBe(true);
    expect(await withUser(db, BUYER, (q) => setConsent(q, BUYER, 'price_alerts', 'granted'))).toBe(false); // no duplicate row
    await withUser(db, BUYER, (q) => setConsent(q, BUYER, 'price_alerts', 'withdrawn'));
    const now = await withUser(db, BUYER, (q) => currentConsents(q));
    expect(now.find((c) => c.purpose === 'price_alerts')?.state).toBe('withdrawn');
    const hist = await withUser(db, BUYER, (q) => q.query(`select state from consent_records where purpose = 'price_alerts' order by recorded_at, id`));
    expect(hist.rows.map((r) => (r as { state: string }).state)).toEqual(['granted', 'withdrawn']);
  });

  it('the runtime role cannot rewrite or delete history, nor read someone else’s', async () => {
    await expect(withUser(db, BUYER, (q) => q.query(`update consent_records set state = 'granted'`))).rejects.toThrow();
    await expect(withUser(db, BUYER, (q) => q.query(`delete from consent_records`))).rejects.toThrow();
    expect((await withUser(db, OFFICIAL, (q) => q.query(`select * from consent_records`))).rows).toEqual([]);
    await expect(withUser(db, BUYER, (q) => setConsent(q, BUYER, 'sell_my_data', 'granted'))).rejects.toMatchObject({ code: 'bad_request' });
  });
});

describe('requests', () => {
  it('TW windows: 15 days for access/export, 30 for correction/deletion', () => {
    expect([responseWindowDays('TW', 'access'), responseWindowDays('TW', 'export'), responseWindowDays('TW', 'correct'), responseWindowDays('TW', 'delete')]).toEqual([15, 15, 30, 30]);
    expect(responseWindowDays('US', 'access')).toBe(30);
  });

  it('export is self-service; the file only contains the subject’s own data', async () => {
    const r = await withUser(db, BUYER, (q) => createRequest(q, BUYER, { kind: 'export', market: 'TW', now: NOW }));
    expect(r.status).toBe('received');
    expect(new Date(r.due_at).toISOString()).toBe('2026-12-14T04:00:00.000Z');
    await expect(withUser(db, BUYER, (q) => createRequest(q, BUYER, { kind: 'export', market: 'TW', now: NOW }))).rejects.toMatchObject({ code: 'conflict' });
    await fulfillSelfService(db, r.id);
    const mine = await withUser(db, BUYER, (q) => listMyRequests(q));
    expect(mine.find((x) => x.id === r.id)?.status).toBe('completed');
    const file = await withUser(db, BUYER, (q) => buildExport(q, NOW));
    expect(file.account).toMatchObject({ id: BUYER, display_name: '買家（合成）' });
    expect(file.workspaces).toEqual([]);
    expect(file.consent_history.length).toBe(2);
    expect(JSON.stringify(file)).not.toContain(OFFICIAL);
  });

  it('the subject can only cancel a received request — never complete it', async () => {
    const r = await withUser(db, BUYER, (q) => createRequest(q, BUYER, { kind: 'correct', market: 'TW', details: '顯示名稱拼錯了', now: NOW }));
    await expect(withUser(db, BUYER, (q) => q.query(`update privacy_requests set status = 'completed' where id = $1`, [r.id]))).rejects.toThrow();
    await expect(withUser(db, BUYER, (q) => q.query(`insert into privacy_requests (subject_id, kind, market_id, due_at, status) values ($1,'access','TW',now(),'completed')`, [BUYER]))).rejects.toThrow();
    await expect(withUser(db, OFFICIAL, (q) => cancelRequest(q, r.id))).rejects.toMatchObject({ code: 'conflict' }); // not theirs
    await withUser(db, BUYER, (q) => cancelRequest(q, r.id));
    await expect(withUser(db, BUYER, (q) => cancelRequest(q, r.id))).rejects.toMatchObject({ code: 'conflict' });
    await expect(withUser(db, BUYER, (q) => createRequest(q, BUYER, { kind: 'correct', market: 'TW', details: '', now: NOW }))).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('staff: one extension with a reason; rejection needs a reason the subject sees', async () => {
    const r = await withUser(db, BUYER, (q) => createRequest(q, BUYER, { kind: 'correct', market: 'TW', details: '請更正我的顯示名稱', now: NOW }));
    await startRequest(db, OFFICIAL, r.id);
    await expect(extendRequest(db, OFFICIAL, r.id, '忙')).rejects.toMatchObject({ code: 'bad_request' });
    await extendRequest(db, OFFICIAL, r.id, '需要與創作者確認資料來源');
    await expect(extendRequest(db, OFFICIAL, r.id, '再延一次可以嗎')).rejects.toMatchObject({ code: 'rule_violation' });
    const q1 = (await privacyQueue(db, 'open', NOW)).find((x) => x.id === r.id)!;
    expect(new Date(q1.deadline).toISOString()).toBe('2027-01-28T04:00:00.000Z'); // 30 + 30 days
    await completeCorrection(db, OFFICIAL, r.id, '已更正顯示名稱');
    const r2 = await withUser(db, BUYER, (q) => createRequest(q, BUYER, { kind: 'access', market: 'TW', now: NOW }));
    await expect(rejectRequest(db, OFFICIAL, r2.id, '')).rejects.toMatchObject({ code: 'bad_request' });
    await rejectRequest(db, OFFICIAL, r2.id, '測試：無法確認身分');
    expect((await withUser(db, BUYER, (q) => listMyRequests(q))).find((x) => x.id === r2.id)?.resolution_note).toBe('測試：無法確認身分');
  });

  it('overdue requests are flagged in the queue', async () => {
    const q = await privacyQueue(db, 'open', new Date('2027-06-01T00:00:00Z'));
    expect(q.map((x) => [x.kind, x.status, x.subject_name])).toEqual([]); // nothing open right now
    const r = await withUser(db, BUYER, (qq) => createRequest(qq, BUYER, { kind: 'access', market: 'TW', now: NOW }));
    expect((await privacyQueue(db, 'open', new Date('2026-12-20T00:00:00Z'))).find((x) => x.id === r.id)?.overdue).toBe(true);
    await fulfillSelfService(db, r.id);
  });
});

describe('deletion', () => {
  it('needs a step-up from the last 10 minutes', async () => {
    await expect(withUser(db, BUYER, (q) => createRequest(q, BUYER, { kind: 'delete', market: 'TW', now: NOW }))).rejects.toMatchObject({ code: 'unauthenticated' });
    const old = new Date(NOW.getTime() - 11 * 60_000);
    await expect(withUser(db, BUYER, (q) => createRequest(q, BUYER, { kind: 'delete', market: 'TW', stepUpAt: old, now: NOW }))).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('refused while the user still owns a workspace', async () => {
    const r = await withUser(db, IDS.users.creatorB, (q) => createRequest(q, IDS.users.creatorB, { kind: 'delete', market: 'TW', stepUpAt: NOW, now: NOW }));
    await expect(executeDeletion(db, OFFICIAL, r.id)).rejects.toMatchObject({ code: 'rule_violation' });
    await rejectRequest(db, OFFICIAL, r.id, '請先移轉或關閉你的工作空間');
  });

  it('anonymises, writes the ledger + outbox (ids only), and a restored backup is re-anonymised', async () => {
    const r = await withUser(db, BUYER, (q) => createRequest(q, BUYER, { kind: 'delete', market: 'TW', stepUpAt: NOW, now: NOW }));
    await executeDeletion(db, OFFICIAL, r.id);
    const u = (await db.query<{ status: string; display_name: string; identity_subject: string }>(`select status, display_name, identity_subject from users where id = $1`, [BUYER])).rows[0]!;
    expect(u).toEqual({ status: 'deleted', display_name: '已刪除的使用者', identity_subject: `deleted|${BUYER}` });
    const ob = (await db.query<{ payload: Record<string, string> }>(`select payload from outbox where type = 'privacy.deletion_requested.v1'`)).rows[0]!;
    expect(Object.keys(ob.payload).sort()).toEqual(['request_id', 'subject_id']);
    expect(JSON.stringify(ob.payload)).not.toContain('買家');
    const audit = await db.query(`select 1 from audit_events where action = 'privacy.delete' and resource_ref = $1`, [`privacy_requests/${r.id}`]);
    expect(audit.rows.length).toBe(1);

    // backup restore drill: the old row comes back from a backup …
    await db.query(`update users set status = 'active', display_name = '買家（合成）', identity_subject = 'dev|buyer' where id = $1`, [BUYER]);
    expect(await reapplyDeletions(db)).toBe(1); // … and the ledger removes it again
    expect(await reapplyDeletions(db)).toBe(0);
    const again = (await db.query<{ identity_subject: string }>(`select identity_subject from users where id = $1`, [BUYER])).rows[0]!;
    expect(again.identity_subject).toBe(`deleted|${BUYER}`);
  });

  it('the runtime role cannot read the deletion ledger', async () => {
    await expect(withUser(db, OFFICIAL, (q) => q.query('select * from deletion_ledger'))).rejects.toThrow();
  });
});

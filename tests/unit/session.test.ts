import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SessionData } from '../../src/types';
import { log } from '../../src/lib/logger';
import {
  validateSession,
  newSessionData,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
} from '../../src/lib/session';

vi.mock('../../src/lib/logger', () => ({ log: vi.fn(), logError: vi.fn() }));

function createMockKV() {
  const store = new Map<string, string>();
  return {
    put: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    delete: vi.fn(async (key: string) => { store.delete(key); }),
    _store: store,
  } as unknown as KVNamespace & { _store: Map<string, string> };
}

const base: Omit<SessionData, 'createdAt' | 'lastSeenAt'> = {
  userId: 'u1',
  name: 'Matt',
  gen: 'founder',
  brand_id: 'wkrp',
};

describe('validateSession', () => {
  let kv: ReturnType<typeof createMockKV>;
  const now = 1_000_000_000_000;

  beforeEach(() => {
    kv = createMockKV();
  });

  it('returns absent when token has no session', async () => {
    const r = await validateSession(kv, 'missing', now);
    expect(r).toEqual({ ok: false, reason: 'absent' });
  });

  it('accepts a fresh session', async () => {
    await kv.put('wkrp:session:t', JSON.stringify(newSessionData(base, now)));
    const r = await validateSession(kv, 't', now);
    expect(r.ok).toBe(true);
  });

  it('expires past the absolute lifetime and deletes it', async () => {
    await kv.put('wkrp:session:t', JSON.stringify(newSessionData(base, now)));
    const r = await validateSession(kv, 't', now + SESSION_ABSOLUTE_MS + 1);
    expect(r).toEqual({ ok: false, reason: 'expired' });
    expect(await kv.get('wkrp:session:t')).toBeNull();
  });

  it('expires after the idle window even when under absolute cap', async () => {
    // created recently, but last seen long ago
    await kv.put('wkrp:session:t', JSON.stringify({ ...base, createdAt: now, lastSeenAt: now }));
    const r = await validateSession(kv, 't', now + SESSION_IDLE_MS + 1);
    expect(r).toEqual({ ok: false, reason: 'expired' });
    expect(await kv.get('wkrp:session:t')).toBeNull();
  });

  it('touches lastSeenAt (throttled) and preserves createdAt', async () => {
    await kv.put('wkrp:session:t', JSON.stringify({ ...base, createdAt: now, lastSeenAt: now }));
    const later = now + 2 * 60 * 60 * 1000; // 2h > touch threshold
    const r = await validateSession(kv, 't', later);
    expect(r.ok).toBe(true);
    const stored = JSON.parse((await kv.get('wkrp:session:t'))!) as SessionData;
    expect(stored.createdAt).toBe(now);
    expect(stored.lastSeenAt).toBe(later);
  });

  it('does not write back within the touch throttle window', async () => {
    await kv.put('wkrp:session:t', JSON.stringify({ ...base, createdAt: now, lastSeenAt: now }));
    (kv.put as ReturnType<typeof vi.fn>).mockClear();
    await validateSession(kv, 't', now + 60 * 1000); // 1 min < 1h
    expect(kv.put).not.toHaveBeenCalled();
  });

  it('backfills lifetime anchors for legacy anchorless sessions', async () => {
    await kv.put('wkrp:session:t', JSON.stringify({ ...base })); // no anchors
    const r = await validateSession(kv, 't', now);
    expect(r.ok).toBe(true);
    const stored = JSON.parse((await kv.get('wkrp:session:t'))!) as SessionData;
    expect(stored.createdAt).toBe(now);
    expect(stored.lastSeenAt).toBe(now);
  });
});

describe('validateSession edges, throttle, TTL and failed saves (OW-240)', () => {
  let kv: ReturnType<typeof createMockKV>;
  const now = 1_000_000_000_000;
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const putOf = (v: object) => kv.put('wkrp:session:t', JSON.stringify(v));
  beforeEach(() => {
    kv = createMockKV();
    vi.mocked(log).mockClear();
  });

  it('absolute edge: alive at exactly 30 days, dead one millisecond later', async () => {
    await putOf({ ...base, createdAt: now - SESSION_ABSOLUTE_MS, lastSeenAt: now });
    expect((await validateSession(kv, 't', now)).ok).toBe(true);
    await putOf({ ...base, createdAt: now - SESSION_ABSOLUTE_MS - 1, lastSeenAt: now });
    expect(await validateSession(kv, 't', now)).toEqual({ ok: false, reason: 'expired' });
  });

  it('idle edge: alive at exactly 7 days since last seen, dead one millisecond later', async () => {
    await putOf({ ...base, createdAt: now - DAY, lastSeenAt: now - SESSION_IDLE_MS });
    expect((await validateSession(kv, 't', now)).ok).toBe(true);
    await putOf({ ...base, createdAt: now - DAY, lastSeenAt: now - SESSION_IDLE_MS - 1 });
    expect(await validateSession(kv, 't', now)).toEqual({ ok: false, reason: 'expired' });
  });

  it('the touch is throttled: no write at exactly one hour, a write one millisecond later', async () => {
    await putOf({ ...base, createdAt: now - DAY, lastSeenAt: now - HOUR });
    await validateSession(kv, 't', now);
    expect(kv.put).toHaveBeenCalledTimes(1); // only the seeding put
    await putOf({ ...base, createdAt: now - DAY, lastSeenAt: now - HOUR - 1 });
    vi.mocked(kv.put).mockClear();
    await validateSession(kv, 't', now);
    expect(kv.put).toHaveBeenCalledTimes(1);
  });

  it('the saved copy expires with the absolute cap: TTL is the remaining seconds, rounded up', async () => {
    await putOf({ ...base, createdAt: now - 10 * DAY + 500, lastSeenAt: now - 2 * HOUR });
    vi.mocked(kv.put).mockClear();
    await validateSession(kv, 't', now);
    const opts = vi.mocked(kv.put).mock.calls[0][2] as { expirationTtl: number };
    expect(opts.expirationTtl).toBe(20 * 24 * 60 * 60 + 1);
  });

  it('a session missing only one anchor is backfilled and saved', async () => {
    await putOf({ ...base, lastSeenAt: now - 1000 }); // no createdAt
    vi.mocked(kv.put).mockClear();
    await validateSession(kv, 't', now);
    expect(kv.put).toHaveBeenCalledTimes(1);
    await putOf({ ...base, createdAt: now - 1000 }); // no lastSeenAt
    vi.mocked(kv.put).mockClear();
    await validateSession(kv, 't', now);
    expect(kv.put).toHaveBeenCalledTimes(1);
  });

  it('a failed "last seen" save keeps a normal session signed in with its old stamp, and logs the class only', async () => {
    const old = now - 2 * HOUR;
    await putOf({ ...base, createdAt: now - DAY, lastSeenAt: old });
    vi.mocked(kv.put).mockRejectedValueOnce(new RangeError('kv down'));
    const r = await validateSession(kv, 't', now);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.session.lastSeenAt).toBe(old);
    expect(log).toHaveBeenCalledWith('SESSION_TOUCH_FAILED', { error: 'RangeError' });
  });

  it('a failed save that throws a non-Error is logged by type', async () => {
    await putOf({ ...base, createdAt: now - DAY, lastSeenAt: now - 2 * HOUR });
    vi.mocked(kv.put).mockRejectedValueOnce('boom');
    await validateSession(kv, 't', now);
    expect(log).toHaveBeenCalledWith('SESSION_TOUCH_FAILED', { error: 'string' });
  });

  it('a legacy session whose backfill cannot be saved is unavailable, not given a fresh 30 days', async () => {
    await putOf({ ...base });
    vi.mocked(kv.put).mockRejectedValueOnce(new Error('kv down'));
    expect(await validateSession(kv, 't', now)).toEqual({ ok: false, reason: 'unavailable' });
  });
});


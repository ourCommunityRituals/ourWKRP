/**
 * Unit: staging's "sessions valid after" cutoff (OW-263 follow-up; Jon's steps, Matt's yes
 * cmsg_01Mckjt4gq4cVKYEJcWE1uymVtBx3vBjPL88HQkD6c7P4H).
 *
 * Sessions made before the log fix reached staging may sit in KV under keys that logs once
 * carried. Staging refuses any session made before the cutoff, or with no creation time.
 * Nothing is listed or deleted; the old keys run out on their own (30-day cap, 7-day idle).
 * Production has no cutoff here: that is a separate decision.
 *
 * @born-red OW-263 | method: red on main before sessionsValidAfter and the validAfter
 *   argument existed | date: 2026-12-11
 */
import { describe, it, expect, vi } from 'vitest';
import type { Env, SessionData } from '../../src/types';
import { validateSession, SESSIONS_VALID_AFTER, sessionsValidAfter } from '../../src/lib/session';
import { requireSession } from '../../src/lib/require-session';

const CUTOFF = Date.parse('2026-12-10T15:50:11Z');
const DAY = 24 * 60 * 60 * 1000;

function createMockKV() {
  const store = new Map<string, string>();
  return {
    put: vi.fn(async (k: string, v: string) => { store.set(k, v); }),
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    delete: vi.fn(async (k: string) => { store.delete(k); }),
    _store: store,
  } as unknown as KVNamespace;
}

const base: Omit<SessionData, 'createdAt' | 'lastSeenAt'> = { userId: 'u-1', name: 'x', gen: 'founder', brand_id: 'wkrp' };

function put(kv: KVNamespace, v: Partial<SessionData>, token = 't'): void {
  (kv as unknown as { _store: Map<string, string> })._store.set(`wkrp:session:${token}`, JSON.stringify({ ...base, ...v }));
}

describe('validateSession with a cutoff', () => {
  const now = CUTOFF + 2 * DAY;

  it('refuses a session created before the cutoff', async () => {
    const kv = createMockKV();
    put(kv, { createdAt: CUTOFF - 1, lastSeenAt: now - 1000 });
    expect(await validateSession(kv, 't', now, CUTOFF)).toEqual({ ok: false, reason: 'absent' });
  });

  it('refuses a session with no creation time (it would otherwise be backfilled to now)', async () => {
    const kv = createMockKV();
    put(kv, { lastSeenAt: now - 1000 });
    expect(await validateSession(kv, 't', now, CUTOFF)).toEqual({ ok: false, reason: 'absent' });
  });

  it('accepts a session created at or after the cutoff', async () => {
    for (const createdAt of [CUTOFF, CUTOFF + 1, now - 1000]) {
      const kv = createMockKV();
      put(kv, { createdAt, lastSeenAt: now - 1000 });
      expect((await validateSession(kv, 't', now, CUTOFF)).ok).toBe(true);
    }
  });

  it('answers a refused session exactly as an unknown one, and deletes nothing', async () => {
    const kv = createMockKV();
    put(kv, { createdAt: CUTOFF - DAY, lastSeenAt: now - 1000 });
    const refused = await validateSession(kv, 't', now, CUTOFF);
    const unknown = await validateSession(kv, 'no-such-token', now, CUTOFF);
    expect(refused).toEqual(unknown);
    expect(kv.delete).not.toHaveBeenCalled();
    expect(kv.put).not.toHaveBeenCalled();
  });

  it('with no cutoff nothing changes (production, local)', async () => {
    const kv = createMockKV();
    put(kv, { createdAt: CUTOFF - DAY, lastSeenAt: now - 1000 });
    expect((await validateSession(kv, 't', now)).ok).toBe(true);
  });
});

describe('the cutoff constants', () => {
  it('staging has the time OW-263 reached staging; production has none', () => {
    expect(SESSIONS_VALID_AFTER.staging).toBe('2026-12-10T15:50:11Z');
    expect(Object.keys(SESSIONS_VALID_AFTER)).toEqual(['staging']);
  });

  it('every cutoff is a valid ISO time and not in the future', () => {
    for (const v of Object.values(SESSIONS_VALID_AFTER)) {
      expect(v).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      const t = Date.parse(v);
      expect(Number.isNaN(t)).toBe(false);
      expect(t).toBeLessThanOrEqual(Date.now());
    }
  });

  it('sessionsValidAfter reads the environment name', () => {
    expect(sessionsValidAfter({ WORKER_ENV: 'staging' } as Env)).toBe(CUTOFF);
    expect(sessionsValidAfter({ WORKER_ENV: 'production' } as Env)).toBeUndefined();
    expect(sessionsValidAfter({} as Env)).toBeUndefined();
  });
});

describe('requireSession on staging', () => {
  const env = (kv: KVNamespace): Env => ({ WKRP_KV: kv, WKRP_DB: {} as D1Database, WORKER_ENV: 'staging' }) as unknown as Env;
  const req = (): Request => new Request('https://stg.example.test/x', { headers: { Cookie: 'wkrp_session=t' } });

  it('an old session answers 401 like an unknown one; a fresh one passes', async () => {
    const kv = createMockKV();
    put(kv, { createdAt: CUTOFF - DAY, lastSeenAt: Date.now() - 1000 });
    const old = await requireSession(req(), env(kv));
    expect(old).toBeInstanceOf(Response);
    const kv2 = createMockKV();
    const unknown = await requireSession(req(), env(kv2));
    expect((old as Response).status).toBe(401);
    expect(await (old as Response).json()).toEqual(await (unknown as Response).json());
    const kv3 = createMockKV();
    put(kv3, { createdAt: Date.now() - 1000, lastSeenAt: Date.now() - 1000 });
    expect((await requireSession(req(), env(kv3)) as SessionData).userId).toBe('u-1');
  });
});

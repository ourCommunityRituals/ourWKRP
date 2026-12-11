/**
 * Integration: session and logout under the stock conditions (OW-240, PR B).
 *
 * The real router on a real D1 and KV (Miniflare). The conditions: logout sent
 * twice, logout racing other requests on the same session, the exact edges of
 * the idle and absolute lifetimes, a session store that
 * cannot save the "last seen" stamp, and a store that cannot delete.
 * The rules: never a 5xx for something the person can do nothing about, a
 * logged-out session is dead, and a failed logout says so and can be retried.
 *
 * @born-red OW-240 | method: injected-fault, each removed after: logout that
 *   leaves the session alive (S2, S3 red), the idle edge moved by 1 ms (S4a
 *   red), the absolute edge moved by 1 ms (S4b red), the last-seen write left
 *   to throw (S5 red on main before the fix), the delete failure let through as
 *   a 500 (S6 red on main before the fix) | date: 2026-12-10
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { startRig, resetRig, call, type Rig } from '../support/playback-rig';
import { atOnce, replayed, faultyKv, type KvFaults } from '../support/stock-conditions';
import { validateSession, newSessionData, SESSION_IDLE_MS, SESSION_ABSOLUTE_MS } from '../../src/lib/session';
import { storeSession } from '../../src/lib/kv-storage';

let rig: Rig;
let realKv: KVNamespace;
const faults: KvFaults = {};

beforeAll(async () => {
  rig = await startRig();
  realKv = rig.env.WKRP_KV;
  rig.env = { ...rig.env, WKRP_KV: faultyKv(realKv, faults) };
});
afterAll(async () => {
  await rig.mf.dispose();
});
beforeEach(async () => {
  faults.failPut = undefined;
  faults.failGet = undefined;
  faults.failDelete = undefined;
  faults.delayMs = 0;
  await resetRig({ ...rig, env: { ...rig.env, WKRP_KV: realKv } });
});

async function signedIn(name = 'Session Person'): Promise<{ cookie: string; token: string }> {
  const res = await call(rig, 'POST', '/auth/register', { json: { name, role: 'contributor', generation: 'gen2' } });
  const cookie = res.headers.get('Set-Cookie')!.split(';')[0];
  return { cookie, token: cookie.split('=')[1] };
}
const me = (cookie: string) => call(rig, 'GET', '/auth/session/me', { cookie });
const logout = (cookie: string) => call(rig, 'POST', '/auth/logout', { cookie });

describe('session and logout under stock conditions', () => {
  it('S2 logout sent twice: both answer 200 and clear the cookie, and the session is dead', async () => {
    const { cookie } = await signedIn();
    const answers = await replayed(2, () => logout(cookie));
    for (const a of answers) {
      expect.soft(a.status).toBe(200);
      expect.soft(a.headers.get('Set-Cookie') ?? '', 'the answer clears the cookie').toMatch(/Max-Age=0|Expires=/i);
    }
    expect.soft((await me(cookie)).status, 'the session is dead after logout').toBe(401);
  });

  it('S3 logout racing four other requests on one session: no 5xx, and the session ends dead', async () => {
    const { cookie } = await signedIn();
    const answers = await atOnce(5, (i) => (i === 0 ? logout(cookie) : me(cookie)));
    const statuses = answers.map((a) => a.status);
    expect.soft(statuses.filter((s) => s >= 500), `statuses: ${statuses.join(',')}`).toEqual([]);
    expect.soft(answers[0].status).toBe(200);
    expect.soft((await me(cookie)).status, 'dead after the race').toBe(401);
  });

  it('S4a the idle edge: alive at exactly 7 days since last seen, dead one millisecond later', async () => {
    const kv = realKv;
    const t0 = 1_800_000_000_000;
    await storeSession(kv, 'idle-edge', newSessionData({ userId: 'u1', name: 'x', gen: 'gen2', brand_id: 'wkrp' }, t0));
    expect.soft((await validateSession(kv, 'idle-edge', t0 + SESSION_IDLE_MS)).ok, 'alive at the edge').toBe(true);
    await storeSession(kv, 'idle-edge2', newSessionData({ userId: 'u1', name: 'x', gen: 'gen2', brand_id: 'wkrp' }, t0));
    expect.soft((await validateSession(kv, 'idle-edge2', t0 + SESSION_IDLE_MS + 1)).ok, 'dead one millisecond after').toBe(false);
  });

  it('S4b the absolute edge: alive at exactly 30 days even if seen just now, dead one millisecond later', async () => {
    const kv = realKv;
    const t0 = 1_800_000_000_000;
    const base = { userId: 'u2', name: 'x', gen: 'gen2', brand_id: 'wkrp' };
    const aged = (seen: number) => ({ ...newSessionData(base, t0), lastSeenAt: seen });
    await storeSession(kv, 'abs-edge', aged(t0 + SESSION_ABSOLUTE_MS - 1000));
    expect.soft((await validateSession(kv, 'abs-edge', t0 + SESSION_ABSOLUTE_MS)).ok, 'alive at the edge').toBe(true);
    await storeSession(kv, 'abs-edge2', aged(t0 + SESSION_ABSOLUTE_MS - 1000));
    expect.soft((await validateSession(kv, 'abs-edge2', t0 + SESSION_ABSOLUTE_MS + 1)).ok, 'dead one millisecond after').toBe(false);
  });

  it('S5 the "last seen" stamp cannot be saved: the person is still signed in, not given a 5xx', async () => {
    const { cookie, token } = await signedIn();
    // Age the stamp two hours so the next read wants to save a new one.
    const key = `wkrp:session:${token}`;
    const stored = JSON.parse((await realKv.get(key))!) as { lastSeenAt: number };
    stored.lastSeenAt -= 2 * 60 * 60 * 1000;
    await realKv.put(key, JSON.stringify(stored), { expirationTtl: 3600 });
    faults.failPut = (k) => k.startsWith('wkrp:session:');
    const res = await me(cookie);
    faults.failPut = undefined;
    expect.soft(res.status, 'a failed stamp must not fail the request').toBe(200);
  });

  it('S5b a failed stamp is logged by class only, and S5c a legacy session whose backfill cannot be saved is not given a fresh 30 days', async () => {
    const logs: string[] = [];
    const { token } = await signedIn();
    const spy = vi.spyOn(console, 'log').mockImplementation((...a) => void logs.push(a.join(' ')));
    const key = `wkrp:session:${token}`;
    const stored = JSON.parse((await realKv.get(key))!) as Record<string, unknown>;
    stored.lastSeenAt = (stored.lastSeenAt as number) - 2 * 60 * 60 * 1000;
    await realKv.put(key, JSON.stringify(stored), { expirationTtl: 3600 });
    faults.failPut = (k) => k.startsWith('wkrp:session:');
    const ok = await validateSession(rig.env.WKRP_KV, token);
    expect.soft(ok.ok, 'a normal session survives a failed stamp').toBe(true);
    expect.soft(logs.some((l) => l.includes('SESSION_TOUCH_FAILED')), 'the failure is visible in the logs').toBe(true);
    expect.soft(logs.filter((l) => l.includes('SESSION_TOUCH_FAILED')).join('\n').includes(token), 'the failure line carries no token').toBe(false);
    // Legacy: no anchors at all. A failed backfill must not hand out a fresh createdAt.
    delete stored.createdAt;
    delete stored.lastSeenAt;
    await realKv.put(key, JSON.stringify(stored), { expirationTtl: 3600 });
    expect.soft(await validateSession(rig.env.WKRP_KV, token), 'a backfill that cannot be saved is unavailable, not a fresh 30 days').toEqual({ ok: false, reason: 'unavailable' });
    faults.failPut = undefined;
    spy.mockRestore();
  });

  it('S5d a legacy session whose backfill cannot be saved gets a clean 503 from the session route, never a raw 500', async () => {
    // An environment with no cutoff: staging refuses a session with no creation time outright (S5e).
    const stagingName = rig.env.WORKER_ENV;
    rig.env.WORKER_ENV = 'dev';
    const { cookie, token } = await signedIn();
    const key = `wkrp:session:${token}`;
    const stored = JSON.parse((await realKv.get(key))!) as Record<string, unknown>;
    delete stored.createdAt;
    delete stored.lastSeenAt;
    await realKv.put(key, JSON.stringify(stored), { expirationTtl: 3600 });
    faults.failPut = (k) => k.startsWith('wkrp:session:');
    const res = await me(cookie);
    faults.failPut = undefined;
    expect.soft(res.status, 'a clean, retryable answer').toBe(503);
    expect.soft(res.headers.get('Retry-After')).toBe('1');
    expect.soft(res.headers.get('Set-Cookie'), 'the cookie is kept').toBeNull();
    expect.soft((await me(cookie)).status, 'the retry works once writes work').toBe(200);
    rig.env.WORKER_ENV = stagingName;
  });

  it('S5e on staging a session with no creation time is refused like an unknown one', async () => {
    const { cookie, token } = await signedIn();
    const key = `wkrp:session:${token}`;
    const stored = JSON.parse((await realKv.get(key))!) as Record<string, unknown>;
    delete stored.createdAt;
    await realKv.put(key, JSON.stringify(stored), { expirationTtl: 3600 });
    expect.soft((await me(cookie)).status).toBe(401);
    expect.soft(await realKv.get(key), 'nothing is deleted').not.toBeNull();
  });

  it('S6 logout when the store cannot delete: a 503, the cookie kept, and a retry then ends the session', async () => {
    const { cookie } = await signedIn();
    faults.failDelete = (k) => k.startsWith('wkrp:session:');
    const failed = await logout(cookie);
    faults.failDelete = undefined;
    expect.soft(failed.status, 'not a 500').toBe(503);
    expect.soft(failed.headers.get('Set-Cookie'), 'the cookie is kept so the retry can work').toBeNull();
    expect.soft((await me(cookie)).status, 'the session still works after the failed logout').toBe(200);
    expect.soft((await logout(cookie)).status).toBe(200);
    expect.soft((await me(cookie)).status, 'the retry ended it').toBe(401);
  });
});

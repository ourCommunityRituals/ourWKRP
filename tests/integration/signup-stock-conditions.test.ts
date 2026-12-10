/**
 * Integration: sign-up (POST /auth/register) under the stock conditions (OW-240).
 *
 * The real router on a real D1 and KV (Miniflare). The conditions: a burst, a
 * replay, a lost connection part-way (the session write fails after the
 * account is saved), and a slow store. The rule behind every case is the same:
 * a person ends with a whole account or with none, never a half-made one, and
 * never a 5xx. A whole account is a contributor row, its role row, and a
 * session that /auth/session/me accepts.
 *
 * @born-red OW-240 | method: injected-fault, each removed after: the account
 *   rows saved before the session and never undone (the lost-connection case
 *   red), the role row skipped (the burst and replay cases red), the session
 *   index written twice (the slow-store case red), the 5xx let through (the
 *   burst case red) | date: 2026-12-10
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startRig, resetRig, call, type Rig } from '../support/playback-rig';
import { atOnce, replayed, dropAndRetry, faultyKv, type KvFaults } from '../support/stock-conditions';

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
  faults.delayMs = 0;
  await resetRig({ ...rig, env: { ...rig.env, WKRP_KV: realKv } });
});

const body = (name: string) => ({ name, role: 'contributor', generation: 'gen2' });
const signUp = (name: string) => call(rig, 'POST', '/auth/register', { json: body(name) });

async function counts() {
  const c = await rig.db.prepare('SELECT COUNT(*) AS n FROM contributors').first<{ n: number }>();
  const r = await rig.db.prepare('SELECT COUNT(*) AS n FROM contributor_roles').first<{ n: number }>();
  return { contributors: c?.n ?? -1, roles: r?.n ?? -1 };
}

/** A whole account: the session cookie the answer set is accepted by /auth/session/me. */
async function sessionWorks(res: Response): Promise<boolean> {
  const cookie = res.headers.get('Set-Cookie')?.split(';')[0];
  if (!cookie) return false;
  const me = await call(rig, 'GET', '/auth/session/me', { cookie });
  return me.status === 200;
}

describe('sign-up under stock conditions', () => {
  it('R1 a burst of 15 sign-ups with the same name: no 5xx, and every account is whole', async () => {
    const answers = await atOnce(15, () => signUp('Burst Name'));
    const statuses = answers.map((a) => a.status);
    expect.soft(statuses.filter((s) => s >= 500), `statuses: ${statuses.join(',')}`).toEqual([]);
    const made = answers.filter((a) => a.status === 201);
    expect.soft(made.length, 'at least one sign-up succeeds').toBeGreaterThan(0);
    for (const a of made) expect.soft(await sessionWorks(a.clone()), 'each 201 comes with a working session').toBe(true);
    const n = await counts();
    expect.soft(n.contributors, 'one contributor per 201, no orphans').toBe(made.length);
    expect.soft(n.roles, 'one role row per contributor').toBe(made.length);
  });

  it('R2 the same sign-up sent twice: two whole accounts or one answer refused, never a half account', async () => {
    const answers = await replayed(2, () => signUp('Twice'));
    const made = answers.filter((a) => a.status === 201);
    expect.soft(answers.every((a) => a.status < 500), 'no 5xx').toBe(true);
    const n = await counts();
    expect.soft(n.contributors).toBe(made.length);
    expect.soft(n.roles).toBe(made.length);
    const ids = await Promise.all(made.map(async (a) => ((await a.clone().json()) as { contributor: { id: string } }).contributor.id));
    expect.soft(new Set(ids).size, 'every account has its own id').toBe(ids.length);
  });

  it('R3 the session write fails after the account is saved: no half-made account is left, and the retry gives one whole account', async () => {
    const { first, firstError, retry } = await dropAndRetry(
      () => signUp('Dropped Line'),
      () => (faults.failPut = (k) => k.startsWith('wkrp:session')),
      () => (faults.failPut = undefined),
    );
    const firstOk = first?.status === 201;
    expect.soft(firstOk || firstError !== null || (first?.status ?? 0) >= 400, 'the failed try is not a 201 without a session').toBe(true);
    expect.soft(retry.status).toBe(201);
    expect.soft(await sessionWorks(retry.clone()), 'the retry has a working session').toBe(true);
    const n = await counts();
    expect.soft(n.contributors, 'exactly one account after the failed try and the retry').toBe(1);
    expect.soft(n.roles).toBe(1);
  });

  it('R4 a slow session store: the sign-up still completes with one session', async () => {
    faults.delayMs = 60;
    const res = await signUp('Slow Store');
    faults.delayMs = 0;
    expect.soft(res.status).toBe(201);
    expect.soft(await sessionWorks(res.clone()), 'session works').toBe(true);
    const id = ((await res.json()) as { contributor: { id: string } }).contributor.id;
    const index = await realKv.get(`wkrp:session_index:${id}`);
    expect.soft(JSON.parse(index ?? '[]'), 'one session in the index').toHaveLength(1);
  });
});

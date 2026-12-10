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
let realDb: D1Database;
const faults: KvFaults = {};
const dbFaults: { failBatch: boolean } = { failBatch: false };
const kvDeleteFaults: { fail: boolean } = { fail: false };

/** A D1 whose batch can be made to fail (a connection lost while saving the account). */
function faultyDb(real: D1Database): D1Database {
  return new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === 'batch') {
        return async (...args: unknown[]) => {
          if (dbFaults.failBatch) throw new Error('injected D1 batch failure');
          return (target.batch as (...a: unknown[]) => Promise<unknown>)(...args);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as D1Database;
}

beforeAll(async () => {
  rig = await startRig();
  realKv = rig.env.WKRP_KV;
  realDb = rig.env.WKRP_DB;
  const kv = faultyKv(realKv, faults);
  const baseDelete = kv.delete.bind(kv);
  (kv as unknown as { delete: typeof kv.delete }).delete = async (key: string) => {
    if (kvDeleteFaults.fail) throw new Error('injected KV delete failure');
    return baseDelete(key);
  };
  rig.env = { ...rig.env, WKRP_KV: kv, WKRP_DB: faultyDb(realDb) };
});
afterAll(async () => {
  await rig.mf.dispose();
});
beforeEach(async () => {
  faults.failPut = undefined;
  faults.failGet = undefined;
  faults.delayMs = 0;
  dbFaults.failBatch = false;
  kvDeleteFaults.fail = false;
  await resetRig({ ...rig, env: { ...rig.env, WKRP_KV: realKv, WKRP_DB: realDb } });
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


/** The log lines a run writes, one string. */
async function logOf(run: () => Promise<unknown>): Promise<string> {
  const logged: string[] = [];
  const spy = (...a: unknown[]) => void logged.push(a.map(String).join(' '));
  const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  console.log = console.info = console.warn = console.error = spy;
  try {
    await run();
  } finally {
    Object.assign(console, orig);
  }
  return logged.join('\n');
}
const leftoverKeys = async () => (await realKv.list({ prefix: 'wkrp:session' })).keys.map((k) => k.name);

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

  it('R5 while the session write is failing, the new profile is never visible to anyone else', async () => {
    faults.failPut = (k) => k.startsWith('wkrp:session');
    let done = false;
    const seen: string[] = [];
    const watcher = (async () => {
      while (!done) {
        const rows = await realDb.prepare('SELECT id FROM contributors').all<{ id: string }>();
        for (const r of rows.results) {
          seen.push(r.id);
          const page = await call(rig, 'GET', `/api/contributors/${r.id}`);
          expect.soft(page.status, `profile ${r.id} was readable by the public during a failing sign-up`).not.toBe(200);
        }
        await new Promise((r) => setTimeout(r, 0));
      }
    })();
    const res = await signUp('Not Yet Visible');
    done = true;
    await watcher;
    expect.soft(res.status).toBe(503);
    expect.soft(seen, 'no account row exists at any moment of a failed sign-up').toEqual([]);
  });

  it('R6 the account save itself fails: a 503 with no cookie, no rows, and no 500', async () => {
    dbFaults.failBatch = true;
    const res = await signUp('Save Fails');
    expect.soft(res.status).toBe(503);
    expect.soft(res.headers.get('Set-Cookie'), 'no cookie on a failed sign-up').toBeNull();
    const n = await counts();
    expect.soft(n).toEqual({ contributors: 0, roles: 0 });
  });

  it('R7 the account save fails and the cleanup of the session also fails: still a 503, never a throw', async () => {
    dbFaults.failBatch = true;
    kvDeleteFaults.fail = true;
    const res = await signUp('Both Fail');
    expect.soft(res.status).toBe(503);
    expect.soft(res.headers.get('Set-Cookie')).toBeNull();
  });

  it('R8 the log of a failed sign-up holds the error class only, never the name or the error text', async () => {
    faults.failPut = (k) => k.startsWith('wkrp:session');
    const logged: string[] = [];
    const spy = (...a: unknown[]) => void logged.push(a.map(String).join(' '));
    const orig = { log: console.log, warn: console.warn, error: console.error };
    console.log = console.warn = console.error = spy;
    try {
      await signUp('Secret Name 12345');
    } finally {
      Object.assign(console, orig);
    }
    const all = logged.join('\n');
    expect.soft(all, 'the name must not reach the log').not.toContain('Secret Name 12345');
    expect.soft(all, 'the injected error text must not reach the log').not.toContain('injected KV put failure');
  });

  it('R9 a failed sign-up says so plainly: the 503 body, its headers, and no session or index key left behind', async () => {
    dbFaults.failBatch = true;
    const before = await leftoverKeys();
    let res: Response | undefined;
    const logged = await logOf(async () => {
      res = await signUp('Plain Answer');
    });
    dbFaults.failBatch = false;
    expect.soft(res!.status).toBe(503);
    expect.soft(res!.headers.get('Retry-After'), 'tells the client to retry').toBe('1');
    expect.soft(res!.headers.get('Content-Type')).toBe('application/json');
    expect.soft(await res!.json()).toEqual({
      ok: false,
      code: 'SESSION_UNAVAILABLE',
      error: 'We could not finish signing you up. Nothing was saved. Please try again.',
    });
    expect.soft((await leftoverKeys()).filter((k) => !before.includes(k)), 'the session and its index are removed').toEqual([]);
    expect.soft(logged, 'the failure is logged with the error class').toMatch(/REGISTER_FAILED[^\n]*"error":"Error"/);
    expect.soft(logged, 'and with the account id').toMatch(/REGISTER_FAILED[^\n]*"id":"[0-9a-f-]{36}"/);
  });

  it('R10 when the cleanup also fails, that is logged with the id', async () => {
    dbFaults.failBatch = true;
    const saved = rig.env;
    rig.env = {
      ...rig.env,
      WKRP_KV: new Proxy(rig.env.WKRP_KV, {
        get(target, prop, receiver) {
          if (prop === 'delete') return async () => { throw new Error('injected KV delete failure'); };
          const v = Reflect.get(target, prop, receiver);
          return typeof v === 'function' ? v.bind(target) : v;
        },
      }),
    };
    let logged = '';
    try {
      logged = await logOf(() => signUp('Cleanup Fails'));
    } finally {
      rig.env = saved;
    }
    expect.soft(logged).toMatch(/REGISTER_CLEANUP_FAILED[^\n]*"id":"[0-9a-f-]{36}"/);
  });

  it('R11 a good sign-up answers 201 JSON that sends the person to the catalog, and logs the id and brand', async () => {
    let res: Response | undefined;
    const logged = await logOf(async () => {
      res = await signUp('All Good');
    });
    expect.soft(res!.status).toBe(201);
    expect.soft(res!.headers.get('Content-Type')).toBe('application/json');
    const out = (await res!.json()) as { ok: boolean; redirect: string; contributor: { id: string } };
    expect.soft(out.ok).toBe(true);
    expect.soft(out.redirect).toBe('/catalog');
    const line = logged.split('\n').find((l) => l.includes('REGISTER_SUCCESS')) ?? '';
    expect.soft(line, 'the success line carries the id').toContain(out.contributor.id);
    expect.soft(line, 'and the brand').toContain('brand_id');
  });

  it('R12 the session cookie is Secure in production and not on staging', async () => {
    const staging = await signUp('On Staging');
    expect.soft(staging.headers.get('Set-Cookie')).not.toContain('Secure');
    const saved = rig.env;
    rig.env = { ...rig.env, WORKER_ENV: 'production' };
    try {
      const prod = await signUp('In Production');
      expect.soft(prod.status).toBe(201);
      expect.soft(prod.headers.get('Set-Cookie')).toContain('Secure');
    } finally {
      rig.env = saved;
    }
  });
});


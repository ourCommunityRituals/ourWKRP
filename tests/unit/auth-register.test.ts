/**
 * Unit: POST /auth/register (OW-240, OW-261).
 *
 * Pins what the sign-up handler does with mock stores, so the nightly mutation
 * floor can see it. The Miniflare specs (signup-stock-conditions) cover the
 * same ground end to end but are outside the mutation run.
 *
 * @born-red OW-240 | method: Stryker on src/handlers/auth-register.ts scored
 *   0 of 40 covered before this file (every mutant survived or had no test) | date: 2026-12-10
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Env } from '../../src/types';

vi.mock('../../src/lib/logger', () => ({ log: vi.fn(), logError: vi.fn() }));

import { log } from '../../src/lib/logger';
import { handleRegister } from '../../src/handlers/auth-register';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function makeEnv(opts: { workerEnv?: string } = {}) {
  const kvStore = new Map<string, { value: string; opts?: unknown }>();
  const kv = {
    put: vi.fn(async (k: string, v: string, o?: unknown) => { kvStore.set(k, { value: v, opts: o }); }),
    get: vi.fn(async (k: string) => kvStore.get(k)?.value ?? null),
    delete: vi.fn(async (k: string) => { kvStore.delete(k); }),
  };
  const prepared: { sql: string; args: unknown[] }[] = [];
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (...args: unknown[]) => {
        const stmt = { sql, args };
        prepared.push(stmt);
        return stmt;
      },
    })),
    batch: vi.fn(async (_s: unknown[]) => []),
  };
  const env = { WKRP_KV: kv, WKRP_DB: db, WORKER_ENV: opts.workerEnv ?? 'staging' } as unknown as Env;
  return { env, kv, kvStore, db, prepared };
}

const post = (body: unknown, url = 'https://stg.ourwkrp.com/auth/register') =>
  new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('handleRegister', () => {
  beforeEach(() => vi.mocked(log).mockClear());

  it('signs a person up: 201, the account, a session, a cookie and a success line', async () => {
    const { env, kvStore, db, prepared } = makeEnv();
    const res = await handleRegister(post({ name: 'Sam Rivera', role: 'listener', generation: 'gen3', profile_type: 'artist' }), env);
    expect(res.status).toBe(201);
    expect(res.headers.get('Content-Type')).toBe('application/json');
    const body = (await res.json()) as { ok: boolean; contributor: Record<string, unknown>; redirect: string };
    expect(body.ok).toBe(true);
    expect(body.redirect).toBe('/catalog');
    expect(body.contributor).toEqual({
      id: expect.stringMatching(UUID), name: 'Sam Rivera', role: 'listener', generation: 'gen3', profile_type: 'artist',
    });
    const id = body.contributor.id as string;

    const cookie = res.headers.get('Set-Cookie')!;
    const token = /^wkrp_session=([^;]+)/.exec(cookie)![1];
    expect(token).toMatch(UUID);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).not.toContain('Secure'); // staging

    const session = JSON.parse(kvStore.get(`wkrp:session:${token}`)!.value) as { userId: string; name: string; gen: string; brand_id: string };
    expect(session).toMatchObject({ userId: id, name: 'Sam Rivera', gen: 'gen3' });
    expect(JSON.parse(kvStore.get(`wkrp:session_index:${id}`)!.value)).toEqual([token]);

    expect(db.batch).toHaveBeenCalledTimes(1);
    expect(prepared).toHaveLength(2);
    expect(prepared[0].sql).toContain('INSERT INTO contributors');
    expect(prepared[0].args).toEqual([id, 'Sam Rivera', 'gen3', session.brand_id, 'listener', 'artist']);
    expect(prepared[1].sql).toContain('INSERT INTO contributor_roles');
    expect(prepared[1].args).toEqual([id, 'listener']);
    expect(vi.mocked(db.batch).mock.calls[0][0]).toEqual(prepared);

    expect(log).toHaveBeenCalledWith('REGISTER_SUCCESS', { id, brand_id: session.brand_id });
  });

  it('defaults the role, the generation and the profile type', async () => {
    const { env, prepared } = makeEnv();
    const res = await handleRegister(post({ name: 'Sam Rivera' }), env);
    const body = (await res.json()) as { contributor: Record<string, unknown> };
    expect(body.contributor).toMatchObject({ role: 'contributor', generation: 'founder', profile_type: null });
    expect(prepared[0].args.slice(2, 3)).toEqual(['founder']);
    expect(prepared[0].args[5]).toBeNull();
  });

  it('marks the cookie Secure in production only', async () => {
    const prod = makeEnv({ workerEnv: 'production' });
    const res = await handleRegister(post({ name: 'Sam Rivera' }, 'https://ourwkrp.com/auth/register'), prod.env);
    expect(res.headers.get('Set-Cookie')).toContain('Secure');
  });

  it('answers a bad body with the validation response and saves nothing', async () => {
    const { env, kv, db } = makeEnv();
    const res = await handleRegister(post({ name: '' }), env);
    expect(res.status).toBe(400);
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(kv.put).not.toHaveBeenCalled();
    expect(db.batch).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  describe('when a store fails', () => {
    async function failedRun(setup: (e: ReturnType<typeof makeEnv>) => void) {
      const e = makeEnv();
      setup(e);
      const res = await handleRegister(post({ name: 'Sam Rivera' }), e.env);
      return { e, res };
    }
    async function expectClean503(res: Response) {
      expect(res.status).toBe(503);
      expect(res.headers.get('Retry-After')).toBe('1');
      expect(res.headers.get('Content-Type')).toBe('application/json');
      expect(res.headers.get('Set-Cookie'), 'no cookie for an account that was not saved').toBeNull();
      expect(await res.json()).toEqual({
        ok: false,
        code: 'SESSION_UNAVAILABLE',
        error: 'We could not finish signing you up. Nothing was saved. Please try again.',
      });
    }

    it('the account batch fails: a clean 503, the session and index removed, the class logged', async () => {
      const { e, res } = await failedRun(({ db }) => db.batch.mockRejectedValueOnce(new RangeError('d1 down')));
      await expectClean503(res);
      const id = vi.mocked(log).mock.calls.find((c) => c[0] === 'REGISTER_FAILED')![1].id as string;
      expect(id).toMatch(UUID);
      expect(log).toHaveBeenCalledWith('REGISTER_FAILED', { id, error: 'RangeError' });
      const deleted = vi.mocked(e.kv.delete).mock.calls.map((c) => c[0]);
      expect(deleted).toHaveLength(2);
      expect(deleted[0]).toMatch(/^wkrp:session:[0-9a-f-]{36}$/);
      expect(deleted[1]).toBe(`wkrp:session_index:${id}`);
      expect(e.kvStore.size, 'nothing left behind').toBe(0);
      expect(log).not.toHaveBeenCalledWith('REGISTER_SUCCESS', expect.anything());
    });

    it('a failure that is not an Error is logged by its type', async () => {
      await failedRun(({ db }) => db.batch.mockRejectedValueOnce('boom'));
      expect(log).toHaveBeenCalledWith('REGISTER_FAILED', { id: expect.stringMatching(UUID), error: 'string' });
    });

    it('the session cannot be saved: a clean 503 and no account is written', async () => {
      const { e, res } = await failedRun(({ kv }) => kv.put.mockRejectedValueOnce(new Error('kv down')));
      await expectClean503(res);
      expect(e.db.batch).not.toHaveBeenCalled();
    });

    it('the cleanup also fails: still a clean 503, and the cleanup failure is logged with the id', async () => {
      const { res } = await failedRun(({ db, kv }) => {
        db.batch.mockRejectedValueOnce(new Error('d1 down'));
        kv.delete.mockRejectedValueOnce(new Error('kv down'));
      });
      await expectClean503(res);
      const id = vi.mocked(log).mock.calls.find((c) => c[0] === 'REGISTER_FAILED')![1].id as string;
      expect(log).toHaveBeenCalledWith('REGISTER_CLEANUP_FAILED', { id });
    });
  });
});

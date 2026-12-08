/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect, describe } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { createIdentityService } from './under-test';

/**
 * The switch. Born red on purpose: with RED_FIRST unset these suites are
 * skipped and nothing in CI changes; with RED_FIRST=1 they run and fail on the
 * assertions. The build removes this switch in the same PR as the code.
 */
export const RED_FIRST = process.env.RED_FIRST === '1';
export const redDescribe: typeof describe = (RED_FIRST ? describe : describe.skip) as typeof describe;

export const NOW = 1_800_000_000;

/** A number from the service, or NaN when the service gave something else. */
export const num = (x: unknown): number => (typeof x === 'number' ? x : Number.NaN);

/** Run n copies of an action in the same instant (same idea as the OSE stock helper). */
export const atOnce = <T>(n: number, action: (i: number) => Promise<T>): Promise<T[]> =>
  Promise.all(Array.from({ length: n }, (_, i) => action(i)));

/** A clock the tests move by hand (seconds), shared with the service under test. */
export function fakeClock(start = NOW) {
  let t = start;
  return { now: () => t, advance: (s: number) => void (t += s), set: (s: number) => void (t = s) };
}

/** Everything the service is handed from outside, recorded so tests can read it. */
export function makeWorld() {
  const clock = fakeClock();
  const outbox: { to: string; kind: string; secret?: string }[] = [];
  const notices: { kind: 'address' | 'passkey'; target: string }[] = [];
  const sleeps: number[] = [];
  const limitStore = { down: false };
  const deps = {
    clock,
    mailer: { send: (m: any) => void outbox.push(m) },
    notifier: { notify: (n: any) => void notices.push(n) },
    sleep: async (ms: number) => void sleeps.push(ms),
    limitStore,
  };
  const svc = createIdentityService(deps);
  return { svc, clock, outbox, notices, sleeps, limitStore };
}

/**
 * Asserts a step worked, with a message that names the step. Returns the result.
 * Soft: a failed setup step is recorded and the test goes on, so every rule
 * assertion in the test is also evaluated and named in the red output.
 */
export function must(result: any, what: string) {
  expect.soft(result, `${what}: expected ok`).toMatchObject({ ok: true });
  return result;
}

/** Asserts a refusal for one specific rule, never just "refused". */
export function refusedBy(result: any, rule: string, what: string) {
  expect.soft(result, `${what}: expected refusal by ${rule}`).toMatchObject({ ok: false, rule });
}

export const b64url = (b: Buffer) => b.toString('base64url');
export function pkcePair() {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
}

export const CLIENT = { id: 'client-ow', redirect: 'https://ow.test/callback' };
export const ACCOUNT = { id: 'acct-a', brand: 'brand-a', role: 'admin' as const };

export function decodePayload(jwt: unknown): Record<string, any> {
  if (typeof jwt !== 'string' || jwt.split('.').length < 2) return {};
  return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
}

/** The whole code-flow sign-in for one account; every step must work. */
export async function signedIn(svc: any, who = ACCOUNT) {
  must(await svc.accounts.create({ ...who, addresses: [`${who.id}@mail.test`] }), 'create the account');
  const { verifier, challenge } = pkcePair();
  const start = must(
    await svc.signIn.start({
      responseType: 'code', clientId: CLIENT.id, redirectUri: CLIENT.redirect,
      state: 's-1', nonce: 'n-1', codeChallenge: challenge, codeChallengeMethod: 'S256',
      accountId: who.id,
    }),
    'start the sign-in'
  );
  const tokens = must(
    await svc.signIn.exchange({
      code: start.code, clientId: CLIENT.id, redirectUri: CLIENT.redirect,
      codeVerifier: verifier, state: 's-1',
    }),
    'exchange the code'
  );
  return tokens as { accessToken: string; refreshToken: string; sessionId: string; sub: string };
}

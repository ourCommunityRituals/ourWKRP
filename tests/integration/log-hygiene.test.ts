/**
 * Integration: log hygiene (OW-263).
 *
 * A request that carries a session cookie writes no log line that holds the
 * token, any piece of it, or a storage key built from it.
 *
 * @born-red OW-263 | method: red on main before the change (key and token
 *   prefix in the lines) | date: 2026-12-10
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startRig, resetRig, call, type Rig } from '../support/playback-rig';

let rig: Rig;
beforeAll(async () => {
  rig = await startRig();
});
afterAll(async () => {
  await rig.mf.dispose();
});
beforeEach(async () => {
  await resetRig(rig);
});

async function linesOf(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const spy = (...a: unknown[]) => void lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  console.log = console.info = console.warn = console.error = spy;
  try {
    await run();
  } finally {
    Object.assign(console, orig);
  }
  return lines;
}

describe('log hygiene', () => {
  it('requests that carry a session cookie never log the token, a piece of it, or a key built from it', async () => {
    let token = '';
    let cookie = '';
    const lines = await linesOf(async () => {
      const reg = await call(rig, 'POST', '/auth/register', { json: { name: 'Hygiene Check', role: 'contributor', generation: 'gen2' } });
      cookie = reg.headers.get('Set-Cookie')!.split(';')[0];
      token = cookie.split('=')[1];
      await call(rig, 'GET', '/auth/session/me', { cookie });
      await call(rig, 'POST', '/auth/logout', { cookie });
      await call(rig, 'GET', '/auth/session/me', { cookie }); // now a dead session
      await call(rig, 'GET', '/auth/session/me', { cookie: `${cookie.split('=')[0]}=CANARYdeadbeef0123456789abcdef` });
    });
    expect.soft(token.length, 'the rig gave a real token').toBeGreaterThan(16);
    const all = lines.join('\n');
    expect.soft(lines.length, 'the request wrote log lines to check').toBeGreaterThan(0);
    expect.soft(all, 'the whole token').not.toContain(token);
    expect.soft(all, 'the first 8 characters of the token').not.toContain(token.slice(0, 8));
    expect.soft(all, 'a session storage key with its token').not.toMatch(/wkrp:session:(?!\[redacted\])/);
    expect.soft(all, 'the canary of the dead cookie').not.toContain('CANARY');
    expect.soft(all, 'an auth-state key with its value').not.toMatch(/wkrp:auth:(?!\[redacted\])/);
  });
});

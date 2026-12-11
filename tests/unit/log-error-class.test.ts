/**
 * OW-264: an error line carries the error class and a short stable code, never the
 * message or the stack. A message can hold a provider's response body, a key or a
 * name; a stack holds file paths and, through the message, the same.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { logError } from '../../src/lib/logger';
import { exchangeCodeForTokens } from '../../src/auth/spotify-oauth';
import { getUserInfo, getSession } from '../../src/lastfm/client';

const CANARY = 'CANARY-ACCOUNT-DETAIL-7731';

function errorLines(fn: () => void | Promise<void>): Promise<string> {
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const out = vi.spyOn(console, 'log').mockImplementation(() => {});
  return Promise.resolve(fn()).catch(() => {}).then(() => {
    const text = [...err.mock.calls, ...out.mock.calls].map((c) => String(c[0])).join('\n');
    err.mockRestore(); out.mockRestore();
    return text;
  });
}

afterEach(() => vi.restoreAllMocks());

describe('logError writes class and code only', () => {
  it('drops the message and the stack, keeps the class', async () => {
    const text = await errorLines(() => logError('X_FAILED', new RangeError(`bad ${CANARY}`)));
    expect(text).not.toContain(CANARY);
    expect(text).not.toContain('stack');
    expect(text).not.toContain('at ');
    expect(JSON.parse(text).error).toBe('RangeError');
  });

  it('keeps a short stable code when the error has one', async () => {
    const e = Object.assign(new Error(CANARY), { code: 'SQLITE_BUSY' });
    const text = await errorLines(() => logError('X_FAILED', e));
    expect(JSON.parse(text).error_code).toBe('SQLITE_BUSY');
    expect(text).not.toContain(CANARY);
  });

  it('refuses a code that is not short and stable, and a non-error value', async () => {
    const e = Object.assign(new Error('m'), { code: `free text ${CANARY}` });
    const t1 = await errorLines(() => logError('X_FAILED', e));
    expect(t1).not.toContain(CANARY);
    expect(JSON.parse(t1).error_code).toBeUndefined();
    const t2 = await errorLines(() => logError('X_FAILED', `thrown string ${CANARY}`));
    expect(t2).not.toContain(CANARY);
    expect(JSON.parse(t2).error).toBe('NonError');
  });

  it('refuses a class name that is not a plain identifier', async () => {
    const e = new Error('m');
    e.name = `Weird ${CANARY}`;
    const text = await errorLines(() => logError('X_FAILED', e));
    expect(text).not.toContain(CANARY);
    expect(JSON.parse(text).error).toBe('Error');
  });
});

describe('provider response bodies never reach a message or a log', () => {
  it('Spotify token exchange failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`{"error_description":"${CANARY}"}`, { status: 400 })));
    let thrown: unknown;
    const text = await errorLines(async () => {
      try { await exchangeCodeForTokens('c', 'id', 'https://x.test/cb', 'v'); } catch (e) { thrown = e; throw e; }
    });
    expect(String((thrown as Error).message)).not.toContain(CANARY);
    expect(text).not.toContain(CANARY);
    vi.unstubAllGlobals();
  });

  it('Last.fm HTTP error and in-body error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`body ${CANARY}`, { status: 403 })));
    let thrown: unknown;
    const t1 = await errorLines(async () => {
      try { await getUserInfo('someone', 'key'); } catch (e) { thrown = e; throw e; }
    });
    expect(String((thrown as Error).message)).not.toContain(CANARY);
    expect(t1).not.toContain(CANARY);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 6, message: CANARY })));
    thrown = undefined;
    await errorLines(async () => {
      try { await getUserInfo('someone', 'key'); } catch (e) { thrown = e; throw e; }
    });
    expect(String((thrown as Error).message)).not.toContain(CANARY);
    vi.unstubAllGlobals();
  });
  it('Last.fm session failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 4, message: CANARY })));
    let thrown: unknown;
    await errorLines(async () => {
      try { await getSession('t', 'key', 'secret'); } catch (e) { thrown = e; throw e; }
    });
    expect(String((thrown as Error).message)).not.toContain(CANARY);
    vi.unstubAllGlobals();
  });
});

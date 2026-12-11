/**
 * Unit tests: the entry point's unhandled-error log line.
 *
 * A query string can carry credentials (the OAuth callback's code and state, for one). When a
 * route throws, the entry point logs the request, and that line goes to retained Workers Logs.
 * It must keep the origin and path for debugging and drop the query and fragment.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

const mockRoute = vi.fn();
vi.mock('../../src/router', () => ({ route: (...a: unknown[]) => mockRoute(...a) }));
vi.mock('../../src/lib/rate-limiter-do', () => ({ RateLimiterDO: class {} }));

import worker from '../../src/index';

afterEach(() => vi.restoreAllMocks());

async function unhandledLine(url: string): Promise<{ text: string; payload: Record<string, unknown> }> {
  mockRoute.mockRejectedValueOnce(new Error('kv unavailable'));
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const res = await worker.fetch(new Request(url), {} as never, {} as never);
  expect(res.status).toBe(500);
  const text = spy.mock.calls.map((c) => String(c[0])).join('\n');
  return { text, payload: JSON.parse(String(spy.mock.calls[0][0])) };
}

describe('unhandled error log line', () => {
  it('drops the OAuth code and state from the logged URL', async () => {
    const { text, payload } = await unhandledLine(
      'https://wkrp.example.test/auth/callback?code=PLANTED-CODE-123&state=PLANTED-STATE-456',
    );
    expect(text).not.toContain('PLANTED-CODE-123');
    expect(text).not.toContain('PLANTED-STATE-456');
    expect(payload.route).toBe('/auth/callback');
    expect(payload.type).toBe('UNHANDLED_ERROR');
  });

  it('drops a fragment and any other query parameter', async () => {
    const { text, payload } = await unhandledLine('https://wkrp.example.test/import/c1?token=PLANTED-T#PLANTED-F');
    expect(text).not.toContain('PLANTED-T');
    expect(text).not.toContain('PLANTED-F');
    expect(payload.route).toBe('/import/:contributorId');
    expect(payload.url).toBeUndefined();
  });

  it('keeps the method and the error class, not the message', async () => {
    const { payload } = await unhandledLine('https://wkrp.example.test/health');
    expect(payload.method).toBe('GET');
    expect(payload.error).toBe('Error');
    expect(JSON.stringify(payload)).not.toContain('kv unavailable');
  });
});

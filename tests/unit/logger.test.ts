import { describe, it, expect, vi, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { log, logError, REDACT_KEYS } from '../../src/lib/logger';

function captureLog(fn: () => void): Record<string, unknown> {
  const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
  fn();
  const payload = JSON.parse(spy.mock.calls[0][0] as string);
  spy.mockRestore();
  return payload;
}

function captureError(fn: () => void): Record<string, unknown> {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  fn();
  const payload = JSON.parse(spy.mock.calls[0][0] as string);
  spy.mockRestore();
  return payload;
}

afterEach(() => vi.restoreAllMocks());

describe('logger redaction', () => {
  it('redacts credentials and PII keys', () => {
    const out = captureLog(() => log('TEST', {
      access_token: 'secret-abc',
      refresh_token: 'refresh-xyz',
      display_name: 'Sample Person',
      email: 'person@example.com',
      brand_id: 'wkrp',
    }));
    expect(out.access_token).toBe('[redacted]');
    expect(out.refresh_token).toBe('[redacted]');
    expect(out.display_name).toBe('[redacted]');
    expect(out.email).toBe('[redacted]');
    expect(out.brand_id).toBe('wkrp'); // non-sensitive passes through
  });

  it('redacts raw SQL diagnostics and user search terms', () => {
    const out = captureLog(() => log('CATALOG', {
      sql: 'SELECT * FROM tracks WHERE artist = ?',
      binds: ['Radiohead'],
      q: 'sensitive search',
      conditions: 3,
    }));
    expect(out.sql).toBe('[redacted]');
    expect(out.binds).toBe('[redacted]');
    expect(out.q).toBe('[redacted]');
    expect(out.conditions).toBe(3);
  });

  it('redacts nested sensitive values', () => {
    const out = captureLog(() => log('NESTED', {
      profile: { display_name: 'Matt', id: 'abc123' },
    }));
    expect((out.profile as Record<string, unknown>).display_name).toBe('[redacted]');
    expect((out.profile as Record<string, unknown>).id).toBe('abc123');
  });

  it('redacts context passed to logError', () => {
    const out = captureError(() => logError('ERR', new Error('boom'), { email: 'x@y.com', code: 500 }));
    expect(out.email).toBe('[redacted]');
    expect(out.code).toBe(500);
    expect(out.error).toBe('Error');
    expect(JSON.stringify(out)).not.toContain('boom');
  });
});

describe('logger redaction: names and usernames', () => {
  it('redacts a contributor name, a username and a Last.fm username', () => {
    // An event type with no allowlist entry (OW-262): this case pins the key-name redactor,
    // which stays as the second layer under the per-event allowlist.
    const out = captureLog(() => log('TEST', {
      id: 'c-1', name: 'Sample Person', username: 'sample', lastfm_username: 'sample-fm', role: 'contributor',
    }));
    expect(out.name).toBe('[redacted]');
    expect(out.username).toBe('[redacted]');
    expect(out.lastfm_username).toBe('[redacted]');
    expect(out.id).toBe('c-1'); // opaque ids pass through
    expect(out.role).toBe('contributor');
  });

  // Derived: every key any log() call in src/ passes that names a person must
  // be on the redaction list, so a new log line cannot carry one unnoticed.
  it('every person-naming key used in a src/ log() call is redacted', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(join(__dirname, '../../src'));
    const keys = new Set<string>();
    const call = /\blog(?:Error)?\(\s*'[A-Z_]+'\s*,[^{]*\{([^}]*)\}/g;
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(call)) {
        for (const k of m[1].matchAll(/(?:^|[,{\s])(\w+)\s*(?=[:,]|$)/g)) keys.add(k[1]);
      }
    }
    expect(keys.size, 'the scan found no log payload keys').toBeGreaterThan(10);
    const personal = [...keys].filter(
      (k) => /(^|_)(name|username|email)$/i.test(k) && !/^(playlist|venue|event|track|artist)_?name$/i.test(k)
    );
    // Since OW-262 no src log call carries a person-naming key at all (the allowlist forbids
    // it), so the scan's eyes are proved on a planted call instead of on src.
    const planted = [...`log('X', { name: n, display_name: d })`.matchAll(call)].flatMap((m) =>
      [...m[1].matchAll(/(?:^|[,{\s])(\w+)\s*(?=[:,]|$)/g)].map((k) => k[1]));
    expect(planted, 'the scan is blind').toEqual(expect.arrayContaining(['name', 'display_name']));
    expect(personal.filter((k) => !REDACT_KEYS.has(k.toLowerCase()))).toEqual([]);
  });
});

describe('logger masks credential-bearing KV keys', () => {
  it('masks the token in a session key but keeps the prefix', () => {
    const out = captureLog(() => log('KV_HIT', { key: 'wkrp:session:tok-abc123' }));
    expect(out.key).toBe('wkrp:session:[redacted]');
    expect(JSON.stringify(out)).not.toContain('tok-abc123');
  });

  it('masks the state value in an auth key', () => {
    const out = captureLog(() => log('KV_WRITE', { key: 'wkrp:auth:state-xyz', ttl: 600 }));
    expect(out.key).toBe('wkrp:auth:[redacted]');
    expect(out.ttl).toBe(600);
  });

  it('masks credential keys nested in arrays and error context', () => {
    const out = captureError(() => logError('KV_FAIL', new Error('boom'), { keys: ['wkrp:session:tok-1'] }));
    expect(out.keys).toEqual(['wkrp:session:[redacted]']);
  });

  it('leaves keys that hold only opaque ids alone', () => {
    const out = captureLog(() => log('KV_HIT', { key: 'wkrp:session_index:contrib-9' }));
    expect(out.key).toBe('wkrp:session_index:contrib-9');
  });

  it('planted fault: a session token logged through kv-storage never reaches the log line', async () => {
    const { storeSession, getSession } = await import('../../src/lib/kv-storage');
    const kv = { put: async () => {}, get: async () => null } as unknown as KVNamespace;
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await storeSession(kv, 'tok-planted-777', { contributorId: 'c1' } as never);
    await getSession(kv, 'tok-planted-777');
    const lines = spy.mock.calls.map((c) => String(c[0])).join('\n');
    spy.mockRestore();
    expect(lines).toContain('wkrp:session:[redacted]');
    expect(lines).not.toContain('tok-planted-777');
  });
});

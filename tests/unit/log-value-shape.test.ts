/**
 * Unit: value-shape checks on allowed log keys, and a guard against error text in logs
 * (OW-265, OW-264 follow-up).
 *
 * The allowlist (OW-262) keeps keys out. A key that is allowed can still hold free text
 * when a caller puts some in it. Each such key now has a shape; a value that does not fit
 * is replaced, never logged. A guard scan fails if any src file hands `.message` or
 * `.stack` to a log call or to console, so a new leak goes red here first.
 *
 * @born-red OW-265 | method: red on main before the shape table existed (a canary in each
 *   key reached the line); the guard scan was red on a planted `log('X', { m: e.message })`
 *   in a scratch copy | date: 2026-12-11
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { log } from '../../src/lib/logger';
import { importCsv } from '../../src/import/csv-engine';
import type { Env } from '../../src/types';

afterEach(() => vi.restoreAllMocks());

const CANARY = 'CANARY free text 4410';

function line(type: string, data: Record<string, unknown>): string {
  const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
  log(type, data);
  const text = String(spy.mock.calls[0][0]);
  spy.mockRestore();
  return text;
}

describe('an allowed key that holds free text is replaced', () => {
  const cases: [string, string][] = [
    ['CATALOG_QUERY', 'brand_id'],
    ['CATALOG_QUERY', 'conditions'],
    ['CATALOG_QUERY', 'limit'],
    ['CATALOG_EXPORT', 'user'],
    ['CATALOG_EXPORT', 'format'],
    ['AUTH_START_INVALID', 'reason'],
    ['LINKED_ACCOUNT_CONFLICT', 'reason'],
    ['LINKED_ACCOUNT_CONFLICT', 'platform'],
    ['CSRF_ORIGIN_BLOCKED', 'origin'],
    ['CSRF_ORIGIN_BLOCKED', 'method'],
  ];
  for (const [type, key] of cases) {
    it(`${type}.${key}`, () => {
      const text = line(type, { [key]: CANARY });
      expect(text).not.toContain(CANARY);
    });
  }

  it('values of the right shape pass through unchanged', () => {
    const t1 = JSON.parse(line('CSRF_ORIGIN_BLOCKED', { method: 'POST', origin: 'https://evil.example', path: '/x' }));
    expect(t1.origin).toBe('https://evil.example');
    expect(t1.method).toBe('POST');
    const t2 = JSON.parse(line('CATALOG_QUERY', { conditions: 2, has_search: true, brand_id: 'wkrp', limit: 50 }));
    expect([t2.conditions, t2.has_search, t2.brand_id, t2.limit]).toEqual([2, true, 'wkrp', 50]);
    const t3 = JSON.parse(line('LINKED_ACCOUNT_CONFLICT', { contributorId: 'c-1', platform: 'lastfm', reason: 'other_source', error: 'Error' }));
    expect([t3.platform, t3.reason, t3.error]).toEqual(['lastfm', 'other_source', 'Error']);
  });

  it('an origin carrying a path, a query or a space is replaced', () => {
    for (const origin of ['https://x.test/a?b=c', 'https://x.test CANARY', 'javascript:alert(1)', 'x'.repeat(300)]) {
      const out = JSON.parse(line('CSRF_ORIGIN_BLOCKED', { method: 'POST', origin, path: '/x' }));
      expect(out.origin).toBe('[not the expected shape]');
    }
  });
});

describe('the import response does not carry error text', () => {
  it('a failure inside the import answers with a fixed string', async () => {
    const boom = new Error(`D1 said ${CANARY}`);
    const db = {
      prepare: () => ({ bind: () => ({ all: async () => { throw boom; }, run: async () => { throw boom; } }) }),
      batch: async () => { throw boom; },
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const csv = 'Track Name,Artist Name(s),Album Name,ISRC,Track URI\nSong A,Artist 1,Album,,spotify:track:a';
    const result = await importCsv({ WKRP_DB: db } as unknown as Env, 'c-1', csv, 'liked');
    expect(JSON.stringify(result)).not.toContain(CANARY);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]).toMatch(/Import failed/);
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const ERR_NAMES = new Set(['err', 'error', 'e', 'ex', 'exception']);

/** Every `.message` or `.stack` read that sits inside the arguments of a log call or console.*. */
function errorTextInLogCalls(files: Record<string, string>): string[] {
  const hits: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    if (file.replace(/\\/g, '/').endsWith('src/lib/logger.ts')) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const isLogCall = (n: ts.CallExpression): boolean => {
      const e = n.expression;
      if (ts.isIdentifier(e)) return e.text === 'log' || e.text === 'logError';
      return ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'console';
    };
    const visit = (n: ts.Node, inLog: boolean): void => {
      const at = (): string => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      const errName = (e: ts.Expression): boolean => ts.isIdentifier(e) && ERR_NAMES.has(e.text);
      if (inLog && ts.isPropertyAccessExpression(n) && ['message', 'stack'].includes(n.name.text)) hits.push(at());
      // String(err) and `${err}` turn the whole error into text.
      if (inLog && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'String'
        && n.arguments[0] && errName(n.arguments[0])) hits.push(at());
      if (inLog && ts.isTemplateSpan(n) && errName(n.expression)) hits.push(at());
      const next = inLog || (ts.isCallExpression(n) && isLogCall(n));
      ts.forEachChild(n, (c) => visit(c, next));
    };
    visit(sf, false);
  }
  return hits;
}

describe('no src file hands error text to a log call', () => {
  it('src is clean', () => {
    const files = Object.fromEntries(walk('src').map((f) => [f, readFileSync(f, 'utf8')]));
    expect(Object.keys(files).length).toBeGreaterThan(50);
    expect(errorTextInLogCalls(files)).toEqual([]);
  });

  it('the scan sees a planted leak (a scan that cannot fail proves nothing)', () => {
    const planted = {
      'src/x.ts': "try {} catch (e) { log('X', { m: (e as Error).message }); console.error(e.stack); }",
      'src/y.ts': "try {} catch (err) { log('X', { m: String(err) }); logError('Y', err, { n: `bad ${err}` }); }",
    };
    expect(errorTextInLogCalls({ 'src/x.ts': planted['src/x.ts'] })).toHaveLength(2);
    expect(errorTextInLogCalls({ 'src/y.ts': planted['src/y.ts'] })).toHaveLength(2);
  });
});

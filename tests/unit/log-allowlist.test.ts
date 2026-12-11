/**
 * Unit: every log event names the keys it may carry (OW-262).
 *
 * The logger used to blank a few key names (`name`, `username`). A person's
 * name or a playlist name under any other key went to the log. Each event in
 * src now has an entry in src/lib/log-allowlist.ts; a key that is not listed
 * for its event is dropped. Three things are pinned here:
 *   1. a canary value under an invented key never reaches the log line,
 *   2. the leaks found on 10 Dec (a playlist name under `playlist`, a venue,
 *      a source name, a linked-account name) are gone,
 *   3. every log call in src names an event and literal keys the list allows,
 *      so a new log call, or a new key on an old one, fails here first.
 *
 * @born-red OW-262 | method: red on main before the allowlist existed (the
 *   module and the filter were absent; the leaks case showed the playlist name
 *   in the line); then injected-fault, removed after: the filter turned off
 *   (cases 1 and 2 red), and a new key added to a call (case 3 red) | date: 2026-12-10
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { log, logError } from '../../src/lib/logger';
import { LOG_ALLOWLIST } from '../../src/lib/log-allowlist';

afterEach(() => vi.restoreAllMocks());

// Ids of ours are uuids; the log shape refuses anything else (OW-266).
const PLAYLIST_ID = '3f2b8c1e-5d4a-4b7e-9c10-0a1b2c3d4e5f';
const USER_ID = '7a9d1c20-1b3e-4f5a-8c6d-2e4f6a8b0c1d';

function line(fn: () => void, channel: 'log' | 'error' = 'log'): Record<string, unknown> {
  const spy = vi.spyOn(console, channel).mockImplementation(() => {});
  fn();
  const out = JSON.parse(spy.mock.calls[0][0] as string) as Record<string, unknown>;
  spy.mockRestore();
  return out;
}

describe('the allowlist filters what an event may carry', () => {
  it('a canary under an invented key never reaches the line, and the dropped key is named', () => {
    const out = line(() => log('PLAYLIST_CREATED', { id: PLAYLIST_ID, brand_id: 'wkrp', zz_invented: 'CANARY-9f3' }));
    expect(JSON.stringify(out)).not.toContain('CANARY-9f3');
    expect(out.id).toBe(PLAYLIST_ID);
    expect(out.brand_id).toBe('wkrp');
    expect(out.dropped_keys).toEqual(['zz_invented']);
  });

  it('the same holds for logError context', () => {
    const out = line(() => logError('SYNC_ERROR', new Error('x'), { userId: USER_ID, note: 'CANARY-77' }), 'error');
    expect(JSON.stringify(out)).not.toContain('CANARY-77');
    expect(out.userId).toBe(USER_ID);
  });

  it('keeps the timestamp the caller sets', () => {
    const out = line(() => log('ROUTE', { method: 'GET', path: '/x', timestamp: '2026-12-10T00:00:00.000Z' }));
    expect(out.timestamp).toBe('2026-12-10T00:00:00.000Z');
  });

  it('the names found leaking on 10 Dec are gone', () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ['SYNC_PLAYLIST_SKIP', { playlist: 'My Private Mix', snapshot: 's1' }, 'My Private Mix'],
      ['SYNC_PLAYLIST_TRACKS', { playlist: 'My Private Mix', tracks: 3 }, 'My Private Mix'],
      ['DJ_SET_STARTED', { set_id: 's', dj_id: 'd', venue: 'The Back Room' }, 'The Back Room'],
      ['DISCOVERY_PLAYLIST_CREATED', { playlist_id: 'p', listener: 'l', venue: 'The Back Room' }, 'The Back Room'],
      ['IMPORT_START', { contributorId: 'c', sourceType: 'csv', sourceName: 'Sam Rivera library' }, 'Sam Rivera'],
      ['LASTFM_SYNC_START', { contributor_id: 'c', username: 'samr_fm', from: 'full' }, 'samr_fm'],
      ['LASTFM_RECENT_TRACKS_PAGE', { page: 1, username: 'samr_fm' }, 'samr_fm'],
      ['LASTFM_AUTH_START', { userId: 'u', callback: 'https://x.test/cb?token=SECRETTOK' }, 'SECRETTOK'],
      ['OAUTH_AUTH_URL', { url: 'https://accounts.example/authorize?state=STATEVAL' }, 'STATEVAL'],
      ['AUTH_CALLBACK_DENIED', { error: 'access_denied for Sam Rivera' }, 'Sam Rivera'],
      ['LINKED_ACCOUNT_CONFLICT', { contributorId: 'c', platform: 'lastfm', reason: 'other_source', error: 'Error: row for Sam Rivera' }, 'Sam Rivera'], // message text, not a class
      ['PLAYLIST_CREATED', { id: 'p', creator: 'c', brand_id: 'wkrp', name: 'Sam Rivera mix' }, 'Sam Rivera'],
      ['SESSION_VALID', { userId: 'u', name: 'Sam Rivera' }, 'Sam Rivera'],
      ['AUTH_START_REDIRECT', { gen: 'gen2', name: 'Sam Rivera' }, 'Sam Rivera'],
      ['AUTH_START_INVALID', { reason: 'privileged_role', role: 'Sam Rivera' }, 'Sam Rivera'],
      ['SYNC_USER_MISMATCH', { sessionUser: 'u', requestedUser: 'Sam Rivera' }, 'Sam Rivera'],
    ];
    for (const [type, payload, secret] of cases) {
      const out = line(() => log(type, payload));
      expect.soft(JSON.stringify(out), `${type} must not carry "${secret}"`).not.toContain(secret);
    }
  });
});

// Every log call in src, read from the source with the TypeScript parser.
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function stringsOf(node: ts.Expression): string[] | null {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isConditionalExpression(node)) {
    const a = stringsOf(node.whenTrue);
    const b = stringsOf(node.whenFalse);
    return a && b ? [...a, ...b] : null;
  }
  return null;
}

interface Call { file: string; line: number; types: string[] | null; keys: string[] }

function logCalls(): Call[] {
  const calls: Call[] = [];
  for (const file of walk('src')) {
    if (file.replace(/\\/g, '/').endsWith('src/lib/logger.ts')) continue;
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['log', 'logError'].includes(n.expression.text)) {
        const isLog = n.expression.text === 'log';
        const obj = isLog ? n.arguments[1] : n.arguments[2];
        const keys: string[] = [];
        if (obj && ts.isObjectLiteralExpression(obj)) {
          for (const p of obj.properties) if (!ts.isSpreadAssignment(p) && p.name) keys.push(p.name.getText(sf));
        }
        calls.push({
          file,
          line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
          types: n.arguments[0] ? stringsOf(n.arguments[0]) : null,
          keys,
        });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return calls;
}

describe('every log call in src is listed', () => {
  const calls = logCalls();

  it('the scan found the log calls (a scan that finds none proves nothing)', () => {
    expect(calls.length).toBeGreaterThan(100);
  });

  it('every call names its event with a literal the list knows', () => {
    const bad = calls.filter((c) => !c.types || c.types.some((t) => !(t in LOG_ALLOWLIST)));
    expect(bad.map((c) => `${c.file}:${c.line} ${c.types?.join('|') ?? '(not a literal)'}`)).toEqual([]);
  });

  it('every literal key on a call is allowed for its event', () => {
    const bad: string[] = [];
    for (const c of calls) {
      for (const t of c.types ?? []) {
        const allowed = LOG_ALLOWLIST[t] ?? [];
        for (const k of c.keys) if (!allowed.includes(k)) bad.push(`${c.file}:${c.line} ${t} carries "${k}"`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('no entry in the list is stale (every event it names is logged somewhere)', () => {
    const used = new Set(calls.flatMap((c) => c.types ?? []));
    expect(Object.keys(LOG_ALLOWLIST).filter((t) => !used.has(t))).toEqual([]);
  });
});

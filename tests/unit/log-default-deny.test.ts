/**
 * Unit: default-deny on log values (OW-266 and the follow-ups to OW-265).
 *
 * Every key an event may carry must name a shape. A value that does not fit is
 * replaced in the line. The request path is logged as a route pattern, never raw.
 * No console call sits outside the logger. Error text is read in three reviewed
 * places only.
 *
 * @born-red OW-266 | method: red on main plus PR 184 before the shape table covered
 *   every key and before the route pattern, the console guard and the reads guard
 *   existed; the facet `domain` leak showed in the sweep test | date: 2026-12-11
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { log } from '../../src/lib/logger';
import { LOG_ALLOWLIST, SHAPES, shapeFor } from '../../src/lib/log-allowlist';
import { routePattern } from '../../src/lib/route-pattern';
import { KV_FAMILIES, CREDENTIAL_FAMILY_PREFIXES } from '../../src/lib/kv-families';
import { CREDENTIAL_KEY_PREFIXES } from '../../src/lib/logger';

afterEach(() => vi.restoreAllMocks());

const CANARY = 'CANARY free text 4410';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('every allowed key names a shape', () => {
  const pairs = Object.entries(LOG_ALLOWLIST).flatMap(([t, ks]) => ks.map((k) => [t, k] as const));

  it('the sweep covers the list (a sweep over nothing proves nothing)', () => {
    expect(pairs.length).toBeGreaterThan(200);
  });

  it('no allowed key is without a shape', () => {
    const bare = pairs.filter(([t, k]) => k !== 'timestamp' && !shapeFor(t, k)).map(([t, k]) => `${t}.${k}`);
    expect(bare).toEqual([]);
  });

  it('a canary sentence under any allowed key never reaches the line', () => {
    const leaks: string[] = [];
    for (const [t, k] of pairs) {
      const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
      log(t, { [k]: CANARY });
      const text = String(spy.mock.calls[0]?.[0] ?? '');
      spy.mockRestore();
      if (text.includes(CANARY)) leaks.push(`${t}.${k}`);
    }
    expect(leaks).toEqual([]);
  });

  it('the person-typed facet label is not an allowed key', () => {
    expect(LOG_ALLOWLIST.FACET_DECLARED).not.toContain('domain');
    expect(LOG_ALLOWLIST.FACET_REDEPTHED).not.toContain('domain');
  });
});

describe('route pattern', () => {
  it('replaces ids and vanity slugs, keeps the route words', () => {
    expect(routePattern('/c/some-person-slug')).toBe('/c/:slug');
    expect(routePattern('/contributor/abc-123')).toBe('/contributor/:id');
    expect(routePattern('/api/playlists/9f1e/tracks')).toBe('/api/playlists/:id/tracks');
    expect(routePattern('/spotify/sync/u-1')).toBe('/spotify/sync/:userId');
    expect(routePattern('/auth/callback')).toBe('/auth/callback');
    expect(routePattern('/')).toBe('/');
  });

  it('a path no route owns is never echoed', () => {
    expect(routePattern(`/${CANARY}`)).toBe('/[unmatched]');
    expect(routePattern('/api/nothing/here')).toBe('/[unmatched]');
  });

  it('the table matches the router header (a new route there must be here)', () => {
    const header = readFileSync('src/router.ts', 'utf8').split('*/')[0];
    const paths = [...header.matchAll(/^ \*\s+(?:GET|POST|PUT|DELETE)(?:\s*\/\s*(?:GET|POST|PUT|DELETE))?\s+(\/\S*)/gm)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(40);
    const bad = paths.filter((p) => routePattern(p.replace(/:[A-Za-z]+/g, 'x1')) !== p.replace(/:[A-Za-z]+/g, (m) => m));
    expect(bad.map((p) => `${p} -> ${routePattern(p.replace(/:[A-Za-z]+/g, 'x1'))}`)).toEqual([]);
  });

  it('the logged path on each request event is a pattern', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    log('PAGE_SERVE', { path: '/c/some-person-slug', brand_id: 'wkrp' });
    log('RATE_LIMITED', { bucket: 'api', path: '/c/some-person-slug' });
    log('CSRF_ORIGIN_BLOCKED', { method: 'POST', path: '/c/some-person-slug', origin: null });
    const text = spy.mock.calls.map((c) => String(c[0])).join('\n');
    spy.mockRestore();
    expect(text).not.toContain('some-person-slug');
  });
});

describe('guards over src', () => {
  const files = Object.fromEntries(walk('src').map((f) => [f.replace(/\\/g, '/'), readFileSync(f, 'utf8')]));

  it('no console call outside the logger', () => {
    const hits: string[] = [];
    for (const [file, text] of Object.entries(files)) {
      if (file === 'src/lib/logger.ts' || file.startsWith('src/templates/')) continue;
      if (/\bconsole\.(log|error|warn|info|debug)\b/.test(text)) hits.push(file);
    }
    expect(hits).toEqual([]);
  });

  it('error text is read in three reviewed places only', () => {
    const found: string[] = [];
    for (const [file, text] of Object.entries(files)) {
      if (file === 'src/lib/logger.ts') continue;
      const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      const visit = (n: ts.Node): void => {
        if (ts.isPropertyAccessExpression(n) && ['message', 'stack'].includes(n.name.text)) {
          found.push(`${file}: ${n.getText(sf)}`);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(found.sort()).toEqual([
      'src/handlers/profile.ts: err.message',
      'src/lib/validate.ts: issue.message',
      'src/lib/validate.ts: firstIssue.message',
    ].sort());
  });

  it('no log call serialises an error or passes one under another key', () => {
    const ERR = new Set(['err', 'error', 'e', 'ex', 'exception']);
    const hits: string[] = [];
    for (const [file, text] of Object.entries(files)) {
      if (file === 'src/lib/logger.ts') continue;
      const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['log', 'logError'].includes(n.expression.text)) {
          const isLog = n.expression.text === 'log';
          const obj = isLog ? n.arguments[1] : n.arguments[2];
          const inspect = (m: ts.Node): void => {
            const at = `${file}:${sf.getLineAndCharacterOfPosition(m.getStart()).line + 1}`;
            if (ts.isCallExpression(m) && m.expression.getText(sf) === 'JSON.stringify'
              && m.arguments[0] && ts.isIdentifier(m.arguments[0]) && ERR.has(m.arguments[0].text)) hits.push(at);
            if (ts.isPropertyAssignment(m) && ts.isIdentifier(m.initializer) && ERR.has(m.initializer.text)) hits.push(at);
            if (ts.isShorthandPropertyAssignment(m) && ERR.has(m.name.text)) hits.push(at);
            ts.forEachChild(m, inspect);
          };
          if (obj) inspect(obj);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(hits).toEqual([]);
  });

  it('the guard can fail (planted error under another key and JSON.stringify)', () => {
    const planted = "try {} catch (err) { log('X', { why: err }); log('Y', { m: JSON.stringify(err) }); }";
    const sf = ts.createSourceFile('p.ts', planted, ts.ScriptTarget.Latest, true);
    let n = 0;
    const visit = (m: ts.Node): void => {
      if (ts.isPropertyAssignment(m) && ts.isIdentifier(m.initializer) && m.initializer.text === 'err') n++;
      if (ts.isCallExpression(m) && m.expression.getText(sf) === 'JSON.stringify') n++;
      ts.forEachChild(m, visit);
    };
    visit(sf);
    expect(n).toBe(2);
  });
  it('every audit row names its action, resource type and outcome with literals of the right shape', () => {
    const bad: string[] = [];
    let calls = 0;
    for (const [file, text] of Object.entries(files)) {
      const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'recordAudit') {
          const obj = n.arguments[2];
          if (obj && ts.isObjectLiteralExpression(obj)) {
            calls++;
            for (const p of obj.properties) {
              if (!ts.isPropertyAssignment(p) || !['action', 'resourceType', 'outcome'].includes(p.name.getText(sf))) continue;
              const lits = (e: ts.Expression): string[] | undefined => ts.isStringLiteralLike(e) ? [e.text]
                : ts.isConditionalExpression(e) ? [...(lits(e.whenTrue) ?? [NaN as never]), ...(lits(e.whenFalse) ?? [NaN as never])] : undefined;
              const vs = lits(p.initializer);
              const key = p.name.getText(sf);
              const one = (v: unknown): boolean => typeof v === 'string' && (key === 'action' ? SHAPES.verb(v) : key === 'outcome' ? ['success', 'failure', 'denied'].includes(v) : SHAPES.word(v));
              const ok = vs !== undefined && vs.every(one);
              if (!ok) bad.push(`${file}:${sf.getLineAndCharacterOfPosition(p.getStart()).line + 1} ${key}`);
            }
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(calls).toBeGreaterThan(10);
    expect(bad).toEqual([]);
  });
});

describe('id keys carry ids, not words', () => {
  function emit(type: string, data: Record<string, unknown>): Record<string, unknown> {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    log(type, data);
    const out = JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>;
    spy.mockRestore();
    return out;
  }

  it('a display name or slug under an id key is replaced; a uuid passes', () => {
    const uuid = '3f2b8c1e-5d4a-4b7e-9c10-0a1b2c3d4e5f';
    for (const word of ['sam-rivera', 'Sam_Rivera', 'bocce-night']) {
      const out = emit('PLAYLIST_CREATED', { id: word, creator: word, brand_id: 'wkrp' });
      expect(JSON.stringify(out)).not.toContain(word);
    }
    const ok = emit('PLAYLIST_CREATED', { id: uuid, creator: uuid, brand_id: 'wkrp' });
    expect([ok.id, ok.creator, ok.brand_id]).toEqual([uuid, uuid, 'wkrp']);
  });

  it('an OSE event id and a cf-ray keep their own shapes', () => {
    expect(emit('EVENT_MUSIC_QUERY', { event_id: 'evt_2026-12-A' }).event_id).toBe('evt_2026-12-A');
    expect(emit('AUDIT', { request_id: '8a1b2c3d4e5f6a7b-ORD', action: 'auth.callback', outcome: 'success' }).request_id).toBe('8a1b2c3d4e5f6a7b-ORD');
  });
});

describe('KV key families', () => {
  const files = Object.fromEntries(walk('src').map((f) => [f.replace(/\\/g, '/'), readFileSync(f, 'utf8')]));

  it('every wkrp:<family>: literal in src is a listed family', () => {
    const found = new Set<string>();
    for (const [file, text] of Object.entries(files)) {
      if (file.startsWith('src/templates/')) continue;
      for (const m of text.matchAll(/wkrp:([a-z_]+):/g)) found.add(m[1]);
    }
    expect(found.size).toBeGreaterThan(5);
    expect([...found].filter((f) => !(f in KV_FAMILIES))).toEqual([]);
  });

  it('no key is built with a dynamic family name (a literal scan would miss it)', () => {
    const DYNAMIC = /wkrp:\$\{|['"`]wkrp:['"`]\s*\+|\+\s*['"`]:['"`]/;
    const hits = Object.entries(files)
      .filter(([f]) => f !== 'src/lib/kv-families.ts' && !f.startsWith('src/templates/'))
      .filter(([, text]) => DYNAMIC.test(text))
      .map(([f]) => f);
    expect(hits).toEqual([]);
    // the pattern can fail: a planted dynamic family is caught
    expect(DYNAMIC.test('const k = `wkrp:${family}:${id}`;')).toBe(true);
    expect(DYNAMIC.test("const k = 'wkrp:' + family + ':' + id;")).toBe(true);
  });

  it('every credential family is masked, and the mask list is exactly those', () => {
    expect([...CREDENTIAL_KEY_PREFIXES].sort()).toEqual([...CREDENTIAL_FAMILY_PREFIXES].sort());
    expect(CREDENTIAL_FAMILY_PREFIXES).toEqual(expect.arrayContaining(['wkrp:session:', 'wkrp:auth:']));
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    log('KV_HIT', { key: 'wkrp:session:BEARER-TOKEN-VALUE' });
    log('KV_HIT', { key: 'wkrp:auth:STATE-VALUE' });
    const text = spy.mock.calls.map((c) => String(c[0])).join('\n');
    spy.mockRestore();
    expect(text).not.toContain('BEARER-TOKEN-VALUE');
    expect(text).not.toContain('STATE-VALUE');
  });

  it('a key outside the listed families is replaced', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    log('KV_HIT', { key: 'wkrp:newthing:abc' });
    const text = String(spy.mock.calls[0][0]);
    spy.mockRestore();
    expect(text).not.toContain('newthing');
  });
});

describe('every src event has an allowlist entry', () => {
  it('a log call with an unlisted event type would pass through unfiltered, so none exists', () => {
    const types = new Set<string>();
    for (const f of walk('src')) {
      if (f.replace(/\\/g, '/').endsWith('src/lib/logger.ts')) continue;
      const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['log', 'logError'].includes(n.expression.text)) {
          const a = n.arguments[0];
          const add = (e: ts.Expression): void => {
            if (ts.isStringLiteralLike(e)) types.add(e.text);
            else if (ts.isConditionalExpression(e)) { add(e.whenTrue); add(e.whenFalse); }
            else types.add(`(not a literal) ${f}`);
          };
          if (a) add(a);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(types.size).toBeGreaterThan(100);
    expect([...types].filter((t) => !(t in LOG_ALLOWLIST))).toEqual([]);
  });
});

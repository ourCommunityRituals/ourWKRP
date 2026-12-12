/**
 * Unit: one session check everywhere (OW-263 follow-up).
 *
 * Every read of a session goes through lib/session.ts (the idle and absolute timeouts and the
 * environment's cutoff). Only session.ts and kv-storage.ts may touch the raw store read.
 *
 * @born-red OW-263 | method: red on the PR 186 head, where sync, export, import, lastfm and dj
 *   imported getSession from kv-storage; a planted import shows the scan can fail | date: 2026-12-11
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** Files that import `getSession` from kv-storage, by the TypeScript parser. */
export function rawSessionReaders(files: Record<string, string>): string[] {
  const hits: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    sf.forEachChild((n) => {
      if (!ts.isImportDeclaration(n) || !ts.isStringLiteral(n.moduleSpecifier)) return;
      if (!/(^|\/)kv-storage$/.test(n.moduleSpecifier.text)) return;
      const named = n.importClause?.namedBindings;
      if (named && ts.isNamedImports(named) && named.elements.some((e) => (e.propertyName ?? e.name).text === 'getSession')) {
        hits.push(file);
      }
    });
  }
  return hits;
}

describe('one session check everywhere', () => {
  it('no file in src but session.ts reads the raw session store', () => {
    const files = Object.fromEntries(walk('src').map((f) => [f.replace(/\\/g, '/'), readFileSync(f, 'utf8')]));
    expect(Object.keys(files).length).toBeGreaterThan(50);
    expect(rawSessionReaders(files).filter((f) => f !== 'src/lib/session.ts')).toEqual([]);
  });

  it('the scan can fail (a planted raw read is caught, a different import is not)', () => {
    expect(rawSessionReaders({ 'src/x.ts': "import { getSession, getLastSync } from '../lib/kv-storage';" })).toEqual(['src/x.ts']);
    expect(rawSessionReaders({ 'src/y.ts': "import { getLastSync } from '../lib/kv-storage';" })).toEqual([]);
    expect(rawSessionReaders({ 'src/z.ts': "import { getSession as raw } from './kv-storage';" })).toEqual(['src/z.ts']);
  });
});

/**
 * The per-request invocation log stays off.
 *
 * Workers Logs keeps our own structured console lines (src/lib/logger.ts). Its default
 * per-request invocation log would add request metadata and headers, which we do not want
 * stored. `[observability.logs] invocation_logs = false` turns that off, and production
 * inherits it from the top level. An `[env.*.observability]` block would REPLACE the top
 * level one and turn the invocation log back on, so none may be added.
 *
 * Born red: each detector runs on synthetic configs that break the rule first.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const WRANGLER = join(__dirname, '..', '..', 'wrangler.toml');

export function invocationLogProblems(toml: string): string[] {
  const out: string[] = [];
  const lines = toml.split('\n').map((l) => l.replace(/#.*$/, '').trim());
  let table = '';
  let top = false;
  for (const l of lines) {
    const m = l.match(/^\[+([^\]]+)\]+$/);
    if (m) {
      table = m[1].trim();
      if (/^env\.[^.]+\.observability(\.|$)/.test(table)) {
        out.push(`${table} would replace the top-level observability block`);
      }
      continue;
    }
    if (table === 'observability.logs' && /^invocation_logs\s*=\s*false$/.test(l)) top = true;
  }
  if (!top) out.push('[observability.logs] invocation_logs = false is missing');
  return out;
}

describe('wrangler.toml keeps the invocation log off', () => {
  it('detector: missing setting (born red)', () => {
    expect(invocationLogProblems('[observability]\nenabled = true\n')).toHaveLength(1);
  });
  it('detector: setting true (born red)', () => {
    expect(
      invocationLogProblems('[observability]\nenabled = true\n[observability.logs]\ninvocation_logs = true\n'),
    ).toHaveLength(1);
  });
  it('detector: env block replaces the top level (born red)', () => {
    const t =
      '[observability.logs]\ninvocation_logs = false\n[env.production.observability]\nenabled = true\n';
    expect(invocationLogProblems(t)).toHaveLength(1);
  });
  it('detector: a good config passes', () => {
    expect(invocationLogProblems('[observability.logs]\ninvocation_logs = false\n')).toEqual([]);
  });
  it('the real wrangler.toml keeps invocation_logs = false', () => {
    expect(invocationLogProblems(readFileSync(WRANGLER, 'utf-8'))).toEqual([]);
  });
});

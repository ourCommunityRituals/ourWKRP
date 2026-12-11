/**
 * The edge rule that lets the staging smoke through Cloudflare, and the header that earns it.
 *
 * Cloudflare challenges GitHub runners on stg.ourwkrp.com, so the post-deploy smoke never reached the
 * Worker (run 48781084137: GET /health -> 403, 2 of 6 controls passed). The fix is a skip rule keyed on a
 * secret X-OCR-CI header, on the staging host only, for exactly the requests the smoke makes. This file
 * pins the properties that keep that rule narrow:
 *   - the rule names stg.ourwkrp.com and nothing else (the zone also serves production)
 *   - it lists exactly the smoke's paths, GET and HEAD, plus one POST path; no prefixes or wildcards
 *   - the smoke sends the header to https://stg.ourwkrp.com and to no other host, port or redirect
 *   - the apply workflow is dispatch only, runs in the stg-edge environment, carries two secrets in one step
 *   - the secret appears in ci.yml in the staging smoke step and nowhere else
 *   - the script never prints either secret, writes only with --apply, and touches only its own rule
 *
 * Born red: each detector is shown failing on a synthetic bad input before it judges the real files.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  RULE_REF,
  STG_HOST,
  EXACT_PATHS,
  PATH_PREFIXES,
  METHODS,
  POST_PATH,
  buildRule,
  expressionFor,
  pathCovered,
  othersKept,
  redactor,
  run,
} from '../../scripts/ci/cf-waf-stg-ci-skip.mjs';
import { ciEdgeHeaders, withEdgeHeader } from '../../scripts/ci/edge-header.mjs';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const TOKEN = 'ci-edge-token-0123456789';
const WAF = 'waf-token-abcdefghijklmnop';

/** The smoke's own requests, read from scripts/smoke.mjs: send('<path>' [, { method: 'POST' ... }]). */
export function smokeRequests(source: string): { path: string; method: string }[] {
  const out: { path: string; method: string }[] = [];
  const re = /send\('([^']+)'(?:,\s*\{([^}]*)\})?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const method = /method:\s*'(\w+)'/.exec(m[2] ?? '')?.[1] ?? 'GET';
    out.push({ path: m[1], method });
  }
  return out;
}

describe('the rule covers exactly the smoke, on the staging host', () => {
  it('detector: finds the requests in a synthetic smoke (born red)', () => {
    const fake = `send('/a'); send('/b', { redirect: 'manual' }); send('/c', {\n method: 'POST', body: 'x' })`;
    expect(smokeRequests(fake)).toEqual([
      { path: '/a', method: 'GET' },
      { path: '/b', method: 'GET' },
      { path: '/c', method: 'POST' },
    ]);
  });

  it('every request in scripts/smoke.mjs is covered, and nothing else is', () => {
    const reqs = smokeRequests(read('scripts/smoke.mjs'));
    expect(reqs.length).toBeGreaterThanOrEqual(5);
    for (const r of reqs) expect(pathCovered(r.path, r.method), `${r.method} ${r.path}`).toBe(true);
    const gets = new Set(reqs.filter((r) => r.method === 'GET').map((r) => r.path));
    expect([...gets].sort()).toEqual([...EXACT_PATHS].sort());
    expect(reqs.filter((r) => r.method !== 'GET')).toEqual([{ path: POST_PATH, method: 'POST' }]);
  });

  it('no prefixes, no wildcard, no other method or path', () => {
    expect(PATH_PREFIXES).toEqual([]);
    expect(METHODS).toEqual(['GET', 'HEAD']);
    for (const bad of [
      ['/admin', 'GET'],
      ['/auth/callback', 'GET'],
      ['/api/playlists', 'GET'],
      ['/api/playlists', 'DELETE'],
      ['/health/', 'GET'],
      ['/health/../admin', 'GET'],
      ['/api/tracks', 'POST'],
      ['/', 'PUT'],
    ] as const) {
      expect(pathCovered(bad[0], bad[1]), `${bad[1]} ${bad[0]}`).toBe(false);
    }
  });

  it('the expression names the staging host, the header and the exact paths, never production', () => {
    const e = expressionFor(TOKEN);
    expect(e.startsWith(`(http.host eq "${STG_HOST}")`)).toBe(true);
    expect(e).toContain(`any(http.request.headers["x-ocr-ci"][*] eq "${TOKEN}")`);
    for (const p of EXACT_PATHS) expect(e).toContain(`http.request.uri.path eq "${p}"`);
    expect(e).not.toMatch(/starts_with|matches|contains|\*\./);
    expect(e).not.toMatch(/"ourwkrp\.com"|"www\.ourwkrp\.com"/);
    expect(e.length).toBeLessThan(4096);
  });

  it('rejects a weak or missing token (born red)', () => {
    expect(() => expressionFor('short')).toThrow();
    expect(() => expressionFor(undefined as unknown as string)).toThrow();
    expect(() => expressionFor('has space in it 123456')).toThrow();
  });

  it('the rule skips challenge products only, never rate limiting or managed rules', () => {
    const rule = buildRule(TOKEN);
    expect(rule.ref).toBe(RULE_REF);
    expect(rule.action).toBe('skip');
    expect(rule.action_parameters.phases).toEqual(['http_request_sbfm']);
    expect(rule.action_parameters.products).toEqual(['bic', 'hot', 'securityLevel', 'uaBlock', 'zoneLockdown']);
    expect(JSON.stringify(rule.action_parameters)).not.toMatch(/ratelimit|managed|waf/i);
  });
});

describe('the smoke sends the header to the staging host only', () => {
  it('sends it to https://stg.ourwkrp.com', () => {
    expect(ciEdgeHeaders('https://stg.ourwkrp.com/health', TOKEN)).toEqual({ 'x-ocr-ci': TOKEN });
  });

  it('never to any other host, port, scheme or userinfo (born red)', () => {
    for (const url of [
      'https://ourwkrp.com/health',
      'https://www.ourwkrp.com/health',
      'https://stg.ourwkrp.com.evil.example/health',
      'https://evil.example/https://stg.ourwkrp.com/',
      'https://stg.ourwkrp.com:8443/health',
      'http://stg.ourwkrp.com/health',
      'https://user:pw@stg.ourwkrp.com/health',
      'https://stg.oursharedevents.com/health',
      'not a url',
    ]) {
      expect(ciEdgeHeaders(url, TOKEN), url).toEqual({});
    }
  });

  it('sends nothing without the secret', () => {
    expect(ciEdgeHeaders('https://stg.ourwkrp.com/', undefined)).toEqual({});
    expect(ciEdgeHeaders('https://stg.ourwkrp.com/', '')).toEqual({});
  });

  it('carrying the header forces manual redirects, so it cannot follow a redirect elsewhere', () => {
    const init = withEdgeHeader('https://stg.ourwkrp.com/', { redirect: 'follow', headers: { a: 'b' } }, TOKEN);
    expect(init.redirect).toBe('manual');
    expect(init.headers).toEqual({ a: 'b', 'x-ocr-ci': TOKEN });
    const other = { redirect: 'follow' };
    expect(withEdgeHeader('https://example.com/', other, TOKEN)).toBe(other);
  });

  it('the smoke routes every request through the wrapper and calls fetch nowhere else', () => {
    const src = read('scripts/smoke.mjs');
    expect(src.match(/\bfetch\(/g)?.length).toBe(2); // one in the comment, one inside send()
    expect(src).toContain("fetch(url, withEdgeHeader(url, init))");
  });
});

describe('where the secret may appear', () => {
  const ci = parse(read('.github/workflows/ci.yml'));

  it('in ci.yml only in the staging smoke step', () => {
    const holders: string[] = [];
    for (const [jobId, job] of Object.entries<any>(ci.jobs)) {
      for (const step of job.steps ?? []) {
        if (JSON.stringify(step).includes('OCR_CI_EDGE_TOKEN')) holders.push(`${jobId}:${step.name}`);
      }
    }
    expect(holders).toEqual(['deploy-staging:Smoke — prove controls are live (staging)']);
  });

  it('the production smoke step carries no edge secret', () => {
    const prod = ci.jobs['deploy-production'].steps.find((s: any) => /production\)/.test(s.name ?? '') && /Smoke/.test(s.name));
    expect(prod).toBeTruthy();
    expect(JSON.stringify(prod)).not.toContain('OCR_CI_EDGE_TOKEN');
  });
});

describe('the apply workflow', () => {
  const text = read('.github/workflows/stg-ci-edge-rule.yml');
  const wf = parse(text);
  const steps = wf.jobs.rule.steps;

  it('dispatch only, read-only token, one run at a time, in the stg-edge environment', () => {
    expect(Object.keys(wf.on)).toEqual(['workflow_dispatch']);
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect(wf.concurrency).toEqual({ group: 'stg-ci-edge-rule', 'cancel-in-progress': false });
    expect(wf.jobs.rule.environment).toBe('stg-edge');
  });

  it('dry run is the default; writing needs the typed confirm, checked first', () => {
    const { action, confirm } = wf.on.workflow_dispatch.inputs;
    expect(action.default).toBe('dry-run');
    expect(confirm.default).toBe('');
    expect(steps[0].name).toBe('Check the request');
    expect(steps[0].run).toContain('"$CONFIRM" != "APPLY"');
  });

  it('inputs reach the shell through env; no host flag; two secrets in one step', () => {
    for (const s of steps) if (typeof s.run === 'string') expect(s.run, s.name).not.toContain('${{');
    const rule = steps.find((s: any) => s.name === 'Rule');
    expect(rule.run).not.toMatch(/--host/);
    expect([...new Set(text.match(/secrets\.[A-Z0-9_]+/g))].sort()).toEqual([
      'secrets.CLOUDFLARE_WAF_EDIT_TOKEN',
      'secrets.OCR_CI_EDGE_TOKEN',
    ]);
    expect(steps.filter((s: any) => JSON.stringify(s.env ?? {}).includes('secrets.')).map((s: any) => s.name)).toEqual(['Rule']);
  });

  it('actions are pinned to a commit', () => {
    for (const s of steps.filter((x: any) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}/);
  });
});

describe('the script, with a fake Cloudflare', () => {
  function fakeCloudflare(rules: any[]) {
    const calls: { method: string; path: string; body?: any }[] = [];
    const state = { rules: [...rules] };
    const fetchFn = async (url: string, init: any = {}) => {
      const path = url.replace('https://api.cloudflare.com/client/v4', '');
      const method = init.method ?? 'GET';
      calls.push({ method, path, body: init.body ? JSON.parse(init.body) : undefined });
      const ok = (result: any) => ({ status: 200, json: async () => ({ success: true, result }) });
      if (path.startsWith('/zones?name=')) return ok([{ id: 'z1', name: 'ourwkrp.com' }]);
      if (path.endsWith('/entrypoint')) return ok({ id: 'rs1', rules: state.rules });
      if (method === 'POST') {
        const rule = { ...JSON.parse(init.body), id: 'new1' };
        delete rule.position;
        state.rules = [rule, ...state.rules];
        return ok({ id: 'rs1', rules: state.rules });
      }
      if (method === 'DELETE') {
        state.rules = state.rules.filter((r) => path.endsWith(`/${r.id}`) === false);
        return ok({ id: 'rs1', rules: state.rules });
      }
      return { status: 404, json: async () => ({ success: false }) };
    };
    return { fetchFn, calls, state };
  }
  const others = [
    { id: 'r1', ref: 'a', action: 'block', expression: '(cf.client.bot)', enabled: true },
    { id: 'r2', ref: 'b', action: 'managed_challenge', expression: '(ip.src eq 1.1.1.1)', enabled: true },
  ];

  it('a dry run reads and writes nothing, and prints neither secret', async () => {
    const f = fakeCloudflare(others);
    const lines: string[] = [];
    const code = await run({
      argv: [],
      env: { CLOUDFLARE_API_TOKEN: WAF, OCR_CI_EDGE_TOKEN: TOKEN },
      fetchFn: f.fetchFn as any,
      log: (s: string) => lines.push(s),
      err: (s: string) => lines.push(s),
    });
    expect(code).toBe(0);
    expect(f.calls.every((c) => c.method === 'GET')).toBe(true);
    expect(lines.join('\n')).not.toContain(TOKEN);
    expect(lines.join('\n')).not.toContain(WAF);
    expect(lines.join('\n')).toContain('<redacted>');
  });

  it('apply adds only its own rule, first, and leaves the others as they were', async () => {
    const f = fakeCloudflare(others);
    const code = await run({
      argv: ['--apply'],
      env: { CLOUDFLARE_API_TOKEN: WAF, OCR_CI_EDGE_TOKEN: TOKEN },
      fetchFn: f.fetchFn as any,
      log: () => {},
      err: () => {},
    });
    expect(code).toBe(0);
    const writes = f.calls.filter((c) => c.method !== 'GET');
    expect(writes.map((w) => w.method)).toEqual(['POST']);
    expect(writes[0].body.ref).toBe(RULE_REF);
    expect(othersKept(others, f.state.rules)).toBe(true);
  });

  it('remove deletes only its own rule', async () => {
    const ours = { id: 'new1', ref: RULE_REF, action: 'skip', expression: 'x', enabled: true };
    const f = fakeCloudflare([ours, ...others]);
    const code = await run({
      argv: ['--remove', '--apply'],
      env: { CLOUDFLARE_API_TOKEN: WAF },
      fetchFn: f.fetchFn as any,
      log: () => {},
      err: () => {},
    });
    expect(code).toBe(0);
    expect(f.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual([
      'DELETE /zones/z1/rulesets/rs1/rules/new1',
    ]);
    expect(f.state.rules.map((r) => r.id)).toEqual(['r1', 'r2']);
  });

  it('refuses any host but staging (born red: production, apex, www)', async () => {
    for (const host of ['ourwkrp.com', 'www.ourwkrp.com', 'stg.oursharedevents.com', '']) {
      const f = fakeCloudflare(others);
      const code = await run({
        argv: ['--host', host, '--apply'],
        env: { CLOUDFLARE_API_TOKEN: WAF, OCR_CI_EDGE_TOKEN: TOKEN },
        fetchFn: f.fetchFn as any,
        log: () => {},
        err: () => {},
      });
      expect(code, host).toBe(2);
      expect(f.calls, host).toEqual([]);
    }
  });

  it('the redactor hides both secrets (born red)', () => {
    const clean = redactor(WAF, TOKEN);
    expect(clean(`a ${TOKEN} b ${WAF}`)).toBe('a <redacted> b <redacted>');
  });
});

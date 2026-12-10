/**
 * Twelve-factor V, X and XI for ourWKRP: every deploy names its commit, the smoke proves it took,
 * and logs are kept.
 *
 * Before: WORKER_VERSION was the fixed "0.1.0" in staging and production, so /health could not say
 * which commit ran, and nothing could tell how far either environment sat behind main. Workers Logs
 * was off, so a log line lived only as long as its request.
 *
 * After, and locked here:
 *   1. Both deploy steps set WORKER_VERSION with `--var`, stamped by scripts/ci/release-version.mjs
 *      from this run's commit and the step's own environment (stg-<sha>-<date>, prod-<sha>-<date>).
 *   2. Both smoke steps get EXPECT_SHA = github.sha and their own EXPECT_ENV, so a deploy that kept
 *      the old Worker, or reached the other environment, fails the smoke.
 *   3. wrangler.toml turns observability on at the top level (inherited by env.production).
 *
 * Born red: each detector is run on a planted fault before the real files.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
// @ts-expect-error: plain ESM script without type declarations
import { stamp, parse as parseVersion, versionMatches, selfTest } from '../../scripts/ci/release-version.mjs';

const ROOT = join(__dirname, '..', '..');
const CI_TEXT = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
const TOML = readFileSync(join(ROOT, 'wrangler.toml'), 'utf8');

type Step = { name?: string; run?: string; env?: Record<string, string>; if?: string; 'continue-on-error'?: unknown };
type Workflow = { jobs: Record<string, { steps?: Step[] }> };

const WIRING = [
  { job: 'deploy-staging', env: 'stg', deploy: 'Deploy to Staging', smoke: 'Smoke — prove controls are live (staging)' },
  { job: 'deploy-production', env: 'prod', deploy: 'Deploy to Production', smoke: 'Smoke — prove controls are live (production)' },
];

/** Problems with the version wiring of one parsed workflow. Pure. */
function wiringProblems(wf: Workflow): string[] {
  const out: string[] = [];
  for (const w of WIRING) {
    const steps = wf.jobs[w.job]?.steps ?? [];
    const deploy = steps.find((s) => s.name === w.deploy);
    const smoke = steps.find((s) => s.name === w.smoke);
    if (!deploy) { out.push(`${w.job}: no '${w.deploy}' step`); continue; }
    const run = String(deploy.run ?? '');
    const stampLine = new RegExp(`VERSION="\\$\\(node scripts/ci/release-version\\.mjs stamp ${w.env} "\\$GITHUB_SHA"\\)"`);
    if (!stampLine.test(run)) out.push(`${w.job}: the version is not stamped for ${w.env} from this commit`);
    const deployLines = run.split('\n').filter((l) => /wrangler-ci\.sh \S+ deploy\b/.test(l));
    if (deployLines.length !== 1) out.push(`${w.job}: expected one deploy command, found ${deployLines.length}`);
    for (const l of deployLines) {
      if (!l.includes('--var "WORKER_VERSION:$VERSION"')) out.push(`${w.job}: the deploy does not set WORKER_VERSION`);
    }
    if (!smoke) { out.push(`${w.job}: no '${w.smoke}' step`); continue; }
    if (smoke.if || smoke['continue-on-error']) out.push(`${w.job}: the smoke can be skipped or swallowed`);
    if (String(smoke.env?.EXPECT_SHA ?? '').replace(/\s/g, '') !== '${{github.sha}}') out.push(`${w.job}: the smoke does not expect this commit`);
    if (smoke.env?.EXPECT_ENV !== w.env) out.push(`${w.job}: the smoke expects env '${smoke.env?.EXPECT_ENV}', not '${w.env}'`);
    if (steps.indexOf(smoke) < steps.indexOf(deploy)) out.push(`${w.job}: the smoke runs before the deploy`);
  }
  return out;
}

/** True when the top-level (pre-[env.*]) part of wrangler.toml enables observability. Pure. */
function observabilityOn(toml: string): boolean {
  const firstEnv = toml.search(/^\[env\./m);
  const top = firstEnv === -1 ? toml : toml.slice(0, firstEnv);
  const m = /^\[observability\][ \t]*\r?\n([\s\S]*?)(?=^\[)/m.exec(top);
  return !!m && /^enabled\s*=\s*true\s*$/m.test(m[1]);
}

describe('release-version.mjs', () => {
  const sha = 'b3a5c111c8d70c1076b27a827149cd38d2030365';

  it('its own born-red self-test passes', () => {
    expect(selfTest()).toBe(0);
  });

  it('stamps <env>-<short sha>-<date>, the shape OSE uses', () => {
    expect(stamp('stg', sha, '20261202')).toBe('stg-b3a5c11-20261202');
    expect(stamp('prod', sha.toUpperCase(), '20261202')).toBe('prod-b3a5c11-20261202');
    expect(parseVersion('prod-b3a5c11-20261202')).toEqual({ env: 'prod', sha: 'b3a5c11', date: '20261202' });
  });

  it.each([
    ['an unknown env', () => stamp('staging', sha, '20261202')],
    ['a short sha', () => stamp('stg', 'b3a5c11', '20261202')],
    ['an empty sha (unset GITHUB_SHA)', () => stamp('stg', '', '20261202')],
    ['a bad date', () => stamp('stg', sha, '2026-12-02')],
  ])('refuses %s', (_n, fn) => {
    expect(fn).toThrow();
  });

  it.each([
    ['this commit, this env', 'stg-b3a5c11-20261202', sha, 'stg', true],
    ['this commit, any env', 'prod-b3a5c11-20261202', sha, undefined, true],
    ['another commit', 'stg-c0ffee1-20261202', sha, 'stg', false],
    ['the other env', 'prod-b3a5c11-20261202', sha, 'stg', false],
    ['the old fixed version', '0.1.0', sha, undefined, false],
    ['no version at all', undefined, sha, undefined, false],
    ['an empty expected sha', 'stg-b3a5c11-20261202', '', 'stg', false],
  ])('versionMatches: %s', (_n, version, want, env, ok) => {
    expect(versionMatches(version, want, env)).toBe(ok);
  });
});

describe('12F wiring in ci.yml and wrangler.toml', () => {
  const real = parse(CI_TEXT) as Workflow;

  it('the real workflow stamps, deploys and smokes the version', () => {
    expect(wiringProblems(real)).toEqual([]);
  });

  it('the real wrangler.toml keeps logs', () => {
    expect(observabilityOn(TOML)).toBe(true);
  });

  const plant = (mutate: (w: Workflow) => void) => {
    const copy = parse(CI_TEXT) as Workflow;
    mutate(copy);
    return wiringProblems(copy);
  };
  const step = (w: Workflow, job: string, name: string) => w.jobs[job].steps!.find((s) => s.name === name)!;

  it.each<[string, (w: Workflow) => void]>([
    ['staging deploys without the version', (w) => { step(w, 'deploy-staging', 'Deploy to Staging').run = 'doppler run -- bash scripts/ci/wrangler-ci.sh stg deploy'; }],
    ['production stamps itself as staging', (w) => {
      const s = step(w, 'deploy-production', 'Deploy to Production');
      s.run = String(s.run).replace('stamp prod', 'stamp stg');
    }],
    ['a second deploy line is added', (w) => {
      const s = step(w, 'deploy-staging', 'Deploy to Staging');
      s.run = `${s.run}\ndoppler run -- bash scripts/ci/wrangler-ci.sh stg deploy`;
    }],
    ['the staging smoke stops expecting the commit', (w) => { delete step(w, 'deploy-staging', 'Smoke — prove controls are live (staging)').env!.EXPECT_SHA; }],
    ['the production smoke expects staging', (w) => { step(w, 'deploy-production', 'Smoke — prove controls are live (production)').env!.EXPECT_ENV = 'stg'; }],
    ['the production smoke is swallowed', (w) => { step(w, 'deploy-production', 'Smoke — prove controls are live (production)')['continue-on-error'] = true; }],
  ])('planted: %s is caught', (_n, mutate) => {
    expect(plant(mutate).length).toBeGreaterThan(0);
  });

  it.each([
    ['no observability table', TOML.replace(/^\[observability\][\s\S]*?(?=^# Import HTML)/m, '')],
    ['observability turned off', TOML.replace(/^enabled = true$/m, 'enabled = false')],
    ['observability only under env.production', TOML.replace(/^\[observability\]/m, '[env.production.observability]')],
  ])('planted: %s is caught', (_n, text) => {
    expect(text).not.toBe(TOML);
    expect(observabilityOn(text)).toBe(false);
  });
});

// The stamp says which env CI meant; /health's env field says which env the Worker
// really runs as (WORKER_ENV drives cookie policy). The smoke checks both.
const SMOKE_TEXT = readFileSync(join(ROOT, 'scripts/smoke.mjs'), 'utf8');
export function smokeChecksRealEnv(text: string): string[] {
  const out: string[] = [];
  const map = text.match(/const ENV_NAMES = \{([^}]*)\}/);
  if (!map) out.push('no ENV_NAMES map');
  else {
    if (!/stg:\s*'staging'/.test(map[1])) out.push('stg does not map to staging');
    if (!/prod:\s*'production'/.test(map[1])) out.push('prod does not map to production');
  }
  if (!/assert\(body\.env === wantEnv\b/.test(text)) out.push('the smoke does not assert /health env');
  if (!/const wantEnv = ENV_NAMES\[process\.env\.EXPECT_ENV\]/.test(text)) out.push('wantEnv is not taken from EXPECT_ENV');
  return out;
}

describe('the smoke checks the env the Worker runs as', () => {
  it('the real smoke.mjs does', () => {
    expect(smokeChecksRealEnv(SMOKE_TEXT)).toEqual([]);
  });

  it.each([
    ['the env assert is removed', SMOKE_TEXT.replace(/assert\(body\.env === wantEnv[^\n]*\n/, '')],
    ['prod maps to staging', SMOKE_TEXT.replace("prod: 'production'", "prod: 'staging'")],
    ['wantEnv is hard-coded', SMOKE_TEXT.replace('const wantEnv = ENV_NAMES[process.env.EXPECT_ENV]', "const wantEnv = 'staging'")],
  ])('planted: %s is caught', (_n, text) => {
    expect(text).not.toBe(SMOKE_TEXT);
    expect(smokeChecksRealEnv(text).length).toBeGreaterThan(0);
  });
});

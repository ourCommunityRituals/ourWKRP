#!/usr/bin/env node
/**
 * Twelve-factor V and X for ourWKRP: every deploy says which commit it is.
 *
 * WORKER_VERSION used to be the fixed string "0.1.0" in both environments, so /health could not
 * say which commit staging or production was running, and nothing could tell how far behind main
 * either one sat. The deploy step now sets it per deploy with `wrangler deploy --var`, in the same
 * shape OSE uses: <env>-<short sha>-<YYYYMMDD>, for example stg-b3a5c11-20261202.
 *
 *   node scripts/ci/release-version.mjs stamp <stg|prod> <sha> [YYYYMMDD]   prints the version
 *   node scripts/ci/release-version.mjs --self-test
 *
 * scripts/smoke.mjs uses versionMatches() after a deploy: when EXPECT_SHA is set, /health must
 * report a version built from that commit, so a deploy that silently kept the old Worker fails.
 */
import { pathToFileURL } from 'node:url';

export const ENVS = ['stg', 'prod'];
const SHAPE = /^(stg|prod)-([0-9a-f]{7,40})-(\d{8})$/;

/** The version string for one deploy. Pure. */
export function stamp(env, sha, date) {
  if (!ENVS.includes(env)) throw new Error(`env must be one of ${ENVS.join(', ')} (got '${env}')`);
  const s = String(sha ?? '').toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(s)) throw new Error(`a full 40-hex commit is required (got '${sha}')`);
  const d = String(date ?? '');
  if (!/^\d{8}$/.test(d)) throw new Error(`date must be YYYYMMDD (got '${date}')`);
  return `${env}-${s.slice(0, 7)}-${d}`;
}

/** Parts of a stamped version, or null when it is not one. Pure. */
export function parse(version) {
  const m = SHAPE.exec(String(version ?? ''));
  return m ? { env: m[1], sha: m[2], date: m[3] } : null;
}

/** True when a deployed version was stamped from this commit (and, if given, this env). Pure. */
export function versionMatches(version, sha, env) {
  const p = parse(version);
  const s = String(sha ?? '').toLowerCase();
  if (!p || !/^[0-9a-f]{7,40}$/.test(s)) return false;
  if (env !== undefined && p.env !== env) return false;
  return s.startsWith(p.sha) || p.sha.startsWith(s);
}

export function selfTest() {
  const sha = 'b3a5c111c8d70c1076b27a827149cd38d2030365';
  const v = stamp('stg', sha, '20261202');
  const cases = [
    ['a stamp has the agreed shape', v === 'stg-b3a5c11-20261202'],
    ['the same commit matches', versionMatches(v, sha, 'stg')],
    ['another commit does not match', !versionMatches(v, 'c'.repeat(40), 'stg')],
    ['another env does not match', !versionMatches(v, sha, 'prod')],
    ['the old fixed version does not match', !versionMatches('0.1.0', sha)],
    ['an empty sha does not match', !versionMatches(v, '')],
    ['a short sha is refused for stamping', (() => { try { stamp('stg', 'b3a5c11', '20261202'); return false; } catch { return true; } })()],
    ['an unknown env is refused', (() => { try { stamp('staging', sha, '20261202'); return false; } catch { return true; } })()],
  ];
  let bad = 0;
  for (const [name, ok] of cases) {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) bad++;
  }
  return bad ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, env, sha, date] = process.argv.slice(2);
  try {
    if (cmd === '--self-test') process.exit(selfTest());
    if (cmd === 'stamp') {
      const day = date ?? new Date().toISOString().slice(0, 10).replace(/-/g, '');
      console.log(stamp(env, sha, day));
      process.exit(0);
    }
    console.error('usage: release-version.mjs stamp <stg|prod> <sha> [YYYYMMDD] | --self-test');
    process.exit(2);
  } catch (e) {
    console.error(`::error title=release version::${e.message}`);
    process.exit(1);
  }
}

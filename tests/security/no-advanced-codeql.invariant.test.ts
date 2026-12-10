/**
 * No workflow in this repository may run CodeQL itself (ci.yml included).
 *
 * The repository scans with GitHub's default CodeQL setup (JavaScript/TypeScript, Python,
 * Actions). While the default setup is on, GitHub refuses an upload from an advanced
 * configuration ("CodeQL analyses from advanced configurations cannot be processed when
 * the default setup is enabled"), which turned the S0 Security job red and skipped every
 * job after it. The scan stays; only the second, conflicting copy is gone.
 *
 * Born red: the detector runs against synthetic workflows that violate the rule before it
 * runs against the real one, so it cannot pass vacuously.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const ROOT = join(__dirname, '..', '..');

interface Step {
  uses?: string;
  'continue-on-error'?: boolean;
}
interface Job {
  steps?: Step[];
  'continue-on-error'?: boolean;
}

/** Problems found in a workflow: any CodeQL init/analyze step, anywhere. */
export function codeqlProblems(workflow: string): string[] {
  const jobs = (parse(workflow) as { jobs?: Record<string, Job> }).jobs ?? {};
  const out: string[] = [];
  for (const [name, job] of Object.entries(jobs)) {
    for (const step of job.steps ?? []) {
      if (/^github\/codeql-action\/(init|analyze)(@|$)/.test(step.uses ?? '')) {
        out.push(`${name} runs ${step.uses?.split('@')[0]}`);
      }
    }
  }
  return out;
}

const SYNTHETIC = (uses: string) => `
name: synthetic
on: [push]
jobs:
  security:
    runs-on: ubuntu-24.04
    steps:
      - uses: ${uses}
`;

describe('ci.yml has no advanced CodeQL configuration', () => {
  it('detector catches an init step (born red)', () => {
    expect(codeqlProblems(SYNTHETIC('github/codeql-action/init@abc # v4'))).toHaveLength(1);
  });
  it('detector catches an analyze step (born red)', () => {
    expect(codeqlProblems(SYNTHETIC('github/codeql-action/analyze@abc # v4'))).toHaveLength(1);
  });
  it('detector ignores other steps', () => {
    expect(codeqlProblems(SYNTHETIC('actions/checkout@abc # v7'))).toEqual([]);
  });
  it('no real workflow file runs CodeQL init or analyze', () => {
    const dir = join(ROOT, '.github/workflows');
    const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
    expect(files).toContain('ci.yml');
    for (const f of files) {
      expect({ f, problems: codeqlProblems(readFileSync(join(dir, f), 'utf-8')) }).toEqual({
        f,
        problems: [],
      });
    }
  });
});

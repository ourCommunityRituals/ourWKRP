/**
 * Integration: what sign-up writes to the log (OW-261).
 *
 * A person's name, role and generation must not reach the log. The line for a
 * successful sign-up holds the opaque id and the brand only.
 *
 * @born-red OW-261 | method: red on main before the change (the line carried
 *   name, role and generation); then injected-fault, removed after: the name
 *   added back to the line (the name case red) | date: 2026-12-10
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startRig, resetRig, call, type Rig } from '../support/playback-rig';

let rig: Rig;
beforeAll(async () => {
  rig = await startRig();
});
afterAll(async () => {
  await rig.mf.dispose();
});
beforeEach(async () => {
  await resetRig(rig);
});

async function logOf(run: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const spy = (...a: unknown[]) => void lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  console.log = console.info = console.warn = console.error = spy;
  try {
    await run();
  } finally {
    Object.assign(console, orig);
  }
  return lines.join('\n');
}

describe('sign-up log', () => {
  it('a successful sign-up logs the opaque id and the brand, never the name, role or generation', async () => {
    let id = '';
    const logged = await logOf(async () => {
      const res = await call(rig, 'POST', '/auth/register', {
        json: { name: 'Zebulon Quillfeather', role: 'listener', generation: 'gen3' },
      });
      id = ((await res.json()) as { contributor: { id: string } }).contributor.id;
    });
    expect.soft(logged, 'the success line is logged').toContain('REGISTER_SUCCESS');
    expect.soft(logged, 'the id is logged').toContain(id);
    expect.soft(logged, 'the name must not reach the log').not.toContain('Quillfeather');
    expect.soft(logged, 'the role must not reach the log').not.toMatch(/"role"\s*:\s*"listener"|role[=:]\s*listener/);
    expect.soft(logged, 'the generation must not reach the log').not.toMatch(/"generation"\s*:\s*"gen3"|generation[=:]\s*gen3/);
  });
});

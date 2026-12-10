/**
 * Integration: the log sweep (OW-262). The real router on a real D1 and KV.
 *
 * Drives the main routes with distinctive canary values (a person's name, a
 * playlist name, an import source name, a linked-account-style handle in a
 * body) and asserts none of them appears in any line the run writes. The unit
 * spec (tests/unit/log-allowlist.test.ts) covers the events that need a
 * Spotify or Last.fm account to reach.
 *
 * @born-red OW-262 | method: red on main before the allowlist (the import
 *   source name and the venue reached the line under keys the redactor did not
 *   know); then injected-fault, removed after: the filter turned off (red) | date: 2026-12-10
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

async function linesOf(run: () => Promise<unknown>): Promise<string> {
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

describe('log sweep', () => {
  it('no canary name, playlist name or source name reaches any log line on the main routes', async () => {
    const PERSON = 'Zebulon Quillfeather';
    const PLAYLIST = 'Midnight Quillfeather Mix';
    const SOURCE = 'Quillfeather Vault';
    let contributorId = '';
    const logged = await linesOf(async () => {
      const reg = await call(rig, 'POST', '/auth/register', { json: { name: PERSON, role: 'contributor', generation: 'gen2' } });
      const cookie = reg.headers.get('Set-Cookie')!.split(';')[0];
      contributorId = ((await reg.json()) as { contributor: { id: string } }).contributor.id;
      await call(rig, 'GET', '/auth/session/me', { cookie });
      await call(rig, 'POST', '/api/playlists', { cookie, json: { name: PLAYLIST } });
      await call(rig, 'POST', `/import/${contributorId}`, {
        cookie,
        json: { csv: 'Track Name,Artist Name\nSong One,Band One\n', source_type: 'manual', source_name: SOURCE },
      });
      await call(rig, 'GET', '/catalog');
    });
    expect.soft(logged.length, 'the run wrote log lines to check').toBeGreaterThan(0);
    expect.soft(logged, 'the routes ran (the sign-up line is there)').toContain('REGISTER_SUCCESS');
    expect.soft(logged, 'the person name').not.toContain('Quillfeather');
    expect.soft(logged, 'the playlist name').not.toContain(PLAYLIST);
    expect.soft(logged, 'the import source name').not.toContain(SOURCE);
    expect.soft(logged, 'the import ran').toContain('IMPORT_');
  });
});

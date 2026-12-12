/**
 * Integration: staging's session cutoff reaches every route that reads a session (OW-263 follow-up).
 *
 * The real router on a real D1 and KV (Miniflare). A session made before the cutoff is refused on
 * every route exactly as an unknown token is: sync, export, import, the three Last.fm routes and
 * the optional-owner check on a listener's tap. Matt's yes: cmsg_01Mckjt4gq4cVKYEJcWE1uymVtBx3vBjPL88HQkD6c7P4H.
 *
 * @born-red OW-263 | method: red on the PR 186 head before the handlers read through one check
 *   (an old token still worked on all of these routes) | date: 2026-12-11
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startRig, resetRig, call, register, seedTracks, type Rig, type Person } from '../support/playback-rig';

let rig: Rig;
beforeAll(async () => { rig = await startRig(); });
afterAll(async () => { await rig.mf.dispose(); });
beforeEach(async () => { await resetRig(rig); });

const BEFORE_CUTOFF = Date.parse('2026-12-10T15:50:11Z') - 1000;

async function age(p: Person, patch: Record<string, unknown>): Promise<void> {
  const token = p.cookie.split('=')[1];
  const key = `wkrp:session:${token}`;
  const s = JSON.parse((await rig.env.WKRP_KV.get(key))!) as Record<string, unknown>;
  await rig.env.WKRP_KV.put(key, JSON.stringify({ ...s, ...patch }), { expirationTtl: 3600 });
}

type Route = [string, string, (p: Person) => string, unknown?];
const routes: Route[] = [
  ['sync', 'POST', (p) => `/spotify/sync/${p.id}`],
  ['export', 'GET', () => '/api/export/tracks'],
  ['import', 'POST', (p) => `/import/${p.id}`, {}],
  ['lastfm start', 'GET', () => '/auth/lastfm/start'],
  ['lastfm callback', 'GET', () => '/auth/lastfm/callback?token=abc'],
  ['lastfm sync', 'POST', (p) => `/lastfm/sync/${p.id}`],
];

describe('a session made before the cutoff is refused like an unknown token', () => {
  for (const [name, method, path, json] of routes) {
    it(name, async () => {
      const person = await register(rig, 'Old Session', 'contributor');
      await age(person, { createdAt: BEFORE_CUTOFF, lastSeenAt: Date.now() });
      const stranger = { cookie: 'wkrp_session=not-a-session', id: person.id };
      const old = await call(rig, method, path(person), { cookie: person.cookie, json });
      const unknown = await call(rig, method, path(person), { cookie: stranger.cookie, json });
      expect.soft(old.status, `${name}: same status as an unknown token`).toBe(unknown.status);
      expect.soft(old.headers.get('Location'), `${name}: same redirect`).toBe(unknown.headers.get('Location'));
      expect.soft(await old.text(), `${name}: same body`).toBe(await unknown.text());
      expect.soft(old.status, `${name}: not a success`).toBeGreaterThanOrEqual(300);
    });

    it(`${name} (no creation time)`, async () => {
      const person = await register(rig, 'No Time', 'contributor');
      const token = person.cookie.split('=')[1];
      const key = `wkrp:session:${token}`;
      const s = JSON.parse((await rig.env.WKRP_KV.get(key))!) as Record<string, unknown>;
      delete s.createdAt;
      await rig.env.WKRP_KV.put(key, JSON.stringify(s), { expirationTtl: 3600 });
      const old = await call(rig, method, path(person), { cookie: person.cookie, json });
      const unknown = await call(rig, method, path(person), { cookie: 'wkrp_session=not-a-session', json });
      expect.soft(old.status).toBe(unknown.status);
      expect.soft(old.headers.get('Location')).toBe(unknown.headers.get('Location'));
      expect.soft(await old.text()).toBe(await unknown.text());
    });
  }

  it('a current session still passes the same checks (the routes are not just closed)', async () => {
    const person = await register(rig, 'Fresh Session', 'contributor');
    const res = await call(rig, 'GET', '/auth/lastfm/start', { cookie: person.cookie });
    const refused = await call(rig, 'GET', '/auth/lastfm/start', { cookie: 'wkrp_session=not-a-session' });
    expect(res.status).not.toBe(refused.status);
  });

  it('an idle session past 7 days is refused on a route that used to skip the idle check', async () => {
    const person = await register(rig, 'Idle Session', 'contributor');
    await age(person, { lastSeenAt: Date.now() - 8 * 24 * 60 * 60 * 1000 });
    const res = await call(rig, 'GET', '/auth/lastfm/start', { cookie: person.cookie });
    const unknown = await call(rig, 'GET', '/auth/lastfm/start', { cookie: 'wkrp_session=not-a-session' });
    expect(res.status).toBe(unknown.status);
  });

  it('a listener tap with an old session is recorded as anonymous, not under that person', async () => {
    const dj = await register(rig, 'Some DJ', 'dj');
    await seedTracks(rig, ['trk-1']);
    const listener = await register(rig, 'Old Listener', 'listener');
    await age(listener, { createdAt: BEFORE_CUTOFF, lastSeenAt: Date.now() });
    const res = await call(rig, 'POST', '/api/attributions', { cookie: listener.cookie, json: { dj_id: dj.id, track_id: 'trk-1' } });
    expect(res.status).toBeLessThan(300);
    const row = await rig.db.prepare('SELECT listener_id FROM attributions ORDER BY rowid DESC LIMIT 1').first<{ listener_id: string | null }>();
    expect(row?.listener_id).toBeNull();
  });
});

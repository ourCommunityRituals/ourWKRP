/**
 * Launch authorization map (OW-94, the platform-agnostic half).
 *
 * With music off (OW-224), ourWKRP launches with a short list of routes:
 * sign-up by name, sessions, profiles, facets, export and erasure, and two
 * admin grants. This file holds every one of those routes to one of three
 * rules, through the real router with real D1 and KV from Miniflare:
 *
 *   - PUBLIC:    anyone may call it.
 *   - SIGNED_IN: no session, or a session token that was never issued, is 401.
 *   - ADMIN:     no admin token is 401, and a person's own session is not one.
 *
 * And for every route that changes something (POST, PUT, DELETE), a request
 * carrying a real session from a foreign Origin is 403 before it reaches the
 * handler.
 *
 * The launch list is read from the router's own header table, minus the routes
 * the music switch closes (src/lib/music-switch.ts). A route added to that
 * table and left open with music off fails the first test until it is given a
 * rule here, so nothing new reaches launch without someone deciding who may
 * call it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, register, startRig, type Rig } from '../support/playback-rig';
import { route } from '../../src/router';
import { isMusicPath } from '../../src/lib/music-switch';

type Rule = 'PUBLIC' | 'SIGNED_IN' | 'ADMIN';

const ID = '11111111-1111-4111-8111-111111111111';
const NEVER_ISSUED = 'wkrp_session=00000000-0000-4000-8000-000000000000';
const FOREIGN_ORIGIN = 'https://evil.example';

/** Who may call each launch route. A missing or stale entry fails the first test. */
const RULES: Record<string, Rule> = {
  'GET /health': 'PUBLIC',
  'GET /ui.css': 'PUBLIC',
  'GET /': 'PUBLIC',
  'GET /privacy': 'PUBLIC',
  'GET /look': 'PUBLIC',
  'POST /auth/register': 'PUBLIC',
  // Signing out with no session is allowed and idempotent: it clears a cookie.
  'POST /auth/logout': 'PUBLIC',
  'GET /api/contributors': 'PUBLIC',
  'GET /api/contributors/:id': 'PUBLIC',
  'GET /api/contributors/:id/brands': 'PUBLIC',
  'GET /contributor/:id': 'PUBLIC',
  'GET /c/:slug': 'PUBLIC',
  'GET /api/brands': 'PUBLIC',

  'GET /auth/session/me': 'SIGNED_IN',
  'POST /api/profile/slug': 'SIGNED_IN',
  'POST /api/profile/type': 'SIGNED_IN',
  'POST /api/profile/votable': 'SIGNED_IN',
  'GET /api/profile/layout': 'SIGNED_IN',
  'PUT /api/profile/layout': 'SIGNED_IN',
  'POST /api/facets': 'SIGNED_IN',
  'DELETE /api/facets/:id': 'SIGNED_IN',
  'DELETE /api/contributors/:id/identity': 'SIGNED_IN',
  'GET /api/me/export': 'SIGNED_IN',

  'POST /admin/roles/grant': 'ADMIN',
  'POST /admin/skins/grant': 'ADMIN',
};

/** Every route in the router's header comment, as [method, path template]. */
function routerTable(): Array<[string, string]> {
  const src = fs.readFileSync(path.join(__dirname, '../../src/router.ts'), 'utf-8');
  const header = src.slice(0, src.indexOf('*/'));
  const rows: Array<[string, string]> = [];
  for (const line of header.split('\n')) {
    const m = line.match(/^\s*\*\s+(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)\s/);
    if (m) rows.push([m[1], m[2]]);
  }
  return rows;
}

function concrete(template: string): string {
  return template.replace(/:slug\b/, 'someone').replace(/:[A-Za-z]+/g, ID);
}

const LAUNCH = routerTable().filter(([, p]) => !isMusicPath(concrete(p)));
const byRule = (rule: Rule) => LAUNCH.filter(([m, p]) => RULES[`${m} ${p}`] === rule);
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function send(rig: Rig, method: string, p: string, headers: Record<string, string> = {}): Promise<Response> {
  const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
  return route(
    new Request(`http://localhost:8787${p}`, {
      method,
      headers: hasBody ? { 'Content-Type': 'application/json', ...headers } : headers,
      body: hasBody ? '{}' : undefined,
    }),
    rig.env,
  );
}

describe('every launch route has an authorization rule', () => {
  it('names a rule for each route the router keeps open with music off', () => {
    const missing = LAUNCH.map(([m, p]) => `${m} ${p}`).filter((k) => !(k in RULES));
    expect(missing, 'give each new launch route a rule in RULES').toEqual([]);
  });

  it('holds no rule for a route that is not in the launch list', () => {
    const launch = new Set(LAUNCH.map(([m, p]) => `${m} ${p}`));
    const stale = Object.keys(RULES).filter((k) => !launch.has(k));
    expect(stale).toEqual([]);
  });
});

const TEST_ADMIN_TOKEN = 'launch-authorization-test-admin-token';

describe('authorization on the launch routes', () => {
  let rig: Rig;
  let ada: { cookie: string; id: string };
  let bo: { cookie: string; id: string };

  beforeAll(async () => {
    rig = await startRig();
    // Run as launch runs: music off, and an admin secret set, so a 401 on an
    // admin route comes from the credential check and not from a missing secret.
    Object.assign(rig.env, { MUSIC_ENABLED: 'off', WKRP_ADMIN_TOKEN: TEST_ADMIN_TOKEN });
    ada = await register(rig, 'Ada Rule', 'contributor');
    bo = await register(rig, 'Bo Rule', 'contributor');
  });
  afterAll(async () => {
    await (rig as unknown as { mf?: { dispose(): Promise<void> } }).mf?.dispose();
  });

  it.each(byRule('SIGNED_IN'))('%s %s is 401 with no session', async (m, p) => {
    expect((await send(rig, m, concrete(p))).status).toBe(401);
  });

  it.each(byRule('SIGNED_IN'))('%s %s is 401 with a session token that was never issued', async (m, p) => {
    expect((await send(rig, m, concrete(p), { Cookie: NEVER_ISSUED })).status).toBe(401);
  });

  it.each(byRule('ADMIN'))('%s %s is 401 with no admin token', async (m, p) => {
    expect((await send(rig, m, concrete(p))).status).toBe(401);
  });

  it.each(byRule('ADMIN'))('%s %s is 401 with a wrong admin token', async (m, p) => {
    expect((await send(rig, m, concrete(p), { Authorization: 'Bearer not-the-admin-token' })).status).toBe(401);
  });

  it.each(byRule('ADMIN'))('%s %s gets past the token check with the right admin token', async (m, p) => {
    expect((await send(rig, m, concrete(p), { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` })).status).not.toBe(401);
  });

  it.each(byRule('ADMIN'))('%s %s is not opened by a signed-in person\'s own session', async (m, p) => {
    expect((await send(rig, m, concrete(p), { Cookie: bo.cookie })).status).toBe(401);
  });

  it.each(LAUNCH.filter(([m, p]) => MUTATING.has(m) && RULES[`${m} ${p}`] !== 'PUBLIC'))(
    '%s %s is 403 from a foreign Origin, even with a real session',
    async (m, p) => {
      expect((await send(rig, m, concrete(p), { Cookie: bo.cookie, Origin: FOREIGN_ORIGIN })).status).toBe(403);
    },
  );

  it('does not let one person erase another, and leaves the other person in place', async () => {
    const res = await call(rig, 'DELETE', `/api/contributors/${ada.id}/identity`, { cookie: bo.cookie });
    expect(res.status).toBe(403);
    const row = await rig.db.prepare('SELECT name FROM contributors WHERE id = ?').bind(ada.id).first<{ name: string }>();
    expect(row?.name).toBe('Ada Rule');
  });

  it('a foreign-Origin erasure with the person\'s own session changes nothing', async () => {
    const res = await send(rig, 'DELETE', `/api/contributors/${ada.id}/identity`, { Cookie: ada.cookie, Origin: FOREIGN_ORIGIN });
    expect(res.status).toBe(403);
    const row = await rig.db.prepare('SELECT name FROM contributors WHERE id = ?').bind(ada.id).first<{ name: string }>();
    expect(row?.name).toBe('Ada Rule');
  });

  it('export gives the caller their own record and never someone else\'s', async () => {
    const res = await call(rig, 'GET', '/api/me/export', { cookie: bo.cookie });
    expect(res.status).toBe(200);
    const body = await res.text();
    const parsed = JSON.parse(body) as { profile: { id: string; name: string } };
    expect(parsed.profile.id).toBe(bo.id);
    expect(parsed.profile.name).toBe('Bo Rule');
    // Bo's own activity log may hold the opaque id of a profile Bo acted on
    // (the denied erasure above). It never holds the other person's data.
    expect(body).not.toContain('Ada Rule');
  });
});

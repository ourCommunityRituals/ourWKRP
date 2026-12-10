/**
 * POST /auth/register
 *
 * Simple registration — create a contributor and session WITHOUT Spotify.
 * This is the CSV-first path: name + role + generation → session cookie → ready to import.
 *
 * Body: { name: string, role?: string, generation?: string, profile_type?: 'artist' | 'sports' }
 *
 * No third-party auth required. The act of registering is the consent.
 */

import type { Env } from '../types';
import { storeSession, indexSession } from '../lib/kv-storage';
import { newSessionData } from '../lib/session';
import { buildSessionCookie } from '../lib/session-cookie';
import { extractBrandId } from '../lib/brand';
import { registerBodySchema } from '../lib/schemas';
import { validateBody } from '../lib/validate';
import { log } from '../lib/logger';

export async function handleRegister(request: Request, env: Env): Promise<Response> {
  const parsed = await validateBody(request, registerBodySchema);
  if (parsed instanceof Response) return parsed;

  const { name, role, generation } = parsed;
  const profileType = parsed.profile_type ?? null;

  const brandId = extractBrandId(request);
  const contributorId = crypto.randomUUID();

  // The account and its role row are saved together: both or neither (OW-240).
  await env.WKRP_DB.batch([
    env.WKRP_DB.prepare(`
      INSERT INTO contributors (id, name, generation, brand_id, role, status, profile_type, created_at)
      VALUES (?, ?, ?, ?, ?, 'active', ?, datetime('now'))
    `).bind(contributorId, name, generation, brandId, role, profileType),
    env.WKRP_DB.prepare(`
      INSERT INTO contributor_roles (contributor_id, role, granted_at)
      VALUES (?, ?, datetime('now'))
    `).bind(contributorId, role),
  ]);

  // Create session. If the session store fails after the account is saved, the
  // account is undone, so a retry makes one account and nobody is left half-made.
  const sessionToken = crypto.randomUUID();
  try {
    await storeSession(env.WKRP_KV, sessionToken, newSessionData({
      userId: contributorId,
      name,
      gen: generation,
      brand_id: brandId,
    }));
    // Index the session under the contributor so erasure can revoke it (F3).
    await indexSession(env.WKRP_KV, contributorId, sessionToken);
  } catch (err) {
    await env.WKRP_DB.batch([
      env.WKRP_DB.prepare('DELETE FROM contributor_roles WHERE contributor_id = ?').bind(contributorId),
      env.WKRP_DB.prepare('DELETE FROM contributors WHERE id = ?').bind(contributorId),
    ]);
    log('REGISTER_SESSION_FAILED', { id: contributorId, error: String(err) });
    return new Response(JSON.stringify({
      ok: false,
      code: 'SESSION_UNAVAILABLE',
      error: 'We could not finish signing you up. Nothing was saved. Please try again.',
    }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
    });
  }

  const isProduction = env.WORKER_ENV === 'production';

  log('REGISTER_SUCCESS', { id: contributorId, name, role, generation, brand_id: brandId });

  return new Response(JSON.stringify({
    ok: true,
    contributor: { id: contributorId, name, role, generation, profile_type: profileType },
    // Self-service sign-up only mints contributor/listener (F1), so this path
    // always lands on the catalog; the DJ dashboard is reached after a
    // privileged-role grant (lib/roles.ts), not at registration.
    redirect: '/catalog',
  }), {
    status: 201,
    headers: {
      'Content-Type': 'application/json',
      'Set-Cookie': buildSessionCookie(sessionToken, isProduction),
    },
  });
}

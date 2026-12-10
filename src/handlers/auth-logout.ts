/**
 * POST /auth/logout
 *
 * Clears the session cookie and deletes the session from KV.
 * Idempotent — returns 200 even if no session exists.
 */

import type { Env } from '../types';
import { deleteSession } from '../lib/kv-storage';
import { getSessionToken } from '../lib/session-cookie';
import { buildClearSessionCookie } from '../lib/session-cookie';
import { recordAudit } from '../lib/audit';
import { log } from '../lib/logger';

export async function handleLogout(request: Request, env: Env): Promise<Response> {
  const token = getSessionToken(request);

  if (token) {
    try {
      await deleteSession(env.WKRP_KV, token);
    } catch (err) {
      // The session was not ended, so the cookie stays and the person can try again (OW-240).
      log('LOGOUT_FAILED', { error: err instanceof Error ? err.name : typeof err });
      return new Response(
        JSON.stringify({ ok: false, code: 'LOGOUT_UNAVAILABLE', error: 'We could not sign you out. Please try again.' }),
        { status: 503, headers: { 'Content-Type': 'application/json', 'Retry-After': '1' } },
      );
    }
    log('LOGOUT', { token: token.substring(0, 8) + '...' });
    await recordAudit(env, request, {
      action: 'auth.logout', resourceType: 'session', outcome: 'success', actorId: null,
    });
  }

  return new Response(
    JSON.stringify({ ok: true }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': buildClearSessionCookie(),
      },
    },
  );
}

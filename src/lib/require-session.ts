/**
 * Shared session authentication helper.
 *
 * Extracts session token from HttpOnly cookie, validates against KV.
 * Returns session data or a 401 Response.
 */

import type { Env, SessionData } from '../types';
import { getSessionToken } from './session-cookie';
import { validateSession, sessionsValidAfter } from './session';

export async function requireSession(
  request: Request,
  env: Env,
): Promise<SessionData | Response> {
  const token = getSessionToken(request);
  if (!token) {
    return Response.json(
      { ok: false, error: 'Authentication required' },
      { status: 401 },
    );
  }

  const check = await validateSession(env.WKRP_KV, token, Date.now(), sessionsValidAfter(env));
  if (!check.ok && check.reason === 'unavailable') {
    return Response.json(
    { ok: false, error: 'Please try again in a moment.', code: 'SESSION_UNAVAILABLE' },
      { status: 503, headers: { 'Retry-After': '1' } },
    );
  }
  if (!check.ok) {
    return Response.json(
      { ok: false, error: 'Session expired' },
      { status: 401 },
    );
  }

  return check.session;
}

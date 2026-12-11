/**
 * Session lifetime enforcement.
 *
 * A raw KV TTL only caps total age; it cannot express idle timeout. This adds:
 *   - absolute timeout: a session is dead 30 days after creation, full stop
 *   - idle timeout: a session is dead after 7 days with no activity
 * On a valid read we "touch" lastSeenAt (throttled, to avoid a KV write per
 * request) and re-store with the *remaining* absolute TTL so KV expiry tracks
 * the hard cap rather than resetting to a rolling 30 days.
 */

import type { Env, SessionData } from '../types';
import { getSession, storeSession, deleteSession } from './kv-storage';
import { log } from './logger';

export const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days inactivity
const SESSION_TOUCH_MS = 60 * 60 * 1000; // only persist lastSeenAt hourly

/**
 * "Sessions valid after", per environment (OW-263 follow-up). A session made before this time,
 * or with no creation time, is refused as if it were unknown. Staging's is the time the log fix
 * reached staging (the deploy step of the run for the merge of PR 179). Production has none:
 * whether to refuse its old sessions is a separate owner decision. Nothing is listed or deleted;
 * the old keys run out on their own (30-day cap, 7-day idle).
 */
export const SESSIONS_VALID_AFTER: Readonly<Record<string, string>> = {
  staging: '2026-12-10T15:50:11Z',
};

/** The cutoff for this environment as epoch milliseconds, or undefined when it has none. */
export function sessionsValidAfter(env: Partial<Pick<Env, 'WORKER_ENV'>>): number | undefined {
  const iso = SESSIONS_VALID_AFTER[env.WORKER_ENV ?? ''];
  return iso === undefined ? undefined : Date.parse(iso);
}

/**
 * The one way a handler reads a session (OW-263 follow-up): the idle and absolute timeouts and
 * the environment's cutoff all apply. Null for anything refused, so the caller answers its own
 * 401. tests/unit/session-one-check.test.ts fails if a handler reads the store directly.
 */
export async function readSession(env: Pick<Env, 'WKRP_KV' | 'WORKER_ENV'>, token: string): Promise<SessionData | null> {
  const check = await validateSession(env.WKRP_KV, token, Date.now(), sessionsValidAfter(env));
  return check.ok ? check.session : null;
}

export type SessionCheck =
  | { ok: true; session: SessionData }
  | { ok: false; reason: 'absent' | 'expired' | 'unavailable' };

/** Stamp lifetime anchors on a freshly minted session. */
export function newSessionData(
  base: Omit<SessionData, 'createdAt' | 'lastSeenAt'>,
  now: number = Date.now(),
): SessionData {
  return { ...base, createdAt: now, lastSeenAt: now };
}

/**
 * Validate a session token: KV hit + idle/absolute timeout. Expired sessions
 * are deleted. Backfills lifetime anchors for sessions written before they
 * existed (treats "now" as both anchors), then re-stamps on the next touch. When `validAfter`
 * is given, a session made before it, or with no creation time, is refused as unknown.
 */
export async function validateSession(
  kv: KVNamespace,
  token: string,
  now: number = Date.now(),
  validAfter?: number,
): Promise<SessionCheck> {
  const session = await getSession(kv, token);
  if (!session) return { ok: false, reason: 'absent' };
  // Same answer as an unknown token, and nothing is deleted or written.
  if (validAfter !== undefined && (session.createdAt === undefined || session.createdAt < validAfter)) {
    return { ok: false, reason: 'absent' };
  }

  const createdAt = session.createdAt ?? now;
  const lastSeenAt = session.lastSeenAt ?? now;

  if (now - createdAt > SESSION_ABSOLUTE_MS || now - lastSeenAt > SESSION_IDLE_MS) {
    await deleteSession(kv, token);
    return { ok: false, reason: 'expired' };
  }

  // Touch (throttled) so idle timeout slides forward with real activity. Keep
  // KV expiry aligned to the absolute cap: remaining = 30d - age.
  const wasBackfilled = session.createdAt === undefined || session.lastSeenAt === undefined;
  if (wasBackfilled || now - lastSeenAt > SESSION_TOUCH_MS) {
    const touched: SessionData = { ...session, createdAt, lastSeenAt: now };
    const remainingMs = SESSION_ABSOLUTE_MS - (now - createdAt);
    // Best effort (OW-240): saving the "last seen" stamp must not sign the person out
    // or fail their request. A failed save leaves the old stamp, and the next read retries.
    try {
      await storeSession(kv, token, touched, Math.ceil(remainingMs / 1000));
    } catch (err) {
      log('SESSION_TOUCH_FAILED', { error: err instanceof Error ? err.name : typeof err });
      // A legacy session has no real creation time: a fresh stamp that was never saved
      // would restart its 30-day cap on every read. Answer 'unavailable' (a retryable 503).
      if (wasBackfilled) return { ok: false, reason: 'unavailable' };
      return { ok: true, session: { ...session, createdAt, lastSeenAt } };
    }
    return { ok: true, session: touched };
  }

  return { ok: true, session: { ...session, createdAt, lastSeenAt } };
}

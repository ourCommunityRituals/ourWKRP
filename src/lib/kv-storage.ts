/**
 * KV storage helpers for wkrp:* keys
 * Handles auth state, sessions, and tokens
 */

import type { AuthState, SessionData, StoredTokens } from '../types';
import { sealJSON, openAndUpgrade } from './crypto';
import { log } from './logger';

/**
 * Log hygiene (OW-263): lines name the kind of key, never the key. Keys embed
 * tokens and ids, so only the class goes to the log.
 */
function keyClass(key: string): string {
  if (key.startsWith('wkrp:session_index:')) return 'session_index';
  if (key.startsWith('wkrp:session:')) return 'session';
  if (key.startsWith('wkrp:auth:')) return 'auth_state';
  if (key.startsWith('wkrp:tokens:')) return 'tokens';
  if (key.startsWith('wkrp:lastfm:')) return 'lastfm';
  if (key.startsWith('wkrp:last_sync:')) return 'last_sync';
  return 'other';
}

// Auth state (PKCE verifier + contributor info) — 10 min TTL
export async function storeAuthState(kv: KVNamespace, state: string, data: AuthState): Promise<void> {
  const key = `wkrp:auth:${state}`;
  await kv.put(key, JSON.stringify(data), { expirationTtl: 600 });
  log('KV_WRITE', { key_class: keyClass(key), ttl: 600 });
}

export async function getAuthState(kv: KVNamespace, state: string): Promise<AuthState | null> {
  const key = `wkrp:auth:${state}`;
  const raw = await kv.get(key);
  if (!raw) {
    log('KV_MISS', { key_class: keyClass(key) });
    return null;
  }
  log('KV_HIT', { key_class: keyClass(key) });
  return JSON.parse(raw) as AuthState;
}

export async function deleteAuthState(kv: KVNamespace, state: string): Promise<void> {
  await kv.delete(`wkrp:auth:${state}`);
}

// Session (maps session token -> contributor). Default 30 day TTL; callers may
// pass a shorter remaining TTL so KV expiry tracks the absolute-lifetime cap.
export const SESSION_TTL_SEC = 2592000; // 30 days

export async function storeSession(
  kv: KVNamespace,
  token: string,
  data: SessionData,
  ttlSec: number = SESSION_TTL_SEC,
): Promise<void> {
  const key = `wkrp:session:${token}`;
  // KV rejects TTLs below 60s; floor to keep near-expiry writes valid.
  const ttl = Math.max(60, Math.floor(ttlSec));
  await kv.put(key, JSON.stringify(data), { expirationTtl: ttl });
  log('KV_WRITE', { key_class: keyClass(key), ttl });
}

export async function getSession(kv: KVNamespace, token: string): Promise<SessionData | null> {
  const key = `wkrp:session:${token}`;
  const raw = await kv.get(key);
  if (!raw) {
    log('KV_MISS', { key_class: keyClass(key) });
    return null;
  }
  log('KV_HIT', { key_class: keyClass(key) });
  return JSON.parse(raw) as SessionData;
}

export async function deleteSession(kv: KVNamespace, token: string): Promise<void> {
  const key = `wkrp:session:${token}`;
  await kv.delete(key);
  log('KV_DELETE', { key_class: keyClass(key) });
}

// Session index: contributor -> [session tokens]. Sessions are keyed only by an
// unguessable token, so without this reverse index right-to-erasure could not
// enumerate a user's live sessions to revoke them (F3 auth hardening
// 2026-09-12). Written at session creation only (not on every touch). Bounded
// so a single KV value can't grow without limit; 50 concurrent sessions per
// contributor is far beyond any real usage.
const SESSION_INDEX_MAX = 50;

export async function indexSession(kv: KVNamespace, userId: string, token: string): Promise<void> {
  const key = `wkrp:session_index:${userId}`;
  const raw = await kv.get(key);
  const tokens: string[] = raw ? (JSON.parse(raw) as string[]) : [];
  if (!tokens.includes(token)) tokens.push(token);
  const trimmed = tokens.slice(-SESSION_INDEX_MAX);
  await kv.put(key, JSON.stringify(trimmed), { expirationTtl: SESSION_TTL_SEC });
  log('KV_WRITE', { key_class: keyClass(key), count: trimmed.length });
}

export async function getSessionIndex(kv: KVNamespace, userId: string): Promise<string[]> {
  const raw = await kv.get(`wkrp:session_index:${userId}`);
  return raw ? (JSON.parse(raw) as string[]) : [];
}

/**
 * Revoke every session belonging to a contributor: delete each indexed session
 * token, then drop the index itself. Deleting an already-expired token is a
 * no-op, so a stale index entry is harmless. Returns the number of tokens
 * processed.
 */
export async function deleteAllSessions(kv: KVNamespace, userId: string): Promise<number> {
  const tokens = await getSessionIndex(kv, userId);
  for (const token of tokens) {
    await kv.delete(`wkrp:session:${token}`);
  }
  await kv.delete(`wkrp:session_index:${userId}`);
  log('KV_DELETE', { key_class: 'session_index', revoked: tokens.length });
  return tokens.length;
}

// Spotify tokens — no TTL (refresh handled in code). Always encrypted at rest:
// storing without env.WKRP_ENCRYPTION_KEY throws (CCR F12).
export async function storeTokens(kv: KVNamespace, userId: string, tokens: StoredTokens, keyB64?: string): Promise<void> {
  const key = `wkrp:tokens:${userId}`;
  await kv.put(key, await sealJSON(tokens, keyB64));
  log('KV_WRITE', { key_class: keyClass(key), expires_at: new Date(tokens.expires_at).toISOString(), encrypted: true });
}

export async function getTokens(kv: KVNamespace, userId: string, keyB64?: string): Promise<StoredTokens | null> {
  const key = `wkrp:tokens:${userId}`;
  const value = await openAndUpgrade<StoredTokens>(kv, key, keyB64);
  log(value ? 'KV_HIT' : 'KV_MISS', { key_class: keyClass(key) });
  return value;
}

// Right-to-erasure: purge a contributor's Spotify tokens.
export async function deleteTokens(kv: KVNamespace, userId: string): Promise<void> {
  const key = `wkrp:tokens:${userId}`;
  await kv.delete(key);
  log('KV_DELETE', { key_class: keyClass(key) });
}

// Last.fm session keys — permanent (no expiry). Always encrypted at rest:
// storing without env.WKRP_ENCRYPTION_KEY throws (CCR F12).
export async function storeLastfmSession(kv: KVNamespace, contributorId: string, data: { username: string; session_key: string }, keyB64?: string): Promise<void> {
  const key = `wkrp:lastfm:${contributorId}`;
  await kv.put(key, await sealJSON(data, keyB64));
  log('KV_WRITE', { key_class: keyClass(key), encrypted: true });
}

export async function getLastfmSession(kv: KVNamespace, contributorId: string, keyB64?: string): Promise<{ username: string; session_key: string } | null> {
  const key = `wkrp:lastfm:${contributorId}`;
  const value = await openAndUpgrade<{ username: string; session_key: string }>(kv, key, keyB64);
  log(value ? 'KV_HIT' : 'KV_MISS', { key_class: keyClass(key) });
  return value;
}

// Right-to-erasure: purge a contributor's Last.fm session key.
export async function deleteLastfmSession(kv: KVNamespace, contributorId: string): Promise<void> {
  const key = `wkrp:lastfm:${contributorId}`;
  await kv.delete(key);
  log('KV_DELETE', { key_class: keyClass(key) });
}

// Right-to-erasure: purge a contributor's last-sync marker.
export async function deleteLastSync(kv: KVNamespace, userId: string): Promise<void> {
  const key = `wkrp:last_sync:${userId}`;
  await kv.delete(key);
  log('KV_DELETE', { key_class: keyClass(key) });
}

// Last sync timestamp
export async function storeLastSync(kv: KVNamespace, userId: string): Promise<void> {
  const key = `wkrp:last_sync:${userId}`;
  const now = new Date().toISOString();
  await kv.put(key, now);
  log('KV_WRITE', { key_class: keyClass(key), value: now });
}

export async function getLastSync(kv: KVNamespace, userId: string): Promise<string | null> {
  return await kv.get(`wkrp:last_sync:${userId}`);
}

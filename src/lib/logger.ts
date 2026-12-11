/**
 * Structured logging — verbose console.logs for network tab + debugging
 * All logs appear in Cloudflare dashboard + wrangler dev console
 *
 * PII / secret hygiene: log payloads are passed through redact() so personal
 * identifiers, credentials, and raw user-supplied query content never reach the
 * Cloudflare log pipeline. This is a compliance control (GDPR/CCPA data
 * minimization) and is required to honour the "untracked" identity rung —
 * search terms and display names must not be retained by default.
 */

import { LOG_ALLOWLIST, SHAPES, shapeFor } from './log-allowlist';
import { CREDENTIAL_FAMILY_PREFIXES } from './kv-families';

/**
 * Keys whose values are redacted anywhere they appear in a log payload.
 * Covers credentials, personal identifiers, and free-text the user typed
 * (search/filter terms) plus raw SQL diagnostics.
 */
export const REDACT_KEYS = new Set([
  'access_token', 'refresh_token', 'code_verifier', 'session_key', 'password',
  'authorization', 'cookie', 'set-cookie',
  'display_name', 'displayname', 'email', 'realname',
  // A contributor's name and a linked account's username are personal
  // identifiers too. Ids (contributor, listener, DJ) stay: they are opaque.
  'name', 'username', 'lastfm_username',
  'binds', 'sql', 'q', 'query', 'search', 'searchterm',
]);

/**
 * Recursively replace the value of any REDACT_KEYS key with '[redacted]'.
 * Exported so durable sinks (e.g. the audit trail) share one redaction source
 * of truth with the log pipeline — anything safe to log is safe to persist.
 */
/**
 * KV key prefixes whose last segment is itself a credential (a session bearer
 * token or an OAuth state value). The prefix stays so logs still say which kind
 * of key was touched; the credential part is replaced.
 */
export const CREDENTIAL_KEY_PREFIXES: readonly string[] = CREDENTIAL_FAMILY_PREFIXES;

function maskCredentialKey(value: string): string {
  for (const prefix of CREDENTIAL_KEY_PREFIXES) {
    if (value.startsWith(prefix) && value.length > prefix.length) return `${prefix}[redacted]`;
  }
  return value;
}

export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return maskCredentialKey(value);
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = REDACT_KEYS.has(k.toLowerCase()) ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}

/**
 * Keep only the keys an event may carry (OW-262). An event with no entry in the
 * list (a test-only type) is left to the redactor alone; every event in src has
 * an entry, which tests/unit/log-allowlist.test.ts enforces.
 */
function applyAllowlist(type: string, data: Record<string, unknown>): Record<string, unknown> {
  const allowed = LOG_ALLOWLIST[type];
  if (!allowed) return data;
  const kept: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    // The caller may set the time, but only as a time: anything else is dropped.
    if (k === 'timestamp') { if (SHAPES.iso(v)) kept[k] = v; }
    // `error` on a log line is an error class (RangeError), never message text.
    else if (k === 'error' && allowed.includes(k)) kept[k] = typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(v) ? v : '[not a class]';
    else if (allowed.includes(k)) {
      // Default deny: an allowed key with no shape, or a value that does not fit, is replaced.
      const fits = shapeFor(type, k);
      kept[k] = fits && fits(v) ? v : '[not the expected shape]';
    }
    else dropped.push(k);
  }
  if (dropped.length) kept.dropped_keys = dropped;
  return kept;
}

export function log(type: string, data: Record<string, unknown>): void {
  const safe = redact(applyAllowlist(type, data)) as Record<string, unknown>;
  console.log(JSON.stringify({
    type,
    service: 'ourwkrp',
    ...safe,
    timestamp: SHAPES.iso(data.timestamp) ? data.timestamp : new Date().toISOString(),
  }));
}

/** A class name or a code is logged only when it is a plain identifier of bounded length. */
const CLASS_SHAPE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const CODE_SHAPE = /^[A-Z][A-Z0-9_]{0,39}$/;

/**
 * Log an error as its class and, where it has one, a short stable code (OW-264). Never the
 * message and never the stack: a message can carry a provider's response body, a key or a
 * name, and a stack repeats the message. The `type` and the context say where and why.
 */
export function logError(type: string, error: unknown, context?: Record<string, unknown>): void {
  const cls = error instanceof Error
    ? (CLASS_SHAPE.test(error.name) ? error.name : 'Error')
    : 'NonError';
  const rawCode = error instanceof Error ? (error as { code?: unknown }).code : undefined;
  const code = typeof rawCode === 'string' && CODE_SHAPE.test(rawCode) ? rawCode : undefined;
  const safe = context ? (redact(applyAllowlist(type, context)) as Record<string, unknown>) : undefined;
  console.error(JSON.stringify({
    type,
    service: 'ourwkrp',
    error: cls,
    ...(code ? { error_code: code } : {}),
    ...safe,
    timestamp: new Date().toISOString(),
  }));
}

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

import {
  CREDENTIAL_HEADERS,
  PERSONAL_KEYS,
  errorFields,
  isMaskedKey,
  redact as redactForLog,
} from '@ocr/signals';

/**
 * Keys whose values are redacted anywhere they appear in a log payload.
 *
 * Since 2026-11-28 the list lives in the hub package `@ocr/signals` (OCR's
 * shared observability, level 1), merged with OSE's: OW's own keys
 * (credentials, display/real names, usernames, raw SQL, search terms) plus
 * OSE's never-who keys (ip, user agent, anon id, token, url …) and every
 * credential header. Kept as a Set here for the derived key scan in
 * tests/unit/logger.test.ts; matching itself goes through isMaskedKey(), which
 * also treats `displayName`, `display_name` and `Display-Name` as one key and
 * any name ending in "cookie" as a cookie.
 */
const keyForm = (k: string): string => k.toLowerCase().replace(/[^a-z0-9]/g, '');
export const REDACT_KEYS: ReadonlySet<string> = new Set(
  [...PERSONAL_KEYS, ...CREDENTIAL_HEADERS, 'cookie', 'set-cookie'].flatMap((k) => [k, keyForm(k)])
);

/**
 * Recursively replace the value of any masked key with '[redacted]'. Values
 * are otherwise kept as they are, so durable sinks (the audit trail) still
 * hold opaque ids. Exported so the audit trail shares one redaction source of
 * truth with the log pipeline: anything safe to log is safe to persist.
 */
/**
 * KV key prefixes whose last segment is itself a credential (a session bearer
 * token or an OAuth state value). The prefix stays so logs still say which kind
 * of key was touched; the credential part is replaced.
 */
export const CREDENTIAL_KEY_PREFIXES = ['wkrp:session:', 'wkrp:auth:'];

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
    out[k] = isMaskedKey(k) ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}

/**
 * What reaches the console: the key masking above, then @ocr/signals' two
 * layers on every value (credential shapes such as `Bearer …` and `eyJ…`, and
 * person shapes inside strings: emails, IPs, UUID and long hex ids, phone
 * numbers, URLs).
 */
function forConsole(data: Record<string, unknown>): Record<string, unknown> {
  return redactForLog(redact(data)) as Record<string, unknown>;
}

export function log(type: string, data: Record<string, unknown>): void {
  const safe = forConsole(data);
  console.log(JSON.stringify({
    type,
    service: 'ourwkrp',
    ...safe,
    timestamp: data.timestamp ?? new Date().toISOString(),
  }));
}

export function logError(type: string, error: unknown, context?: Record<string, unknown>): void {
  const message = errorFields(error).error;
  const stack = error instanceof Error && error.stack ? (redactForLog(error.stack) as string) : undefined;
  const safe = context ? forConsole(context) : undefined;
  console.error(JSON.stringify({
    type,
    service: 'ourwkrp',
    error: message,
    stack,
    ...safe,
    timestamp: new Date().toISOString(),
  }));
}

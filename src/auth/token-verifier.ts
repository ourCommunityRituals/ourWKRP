/**
 * Token verifier for the OCR token contract (OCR-docs docs/standards/OCR_STANDARD_tokenContract.md).
 *
 * An app calls verifyToken(token, ctx) on every request that carries a token.
 * It answers { ok: true, claims } or { ok: false, rule } where rule is one of
 * tc.header, tc.signature, tc.time, tc.contents, tc.valid_after, tc.brand, in
 * that order. The caller tells the person only that the token is not accepted
 * and counts the refusal by rule id, never with token content.
 *
 * Keys come only from the app's own side key set (ctx.keySet, or ctx.loadKeys
 * called with the pinned address ctx.keySetAddress). Nothing in a token header
 * is ever fetched or trusted as a key.
 */

export type Side = 'ow' | 'ose';
export type Rule = 'tc.header' | 'tc.signature' | 'tc.time' | 'tc.contents' | 'tc.valid_after' | 'tc.brand';

export interface VerifyContext {
  side: Side;
  /** The one app verifying: ow, oa or osr on the OW side; ose on the OSE side. */
  app: string;
  /** Seconds since the epoch. Zero leeway. */
  now: number;
  /** The side's own key set, by kid, as public JWKs. */
  keySet?: Record<string, JsonWebKey>;
  /** The side's pinned key address; used only with loadKeys. */
  keySetAddress?: string;
  loadKeys?: (address: string) => Promise<Record<string, JsonWebKey>> | Record<string, JsonWebKey>;
  /** The issuer this side accepts. Defaults to the side's configured issuer. */
  issuer?: string;
  /** The brand on the request, for by-id requests (R10). */
  requestBrand?: string;
  /** "Tokens valid after" time for the subject (R1), seconds. */
  validAfter?: number;
}

export type VerifyResult =
  | { ok: true; claims: Record<string, unknown> }
  | { ok: false; rule: Rule };

/** Side issuers. Set per side in config; these are the contract's placeholder names. */
export const ISSUERS: Record<Side, string> = { ow: 'ow-issuer', ose: 'ose-issuer' };

const MAX_TOKEN_BYTES = 4096;
const MAX_LIFETIME_S = 600;
const ROLES = new Set(['admin', 'junior_admin', 'read_only']);
const DESIGNATIONS = new Set(['contributor', 'creator', 'dj']);
const OW_APPS = new Set(['ow', 'oa', 'osr']);
const ALLOWED_OSE = ['iss', 'aud', 'sub', 'brand', 'role', 'iat', 'nbf', 'exp', 'jti'];
const ALLOWED_OW = [...ALLOWED_OSE, 'designations'];
const B64URL = /^[A-Za-z0-9_-]*$/;

const refuse = (rule: Rule): VerifyResult => ({ ok: false, rule });

function decodeJson(part: string): { text: string; value: unknown } | null {
  if (!B64URL.test(part)) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(b64urlToBytes(part));
    return { text, value: JSON.parse(text) };
  } catch {
    return null;
  }
}

function b64urlToBytes(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Top-level member names of a JSON object text, in order (to see a name used twice). */
function topLevelNames(text: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let i = 0;
  let expectName = false;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      let raw = '';
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\') { raw += text[j]! + (text[j + 1] ?? ''); j += 2; } else { raw += text[j]; j++; }
      }
      if (depth === 1 && expectName) names.push(JSON.parse(`"${raw}"`));
      expectName = false;
      i = j + 1;
      continue;
    }
    if (c === '{' || c === '[') { depth++; if (c === '{' && depth === 1) expectName = true; }
    else if (c === '}' || c === ']') depth--;
    else if (c === ',' && depth === 1) expectName = true;
    i++;
  }
  return names;
}

async function verifySignature(jwk: JsonWebKey, signingInput: string, sig: Uint8Array): Promise<boolean> {
  if (sig.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig as BufferSource, new TextEncoder().encode(signingInput));
  } catch {
    return false;
  }
}

export async function verifyToken(token: string, ctx: VerifyContext): Promise<VerifyResult> {
  // 1. tc.header
  if (typeof token !== 'string' || token.length > MAX_TOKEN_BYTES) return refuse('tc.header');
  const parts = token.split('.');
  if (parts.length !== 3) return refuse('tc.header');
  const header = decodeJson(parts[0]!);
  if (!header || !isObject(header.value)) return refuse('tc.header');
  const h = header.value;
  if (h.alg !== 'ES256') return refuse('tc.header');
  if ('crit' in h || 'jwk' in h || 'jku' in h || 'x5u' in h) return refuse('tc.header');
  if (typeof h.kid !== 'string' || h.kid === '') return refuse('tc.header');
  let keys = ctx.keySet;
  if (!keys && ctx.loadKeys && ctx.keySetAddress) keys = await ctx.loadKeys(ctx.keySetAddress);
  if (!keys || !Object.prototype.hasOwnProperty.call(keys, h.kid)) return refuse('tc.header');

  // 2. tc.signature
  let sig: Uint8Array;
  try { sig = b64urlToBytes(parts[2]!); } catch { return refuse('tc.signature'); }
  if (!(await verifySignature(keys[h.kid]!, `${parts[0]}.${parts[1]}`, sig))) return refuse('tc.signature');

  // The payload is signed by our own side's key, so a bad shape is a contents problem, not an attack on the signature.
  const payload = decodeJson(parts[1]!);
  if (!payload || !isObject(payload.value)) return refuse('tc.contents');
  const c = payload.value;

  // 3. tc.time (also iss and aud)
  const { iat, nbf, exp } = c;
  if (c.iss !== (ctx.issuer ?? ISSUERS[ctx.side])) return refuse('tc.time');
  if (typeof c.aud !== 'string' || c.aud !== ctx.app) return refuse('tc.time');
  if (![iat, nbf, exp].every((n) => typeof n === 'number' && Number.isInteger(n))) return refuse('tc.time');
  const [i, n, e] = [iat as number, nbf as number, exp as number];
  if (e - i > MAX_LIFETIME_S || n > e) return refuse('tc.time');
  if (ctx.now >= e || ctx.now < n || i > ctx.now) return refuse('tc.time');

  // 4. tc.contents
  const allowed = new Set(ctx.side === 'ow' ? ALLOWED_OW : ALLOWED_OSE);
  const names = topLevelNames(payload.text);
  if (new Set(names).size !== names.length) return refuse('tc.contents');
  if (Object.keys(c).some((k) => !allowed.has(k))) return refuse('tc.contents');
  if (typeof c.jti !== 'string' || c.jti === '') return refuse('tc.contents');
  if (typeof c.sub !== 'string' || !/^[0-9a-f]{32}$/.test(c.sub)) return refuse('tc.contents');
  const hasBrand = 'brand' in c;
  const hasRole = 'role' in c;
  if (hasBrand !== hasRole) return refuse('tc.contents');
  if (hasBrand && (typeof c.brand !== 'string' || c.brand === '')) return refuse('tc.contents');
  if (hasRole && (typeof c.role !== 'string' || !ROLES.has(c.role))) return refuse('tc.contents');
  if ('designations' in c) {
    const d = c.designations;
    if (!Array.isArray(d) || d.some((x) => typeof x !== 'string' || !DESIGNATIONS.has(x))) return refuse('tc.contents');
  }
  if (ctx.side === 'ow' && !OW_APPS.has(String(c.aud))) return refuse('tc.contents');
  if (ctx.side === 'ose' && c.aud !== 'ose') return refuse('tc.contents');

  // 5. tc.valid_after
  if (typeof ctx.validAfter === 'number' && i <= ctx.validAfter) return refuse('tc.valid_after');

  // 6. tc.brand
  if (ctx.requestBrand !== undefined && c.brand !== ctx.requestBrand) return refuse('tc.brand');

  return { ok: true, claims: c };
}

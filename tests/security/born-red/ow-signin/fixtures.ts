/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHmac, createSign, generateKeyPairSync, createPublicKey, type KeyObject } from 'node:crypto';
import yaml from 'js-yaml';

/**
 * Loads the token contract fixtures and mints each one as a real token.
 * TEMPORARY source: the vendored copy next to this file. When OCR-docs PR 236
 * is merged and the brain pin bumped, read the fenced block from the pinned brain.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const doc = yaml.load(readFileSync(join(HERE, 'token-contract.fixtures.yaml'), 'utf8')) as any;
export const NOW: number = doc.now;
export const FIXTURES: any[] = doc.fixtures;
const byId = new Map<string, any>(FIXTURES.map((f) => [f.id, f]));

// Throwaway test keys (contract section 3). Generated per run; never real.
const KEY_IDS = ['test-ow-1', 'test-ow-2', 'test-ose-1', 'test-attacker-1'] as const;
const pairs = new Map<string, { privateKey: KeyObject; publicKey: KeyObject }>(
  KEY_IDS.map((id) => [id, generateKeyPairSync('ec', { namedCurve: 'P-256' })])
);
const jwkOf = (id: string) => ({ ...(pairs.get(id)!.publicKey.export({ format: 'jwk' }) as any), kid: id, alg: 'ES256' });

/** Which keys an app on a side trusts, by key state. */
export function keySetFor(side: 'ow' | 'ose', state?: string): Record<string, any> {
  if (side === 'ose') return { 'test-ose-1': jwkOf('test-ose-1') };
  if (state === 'overlap') return { 'test-ow-1': jwkOf('test-ow-1'), 'test-ow-2': jwkOf('test-ow-2') };
  if (state === 'after_overlap') return { 'test-ow-2': jwkOf('test-ow-2') };
  return { 'test-ow-1': jwkOf('test-ow-1') };
}

const b64 = (x: string | Buffer) => Buffer.from(x).toString('base64url');

function resolve(f: any): { header: any; claims: any } {
  const base = f.base ? resolve(byId.get(f.base)) : { header: {}, claims: {} };
  const header = f.header ? structuredClone(f.header) : structuredClone(base.header);
  let claims = f.claims ? structuredClone(f.claims) : structuredClone(base.claims);
  if (f.claims_set) claims = { ...claims, ...f.claims_set };
  if (f.claims_add) claims = { ...claims, ...f.claims_add };
  for (const k of f.claims_remove ?? []) delete claims[k];
  return { header, claims };
}

/** Mint one fixture into { token, ctx }; ctx is what the verifier is handed. */
export function mint(f: any) {
  const { header, claims } = resolve(f);
  if (header.jwk === 'embedded') header.jwk = jwkOf(f.key in Object.fromEntries(pairs) ? f.key : 'test-ow-1');
  const mintToken = (padBytes: number) => {
    const h = padBytes > 0 ? { ...header, pad: 'x'.repeat(padBytes) } : header;
    let payload = JSON.stringify(claims);
    if (f.raw_duplicate_claim) {
      const k = f.raw_duplicate_claim;
      payload = payload.slice(0, -1) + `,${JSON.stringify(k)}:${JSON.stringify('read_only')}}`;
    }
    const signingInput = `${b64(JSON.stringify(h))}.${b64(payload)}`;
    let sig: Buffer;
    if (f.key === 'none') sig = Buffer.alloc(0);
    else if (f.key === 'test-ow-1-public-as-secret')
      sig = createHmac('sha256', pairs.get('test-ow-1')!.publicKey.export({ type: 'spki', format: 'pem' }) as string).update(signingInput).digest();
    else {
      const s = createSign('SHA256').update(signingInput);
      sig = s.sign({ key: pairs.get(f.key)!.privateKey, dsaEncoding: f.signature_form === 'der' ? 'der' : 'ieee-p1363' });
    }
    return `${signingInput}.${b64(sig)}`;
  };
  let token = mintToken(0);
  if (f.token_size_bytes) {
    // Pad the header until the whole token is exactly the size asked for.
    const need = f.token_size_bytes - token.length;
    token = mintToken(Math.max(0, Math.floor(need * 0.75)));
    for (let i = 0; i < 8 && token.length !== f.token_size_bytes; i++) {
      const pad = (JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString()).pad as string | undefined)?.length ?? 0;
      token = mintToken(Math.max(0, pad + Math.ceil((f.token_size_bytes - token.length) * 0.75)));
    }
  }
  const side = f.side as 'ow' | 'ose';
  const ctx = {
    side,
    app: f.app ?? (side === 'ow' ? 'ow' : 'ose'),
    now: NOW,
    keySet: keySetFor(side, f.key_state),
    keySetAddress: side === 'ow' ? 'https://identity.ow.test/keys' : 'https://identity.ose.test/keys',
    requestBrand: f.request_brand,
    validAfter: f.valid_after,
    fetch: (..._args: unknown[]) => {
      throw new Error('a verifier must not fetch from a token header');
    },
  };
  return { token, ctx, claims, header };
}

export const publicOf = (id: string) => createPublicKey(pairs.get(id)!.publicKey.export({ type: 'spki', format: 'pem' }) as string);

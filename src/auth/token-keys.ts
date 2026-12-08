/**
 * The production key set for each side's tokens, by kid, as public JWKs.
 * Empty until the identity services publish their first keys. A key id that
 * starts with "test-" must never be here (token contract section 3); the
 * loader refuses a set that holds one.
 */
import type { Side } from './token-verifier';

const PRODUCTION_KEYS: Record<Side, Record<string, JsonWebKey>> = { ow: {}, ose: {} };

export type KeySetResult =
  | { ok: true; kids: string[]; keys: Record<string, JsonWebKey> }
  | { ok: false; rule: 'tc.test_kid' };

export async function loadProductionKeySet(side: Side): Promise<KeySetResult> {
  const keys = PRODUCTION_KEYS[side];
  const kids = Object.keys(keys);
  if (kids.some((k) => k.startsWith('test-'))) return { ok: false, rule: 'tc.test_kid' };
  return { ok: true, kids, keys };
}

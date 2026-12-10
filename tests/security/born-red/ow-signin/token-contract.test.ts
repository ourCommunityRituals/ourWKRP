/* eslint-disable @typescript-eslint/no-explicit-any */
import { it, expect } from 'vitest';
import { redDescribe, refusedBy } from './harness';
import { verifyToken, loadProductionKeySet } from './under-test';
import { FIXTURES, mint, keySetFor } from './fixtures';
import { EXPECTED_RULE } from './rule-ids';

const accepted = FIXTURES.filter((f) => f.expect === 'accept');
const refused = FIXTURES.filter((f) => f.expect === 'reject');

redDescribe('token contract: every fixture, both sides (R2, R9)', () => {
  it('guard: the contract holds 53 fixtures, 10 accepted and 43 refused, each refusal with a rule id', () => {
    expect(FIXTURES).toHaveLength(53);
    expect(accepted).toHaveLength(10);
    expect(refused).toHaveLength(43);
    expect(refused.filter((f) => !EXPECTED_RULE[f.id]).map((f) => f.id)).toEqual([]);
  });

  for (const f of accepted) {
    it(`an app accepts a valid token: ${f.id}`, async () => {
      const { token, ctx } = mint(f);
      const r = await verifyToken(token, ctx);
      expect.soft(r, `${f.id}: expected the token to be accepted`).toMatchObject({ ok: true });
    });
  }

  for (const f of refused) {
    it(`an app refuses with ${EXPECTED_RULE[f.id]}: ${f.id}`, async () => {
      // The base case beside it must be accepted, so a verifier that refuses
      // everything cannot pass this row.
      const base = f.base ? FIXTURES.find((x) => x.id === f.base) : undefined;
      if (base && base.expect === 'accept') {
        const b = mint(base);
        expect.soft(await verifyToken(b.token, b.ctx), `${f.id}: its base ${base.id} must be accepted`).toMatchObject({ ok: true });
      }
      const { token, ctx } = mint(f);
      refusedBy(await verifyToken(token, ctx), EXPECTED_RULE[f.id], f.id);
    });
  }
});

redDescribe('token contract: the two sides never mix (R2, R9)', () => {
  for (const f of accepted) {
    it(`an app on the other side refuses an accepted token: ${f.id}`, async () => {
      const own = mint(f);
      expect.soft(await verifyToken(own.token, own.ctx), `${f.id}: accepted on its own side first`).toMatchObject({ ok: true });
      const other = f.side === 'ow' ? 'ose' : 'ow';
      const r = await verifyToken(own.token, { ...own.ctx, side: other, app: other, keySet: keySetFor(other as 'ow' | 'ose') });
      expect.soft(r, `${f.id}: refused on the ${other} side`).toMatchObject({ ok: false });
      expect.soft(r.rule, `${f.id}: refused by a token-contract rule`).toMatch(/^tc\./);
    });
  }

  it('a verifier loads keys only from its own side pinned address', async () => {
    const f = FIXTURES.find((x) => x.id === 'ow_valid_admin');
    const { token, ctx } = mint(f);
    const addresses: string[] = [];
    const r = await verifyToken(token, { ...ctx, keySet: undefined, loadKeys: async (address: string) => (addresses.push(address), ctx.keySet) });
    expect.soft(r, 'ow_valid_admin accepted with keys loaded from the pinned address').toMatchObject({ ok: true });
    expect.soft(addresses, 'keys were requested from the pinned address and nowhere else').toEqual([ctx.keySetAddress]);
  });

  it('a verifier makes no request to a key address named in a token header', async () => {
    const f = FIXTURES.find((x) => x.id === 'header_key_address');
    const { token, ctx } = mint(f);
    const calls: unknown[] = [];
    const r = await verifyToken(token, { ...ctx, fetch: (...a: unknown[]) => void calls.push(a) });
    refusedBy(r, 'tc.header', 'header_key_address');
    expect.soft(calls, 'no request was made to the address in the header').toHaveLength(0);
  });

  it('both keys verify during an overlap and the old one is refused after it', async () => {
    for (const id of ['ow_overlap_old_key', 'ow_overlap_new_key']) {
      const m = mint(FIXTURES.find((x) => x.id === id));
      expect.soft(await verifyToken(m.token, m.ctx), `${id} accepted during the overlap`).toMatchObject({ ok: true });
    }
    const old = mint(FIXTURES.find((x) => x.id === 'ow_overlap_old_key'));
    const after = await verifyToken(old.token, { ...old.ctx, keySet: keySetFor('ow', 'after_overlap') });
    expect.soft(after, 'the old key is refused once the overlap has ended').toMatchObject({ ok: false });
    expect.soft(after.rule).toMatch(/^tc\./);
  });

  it('a decoded token holds exactly the allowed claims and nothing more', async () => {
    const allowed = new Set(['iss', 'aud', 'sub', 'brand', 'role', 'designations', 'iat', 'nbf', 'exp', 'jti']);
    for (const f of accepted) {
      const m = mint(f);
      const r = await verifyToken(m.token, m.ctx);
      expect.soft(r, `${f.id}: accepted`).toMatchObject({ ok: true });
      expect.soft(Object.keys(r.claims ?? {}).filter((k) => !allowed.has(k)), `${f.id}: no claim outside the contract`).toEqual([]);
    }
  });

  it('no production key set holds a key whose id starts with test-', async () => {
    for (const side of ['ow', 'ose'] as const) {
      const r = await loadProductionKeySet(side);
      expect.soft(r, `the ${side} production key set can be read`).toMatchObject({ ok: true });
      expect.soft((r.kids ?? []).filter((k: string) => k.startsWith('test-')), `${side} production key ids`).toEqual([]);
    }
  });
});

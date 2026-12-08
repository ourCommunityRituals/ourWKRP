import { describe, it, expect } from 'vitest';
import { verifyToken } from '../../src/auth/token-verifier';
import { FIXTURES, mint } from './born-red/ow-signin/fixtures';

// Shapes the contract fixtures do not reach: malformed tokens must be refused
// by a named rule, never accepted and never thrown.
const good = () => mint(FIXTURES.find((f) => f.id === 'ow_valid_admin'));
const b64 = (o: unknown) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

describe('token verifier: malformed tokens are refused by rule, not thrown', () => {
  it('a token without three parts is refused by tc.header', async () => {
    const { token, ctx } = good();
    expect(await verifyToken(token.split('.').slice(0, 2).join('.'), ctx)).toEqual({ ok: false, rule: 'tc.header' });
    expect(await verifyToken(`${token}.x`, ctx)).toEqual({ ok: false, rule: 'tc.header' });
  });

  it('a header that is not a JSON object is refused by tc.header', async () => {
    const { token, ctx } = good();
    const [, p, s] = token.split('.');
    for (const bad of [b64('not json'), b64('[]'), 'a$b']) {
      expect(await verifyToken(`${bad}.${p}.${s}`, ctx)).toEqual({ ok: false, rule: 'tc.header' });
    }
  });

  it('a header kid that is not a string is refused by tc.header', async () => {
    const { token, ctx } = good();
    const [, p, s] = token.split('.');
    expect(await verifyToken(`${b64({ alg: 'ES256', kid: 7 })}.${p}.${s}`, ctx)).toEqual({ ok: false, rule: 'tc.header' });
  });

  it('a signature that is not base64url is refused by tc.signature', async () => {
    const { token, ctx } = good();
    const [h, p] = token.split('.');
    expect(await verifyToken(`${h}.${p}.a$b`, ctx)).toEqual({ ok: false, rule: 'tc.signature' });
    expect(await verifyToken(`${h}.${p}.`, ctx)).toEqual({ ok: false, rule: 'tc.signature' });
  });

  it('a signed payload that is not a JSON object is refused by tc.contents', async () => {
    // Signed with the real key, so only the shape is wrong.
    const { ctx, token } = good();
    const m = mint({ ...FIXTURES.find((f) => f.id === 'ow_valid_admin'), id: 'x', claims: [] });
    expect(m.token.split('.').length).toBe(3);
    expect(await verifyToken(m.token, ctx)).toEqual({ ok: false, rule: 'tc.contents' });
    expect(token).not.toBe(m.token);
  });

  it('times that are not whole numbers are refused by tc.time', async () => {
    const base = FIXTURES.find((f) => f.id === 'ow_valid_admin');
    for (const set of [{ exp: 1800000400.5 }, { nbf: '1799999900' }, { iat: null }]) {
      const m = mint({ ...base, id: 'x', claims_set: set });
      expect(await verifyToken(m.token, m.ctx), JSON.stringify(set)).toEqual({ ok: false, rule: 'tc.time' });
    }
  });

  it('an app that is not one of the side apps is refused on every side', async () => {
    const base = FIXTURES.find((f) => f.id === 'ow_valid_admin');
    const m = mint({ ...base, id: 'x', claims_set: { aud: 'other' } });
    expect(await verifyToken(m.token, { ...m.ctx, app: 'other' })).toEqual({ ok: false, rule: 'tc.contents' });
    const o = mint(FIXTURES.find((f) => f.id === 'ose_valid_junior'));
    const w = mint({ ...FIXTURES.find((f) => f.id === 'ose_valid_junior'), id: 'y', claims_set: { aud: 'other' } });
    expect(await verifyToken(o.token, o.ctx)).toMatchObject({ ok: true });
    expect(await verifyToken(w.token, { ...w.ctx, app: 'other' })).toEqual({ ok: false, rule: 'tc.contents' });
  });
});

describe('token fixtures: the contract and the test table agree', () => {
  it('every refused fixture names the same rule in the contract as the test table expects', async () => {
    const { EXPECTED_RULE } = await import('./born-red/ow-signin/rule-ids');
    const refused = FIXTURES.filter((f) => f.expect === 'reject');
    expect(refused.filter((f) => f.expect_rule !== EXPECTED_RULE[f.id]).map((f) => f.id)).toEqual([]);
  });
});

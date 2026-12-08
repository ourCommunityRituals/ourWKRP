/**
 * THE ONE SEAM between these tests and the code they guard.
 *
 * Today every export is a stub that answers { ok: false, rule: 'not_built' }
 * and does nothing else. When the sign-in service and the token verifier are
 * built, this file is changed to import the real ones (a thin adapter is fine if
 * the real names differ), and the RED_FIRST switch is removed in the same PR.
 * No assertion, rule id or fixture is edited to make a test pass.
 *
 * Shapes the tests rely on (Aria and Bloodraven confirm or adjust the adapter):
 *   verifyToken(token, ctx)  -> { ok: true, claims } | { ok: false, rule: 'tc.*' }
 *   loadProductionKeySet(side) -> { ok: true, kids: string[] } | { ok: false, rule }
 *   createIdentityService(deps) -> the issuer: signIn, sessions, roles, erasure,
 *     passkeys, recovery, backupCodes, accounts, validAfter, limits, debug
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const notBuilt = () => ({ ok: false as const, rule: 'not_built' });

export async function verifyToken(_token: string, _ctx: any): Promise<any> {
  return notBuilt();
}

export async function loadProductionKeySet(_side: 'ow' | 'ose'): Promise<any> {
  return notBuilt();
}

// Any property read gives another stub; any call answers not_built; awaiting is safe.
function deepStub(): any {
  return new Proxy(function () {}, {
    get: (_t, prop) => (prop === 'then' ? undefined : deepStub()),
    apply: () => notBuilt(),
  });
}

export function createIdentityService(_deps: any): any {
  return deepStub();
}

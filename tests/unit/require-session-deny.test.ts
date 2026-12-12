/**
 * requireSession and the session route deny on ANY non-ok result, including a
 * reason they have never seen (OW-240). "unavailable" is a refusal, never a pass.
 *
 * @born-red OW-240 | method: injected fault, removed after: `!check.ok` changed
 *   to `check.reason === 'expired'` in require-session.ts (the unknown case red)
 *   | date: 2026-12-10
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/lib/session', () => ({
  validateSession: vi.fn(async () => ({ ok: false, reason: 'a-reason-nobody-handles' })),
  sessionsValidAfter: () => undefined,
}));

import { requireSession } from '../../src/lib/require-session';
import { handleAuthSession } from '../../src/handlers/auth-session';
import type { Env } from '../../src/types';

const env = { WKRP_KV: {} as KVNamespace } as unknown as Env;
const req = () => new Request('https://x.test/auth/session/me', { headers: { Cookie: 'wkrp_session=abc' } });

describe('an unknown refusal reason still denies', () => {
  it('requireSession returns a Response, not session data', async () => {
    const out = await requireSession(req(), env);
    expect.soft(out instanceof Response, 'a refusal, not a session').toBe(true);
    expect.soft((out as Response).status).toBe(401);
  });
  it('the session route answers 401, never 200', async () => {
    const res = await handleAuthSession(req(), env);
    expect.soft(res.status).toBe(401);
  });
});

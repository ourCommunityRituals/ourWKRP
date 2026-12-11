/**
 * Every KV key family ourWKRP writes (OW-266 follow-up).
 *
 * A family is the `wkrp:<name>:` prefix. `credential` means the part after the
 * prefix is itself a secret (a session bearer token, an OAuth state value), so
 * logs mask it. `opaque` means the part is an id or a hashed value. A new
 * family must be listed here: tests/unit/log-default-deny.test.ts reads every
 * `wkrp:<name>:` literal in src and fails when one is missing.
 */
export const KV_FAMILIES: Readonly<Record<string, 'credential' | 'opaque'>> = {
  auth: 'credential',
  session: 'credential',
  session_index: 'opaque',
  tokens: 'opaque',
  lastfm: 'opaque',
  last_sync: 'opaque',
  apple_token: 'opaque',
  track_spotify_uri: 'opaque',
  rl: 'opaque',
};

export const CREDENTIAL_FAMILY_PREFIXES: readonly string[] = Object.entries(KV_FAMILIES)
  .filter(([, kind]) => kind === 'credential')
  .map(([name]) => `wkrp:${name}:`);

/** The names, as a regex alternation for the log shape. */
export const KV_FAMILY_ALTERNATION = Object.keys(KV_FAMILIES).join('|');

/**
 * Which keys each log event may carry (OW-262).
 *
 * A key that is not listed for its event is dropped from the line, and the
 * line names the dropped keys in `dropped_keys` (key names are code, not data).
 * This replaces trusting a denylist of key names: a person's name, a playlist
 * name or a venue under any other key used to reach the log.
 *
 * Rules for an entry:
 *  - opaque ids, the brand id, counts, status words, error classes: yes;
 *  - a person's name or handle, a playlist or venue or source name, a URL with a
 *    query, a token or a piece of one, a free-text error message: never;
 *  - spread results (sync, import) are filtered here, so only the counts listed
 *    for the event get through.
 * tests/unit/log-allowlist.test.ts reads every log call in src and fails when an
 * event or a literal key is not listed here, or an entry here is no longer used.
 * An event type that is not listed (a test-only type) passes through the
 * redactor as before.
 */
export const LOG_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  ADMIN_ROLE_GRANT: ['contributorId', 'role'],
  ADMIN_SKINS_GRANT: ['contributorId', 'on'],
  ATTRIBUTION_CREATED: ['dj_id', 'id', 'listener_id', 'track_id'],
  AUDIT: ['action', 'actor_id', 'brand_id', 'outcome', 'request_id', 'resource_id', 'resource_type'],
  AUDIT_RETENTION_PURGE: ['cutoff', 'purged'],
  AUDIT_WRITE_FAILED: ['action', 'outcome'],
  AUTH_CALLBACK_CONTRIBUTOR_UPSERTED: ['contributorId'],
  AUTH_CALLBACK_DENIED: [],
  AUTH_CALLBACK_ERROR: [],
  AUTH_CALLBACK_INVALID: ['has_code', 'has_state'],
  AUTH_CALLBACK_PROFILE: ['fetched'],
  AUTH_CALLBACK_STATE_MISS: [],
  AUTH_CALLBACK_SUCCESS: ['contributorId', 'gen'],
  AUTH_CALLBACK_UNSAFE_REDIRECT: [],
  AUTH_CONTRIBUTOR_CREATED: ['id'],
  AUTH_CONTRIBUTOR_UPDATED: ['id'],
  AUTH_START_ERROR: [],
  AUTH_START_INVALID: ['reason'],
  AUTH_START_REDIRECT: ['gen'],
  CATALOG_EXPORT: ['brand_id', 'format', 'user'],
  CATALOG_QUERY: ['brand_id', 'conditions', 'has_search', 'limit'],
  CSRF_ORIGIN_BLOCKED: ['method', 'origin', 'path'],
  DISCOVERY_PLAYLIST_CREATED: ['listener', 'playlist_id'],
  DISCOVERY_PLAYLIST_ERROR: ['listenerId', 'trackId'],
  DJ_SET_ENDED: ['set_id'],
  DJ_SET_STARTED: ['dj_id', 'set_id'],
  DJ_SET_TRACK_ADDED: ['playback_event_id', 'set_id', 'track_id'],
  EVENT_MUSIC_QUERY: ['event_id'],
  FACET_DECLARED: ['contributor', 'depth', 'domain', 'id'],
  FACET_REDEPTHED: ['contributor', 'depth', 'domain', 'id'],
  FACET_REMOVED: ['contributor', 'id'],
  IMPORT_COMPLETE: ['contributorId', 'format', 'tracks_new', 'tracks_matched', 'contributions_created', 'contributions_skipped', 'duration_ms'],
  IMPORT_ERROR: ['contributorId', 'format'],
  IMPORT_PARSED: ['format', 'trackCount'],
  IMPORT_PARSE_ERROR: [],
  IMPORT_REQUEST: ['contributorId', 'csvLength', 'sourceType'],
  IMPORT_START: ['contributorId', 'sourceType'],
  KV_DELETE: ['key', 'revoked'],
  KV_HIT: ['key'],
  KV_MISS: ['key'],
  KV_WRITE: ['count', 'encrypted', 'expires_at', 'key', 'ttl', 'value'],
  LASTFM_API_ERROR: [],
  LASTFM_AUTH_COMPLETE: ['userId'],
  LASTFM_AUTH_FAILED: ['userId'],
  LASTFM_AUTH_START: ['userId'],
  LASTFM_BATCH: ['batch_size', 'batch_start'],
  LASTFM_DEDUP: ['scrobbles', 'unique_tracks'],
  LASTFM_RATE_LIMITED: ['attempt', 'delay_ms', 'status'],
  LASTFM_RECENT_TRACKS_COMPLETE: ['capped', 'pages_fetched', 'total_fetched', 'total_pages'],
  LASTFM_RECENT_TRACKS_PAGE: ['page', 'total', 'total_pages', 'tracks_on_page'],
  LASTFM_SESSION_OBTAINED: [],
  LASTFM_SYNC_COMPLETE: ['artists_tagged', 'contributions_created', 'contributor_id', 'duration_ms', 'tracks_processed', 'tracks_synced'],
  LASTFM_SYNC_EMPTY: ['contributor_id'],
  LASTFM_SYNC_ERROR: ['userId'],
  LASTFM_SYNC_START: ['contributor_id', 'from'],
  LINKED_ACCOUNT_CONFLICT: ['contributorId', 'error', 'platform', 'reason'],
  LINKED_ACCOUNT_SOURCE_CREATED: ['contributorId', 'id', 'platform'],
  LOGOUT: [],
  LOGOUT_FAILED: ['error'],
  OAUTH_AUTH_URL: [],
  OAUTH_TOKEN_ERROR: ['status'],
  OAUTH_TOKEN_EXCHANGE: [],
  OAUTH_TOKEN_SUCCESS: ['expires_in', 'has_refresh'],
  OSE_VOTE_CLOSE_FAILED: ['status', 'tries'],
  OSE_VOTE_LINK_SKIPPED: ['status', 'step'],
  PAGE_SERVE: ['brand_id', 'path'],
  PLAYLIST_CREATED: ['brand_id', 'creator', 'id'],
  PLAYLIST_TRACKS_ADDED: ['count', 'playlist_id'],
  PLAYLIST_TRACKS_REMOVED: ['count', 'playlist_id'],
  PORTFOLIO_PLAYLIST_ADDED: ['contributor', 'id', 'platform'],
  PORTFOLIO_PLAYLIST_REMOVED: ['contributor', 'id'],
  PROFILE_LAYOUT_SET: ['contributorId', 'skin'],
  PROFILE_SLUG_CLAIMED: ['brand_id', 'contributor'],
  PROFILE_TYPE_SET: ['contributorId', 'profileType'],
  PROFILE_VOTABLE_SET: ['contributorId', 'votable'],
  PUSH_APPLE_ERROR: ['trackIsrc', 'userId'],
  PUSH_APPLE_SAVED: ['appleMusicId', 'trackIsrc', 'userId'],
  PUSH_SKIP_NO_URI: ['platform', 'trackId', 'userId'],
  PUSH_SPOTIFY_ERROR: ['trackId', 'userId'],
  PUSH_SPOTIFY_FAILED: ['status', 'trackId', 'userId'],
  PUSH_SPOTIFY_SAVED: ['trackId', 'userId'],
  RATE_LIMITED: ['bucket', 'path'],
  RATE_LIMIT_ERROR: ['bucket', 'error'],
  REGISTER_CLEANUP_FAILED: ['id'],
  REGISTER_FAILED: ['error', 'id'],
  REGISTER_SUCCESS: ['brand_id', 'id'],
  ROUTE: ['method', 'path', 'timestamp'],
  SCHEDULED_AUDIT_PURGE: ['cron', 'purged'],
  SCHEDULED_AUDIT_PURGE_FAILED: ['cron'],
  SESSION_INVALID: ['reason'],
  SESSION_NO_CONTRIBUTOR: ['userId'],
  SESSION_TOUCH_FAILED: ['error'],
  SESSION_VALID: ['userId'],
  SPONSOR_REPORT: ['event_id'],
  SPOTIFY_API_ERROR: ['path'],
  SPOTIFY_AUDIO_FEATURES_BATCH: ['batch_size', 'batch_start', 'features_found'],
  SPOTIFY_AUDIO_FEATURES_BATCH_ERROR: ['batch_size', 'batch_start'],
  SPOTIFY_AUDIO_FEATURES_RESULT: ['batches_attempted', 'batches_failed', 'features_found', 'status', 'tracks_requested'],
  SPOTIFY_AUDIO_FEATURES_UNAVAILABLE: ['batch_start', 'batches_skipped', 'reason'],
  SPOTIFY_NOT_ENTITLED: ['path', 'status'],
  SPOTIFY_PAGE_FETCHED: ['fetched', 'total'],
  SPOTIFY_RATE_LIMITED: ['attempt', 'path', 'retry_after'],
  SPOTIFY_TRACKS_ADDED: ['batch_start', 'count', 'playlist'],
  STATS_ERROR: ['brand_id', 'error'],
  SYNC_AUDIO_FEATURES: ['status', 'total'],
  SYNC_AUDIO_FEATURES_DEGRADED: ['contributorId', 'features_found', 'status', 'tracks_requested'],
  SYNC_AUDIO_FEATURES_ERROR: [],
  SYNC_COMPLETE: ['audio_features_status', 'audio_features_synced', 'contributions_created', 'contributorId', 'duration_ms', 'playlists_skipped', 'playlists_synced', 'tracks_synced'],
  SYNC_ERROR: ['userId'],
  SYNC_INVALID_SESSION: ['userId'],
  SYNC_NO_SESSION: ['userId'],
  SYNC_NO_TOKEN: ['userId'],
  SYNC_PLAYLISTS_FETCHED: ['contributorId', 'count'],
  SYNC_PLAYLIST_ERROR: ['playlist'],
  SYNC_PLAYLIST_NOT_OWNED: ['playlist'],
  SYNC_PLAYLIST_SKIP: ['playlist_id', 'snapshot'],
  SYNC_PLAYLIST_TRACKS: ['playlist_id', 'tracks'],
  SYNC_RATE_LIMITED: ['retry_after', 'userId'],
  SYNC_RESPONSE: ['audio_features_status', 'audio_features_synced', 'contributions_created', 'duration_ms', 'playlists_skipped', 'playlists_synced', 'tracks_synced', 'userId'],
  SYNC_START: ['contributorId'],
  SYNC_USER_MISMATCH: ['sessionUser'],
  SYNC_USER_NOT_FOUND: ['userId'],
  TOKEN_MISSING: ['userId'],
  TOKEN_REFRESH_FAILED: ['userId'],
  TOKEN_REFRESH_START: ['userId'],
  TOKEN_REFRESH_SUCCESS: ['expires_in', 'userId'],
  TOKEN_VALID: ['expires_in_ms', 'userId'],
};

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const WORD = /^[a-z][a-z0-9_]{0,39}$/;
const ORIGIN = /^https?:\/\/[A-Za-z0-9.-]{1,100}(:\d{1,5})?$/;
const isCount = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);

/**
 * The shape an allowed key's value must have (OW-265). A value that does not fit is
 * replaced in the line, never logged. Only keys that could hold text a caller or a
 * request controls are listed; opaque ids and counts elsewhere stay as they are.
 */
export const LOG_VALUE_SHAPES: Readonly<Record<string, Readonly<Record<string, (v: unknown) => boolean>>>> = {
  CATALOG_QUERY: {
    brand_id: (v) => typeof v === 'string' && ID.test(v),
    conditions: isCount,
    limit: isCount,
    has_search: (v) => typeof v === 'boolean',
  },
  CATALOG_EXPORT: {
    brand_id: (v) => typeof v === 'string' && ID.test(v),
    user: (v) => typeof v === 'string' && ID.test(v),
    format: (v) => typeof v === 'string' && WORD.test(v),
  },
  AUTH_START_INVALID: { reason: (v) => typeof v === 'string' && WORD.test(v) },
  LINKED_ACCOUNT_CONFLICT: {
    reason: (v) => typeof v === 'string' && WORD.test(v),
    platform: (v) => typeof v === 'string' && WORD.test(v),
    contributorId: (v) => typeof v === 'string' && ID.test(v),
  },
  // The origin header is attacker-controlled: only scheme, host and port may pass.
  CSRF_ORIGIN_BLOCKED: {
    method: (v) => typeof v === 'string' && /^[A-Z]{3,10}$/.test(v),
    origin: (v) => v === null || (typeof v === 'string' && ORIGIN.test(v)),
  },
};

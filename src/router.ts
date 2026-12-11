/**
 * ourWKRP — Central Router
 *
 * Route table:
 *
 *   GET  /health                    → health check
 *   GET  /ui.css                    → shared design system CSS (@ocr/ui)
 *   GET  /                          → connect page (or catalog if session)
 *   GET  /catalog                   → catalog page
 *   GET  /create                    → playlist creation page
 *   GET  /import                    → CSV import page
 *   GET  /dashboard                 → DJ dashboard page
 *   GET  /stats                     → catalog stats page
 *   GET  /privacy                   → privacy page (what we keep, cookies, your rights)
 *   POST /auth/register             → sign up by name (no Spotify) → contributor + session
 *   GET  /auth/start                → initiate Spotify OAuth + PKCE
 *   GET  /auth/callback             → Spotify redirect handler
 *   POST /auth/logout               → clear session cookie + KV
 *   GET  /auth/session/me           → get contributor profile from session cookie
 *   POST /admin/roles/grant         → admin-token-gated grant of dj/curator (F1)
 *   POST /admin/skins/grant         → admin-token-gated custom-looks add-on, on or off
 *   POST /spotify/sync/:userId      → sync playlists/tracks/audio-features
 *   POST /import/:contributorId     → import CSV library file
 *
 *   --- Catalog API (WKRP-6) ---
 *   GET  /api/tracks                → filtered, searchable, paginated tracks
 *   GET  /api/contributors          → all contributors with track counts
 *   GET  /api/contributors/:id        → contributor profile JSON
 *   GET  /api/contributors/:id/brands → cross-brand contributor discovery
 *   GET  /contributor/:id             → contributor profile page (HTML)
 *   GET  /c/:slug                     → same profile page via vanity slug (OW-122)
 *   POST /api/profile/slug            → claim/change own vanity slug (OW-122)
 *   POST /api/profile/type            → set/change/clear own profile type (artist | sports)
 *   POST /api/profile/votable         → opt in to / withdraw from "people may vote for me"
 *   GET  /api/profile/layout          → own profile skin (arrangement + skin .md)
 *   PUT  /api/profile/layout          → save own profile skin from a skin .md file
 *   GET  /look                        → self-serve skin editor page (HTML)
 *   GET  /api/playlists/:id         → contributor playlists (by contributor) or single playlist (by UUID)
 *   GET  /api/stats                 → catalog statistics (contributor count floored, K = 5)
 *   GET  /api/brands                → all brands with counts (both counts floored, K = 5)
 *   GET  /api/layers                → track counts per layer
 *   GET  /api/export/tracks         → export the catalog's tracks (WKRP-29)
 *   DELETE /api/contributors/:id/identity → right to erasure (lib/erasure.ts)
 *   GET  /api/me/export             → download my data, self only (handlers/privacy.ts)
 *
 *   --- Playlist Builder (WKRP-7 MVP) ---
 *   POST   /api/playlists              → create curated playlist
 *   POST   /api/playlists/:id/tracks   → add tracks to playlist
 *   DELETE /api/playlists/:id/tracks   → remove tracks from playlist
 *   GET    /api/playlists/:id/export   → export playlist as JSON (ISRCs)
 *
 *   --- Portfolio (preferred playlists) ---
 *   POST   /api/portfolio                  → add a playlist URL to the portfolio
 *   GET    /api/contributors/:id/portfolio → a contributor's portfolio
 *   DELETE /api/portfolio/:id              → remove a playlist from the portfolio
 *
 *   --- Flag Facets (declared domains + depth) ---
 *   POST   /api/facets                     → declare (or re-depth) a (domain, depth) facet
 *   DELETE /api/facets/:id                 → remove a facet
 *   (facets also fold into GET /api/contributors/:id)
 *
 *   --- DJ live sets and attribution (WKRP-22; playback events OW-219) ---
 *   POST /api/sets                  → start a live set (ends the DJ's previous live set)
 *   POST /api/sets/:id/tracks       → the set's DJ logs the song now playing (new playback event)
 *   POST /api/sets/:id/end          → end a live set (closes its open playback event)
 *   POST /api/attributions          → a listener's tap: credit a DJ for a track
 *   GET  /dj/:id/live               → live set JSON with now_playing (null when not live)
 *   GET  /dj/:id/stats              → DJ stats (listener counts floored, K = 5)
 *   GET  /dj/:id/poster             → printable QR poster page (HTML)
 *   GET  /dj/:id                    → live set page (HTML)
 *   (an erased DJ's live sets end with the erasure: lib/erasure.ts)
 *
 *   --- Cross-product (OurSharedEvents; service token required) ---
 *   GET  /api/events/:eventId/music    → an event's sets, top tracks and floored counts
 *   GET  /api/sponsors/:eventId/report → sponsor report: floored counts per DJ, hour, track
 *   (both build every count from the same floored taps: lib/event-attributions.ts)
 *
 *   --- Last.fm Integration ---
 *   GET  /auth/lastfm/start         → redirect to Last.fm auth
 *   GET  /auth/lastfm/callback      → exchange token for session key
 *   POST /lastfm/sync/:userId       → sync scrobble history + tags
 *   GET  /lastfm/status/:userId     → check Last.fm connection status
 *
 *   *                               → 404
 *
 * Music switch (lib/music-switch.ts, OW-224): with MUSIC_ENABLED = "off" every
 * music route above answers the 404 at the bottom of this table. Kept on:
 * /health, /ui.css, /, sign-up, session, logout, the admin role and skins grants,
 * profiles (/contributor/:id, /c/:slug, /api/contributors[/:id[/brands]],
 * /api/profile/* incl. votable and layout), the /look skin editor,
 * /api/brands, facets and erasure.
 * tests/unit/music-switch.test.ts reads this table, so a new route here is
 * closed by the switch unless that test names it as kept.
 */

import type { Env } from './types';
import { routePattern } from './lib/route-pattern';
import { serveCss } from '@ocr/ui/css';

let uiCssEtagMemo: { css: string; etag: string } | undefined;
/**
 * /ui.css with ETag revalidation (OSE-1398). The href never changes, so
 * @ocr/ui's 24h max-age would pair new HTML with stale CSS for a day after
 * every .ocr-hub-ref bump; a strong ETag + must-revalidate costs one 304.
 */
async function revalidatingCss(request: Request): Promise<Response> {
  const res = serveCss();
  const css = await res.text();
  if (uiCssEtagMemo?.css !== css) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(css));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    uiCssEtagMemo = { css, etag: `"${hex.slice(0, 32)}"` };
  }
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  headers.set('ETag', uiCssEtagMemo.etag);
  if (request.headers.get('If-None-Match') === uiCssEtagMemo.etag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(css, { status: res.status, headers });
}
import { handleHealth } from './handlers/health';
import { handleAuthStart } from './handlers/auth-start';
import { handleRegister } from './handlers/auth-register';
import { handleAuthCallback } from './handlers/auth-callback';
import { handleAuthSession } from './handlers/auth-session';
import { handleLogout } from './handlers/auth-logout';
import { handleSync } from './handlers/sync';
import { handlePages } from './handlers/pages';
import { handleImport } from './handlers/import';
import { handleGetTracks, handleGetContributors, handleGetContributorPlaylists, handleGetContributorProfile, handleGetStats, handleGetBrands, handleGetContributorBrands, handleGetLayers } from './handlers/catalog';
import { handleEraseIdentity, handleExportMyData } from './handlers/privacy';
import { handleCreatePlaylist, handleGetPlaylist, handleAddPlaylistTracks, handleRemovePlaylistTracks, handleExportPlaylist } from './handlers/playlist';
import { handleAddPortfolioPlaylist, handleGetPortfolio, handleRemovePortfolioPlaylist } from './handlers/portfolio';
import { handleClaimProfileSlug, handleSetProfileType, handleSetVotable, handleGetProfileLayout, handlePutProfileLayout } from './handlers/profile';
import { handleDeclareFacet, handleRemoveFacet } from './handlers/facets';
import { handleLastfmAuthStart, handleLastfmAuthCallback, handleLastfmSync, handleLastfmStatus } from './handlers/lastfm';
import { handleStartSet, handleAddSetTrack, handleEndSet, handleCreateAttribution, handleGetDjStats, handleGetLiveSet } from './handlers/dj';
import { handleExportTracks } from './handlers/export';
import { handleSponsorReport } from './handlers/sponsor';
import { handleGetEventMusic } from './handlers/events';
import { handleGrantRole } from './handlers/admin-roles';
import { handleGrantSkins } from './handlers/admin-skins';
import { addCorsHeaders } from './lib/cors';
import { addSecurityHeaders } from './lib/security-headers';
import { enforceRateLimit } from './lib/rate-limit';
import { isAllowedMutation } from './lib/origin-check';
import { extractUuid, UUID_RE } from './lib/route-path';
import { log } from './lib/logger';
import { musicOff, isMusicPath } from './lib/music-switch';

export async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  log('ROUTE', { method, path: routePattern(path), timestamp: new Date().toISOString() });

  // CORS preflight
  if (method === 'OPTIONS') {
    return addCorsHeaders(new Response(null, { status: 204 }), request, env);
  }

  // Rate limiting — throttle expensive/abuse-prone routes before dispatch.
  const limited = await enforceRateLimit(request, env, method, path);
  if (limited) {
    return addCorsHeaders(addSecurityHeaders(limited), request, env);
  }

  // CSRF defense-in-depth: reject cross-origin mutations (atop SameSite=Lax).
  if (!isAllowedMutation(request, env, method)) {
    log('CSRF_ORIGIN_BLOCKED', { method, path: routePattern(path), origin: request.headers.get('Origin') });
    const blocked = Response.json(
      { ok: false, status: 403, error: 'Cross-origin request blocked' },
      { status: 403 },
    );
    return addCorsHeaders(addSecurityHeaders(blocked), request, env);
  }

  let response: Response;

  // Music switch (lib/music-switch.ts): with MUSIC_ENABLED = "off", every
  // music route answers exactly like a route that does not exist.
  if (musicOff(env) && isMusicPath(path)) {
    response = Response.json({ ok: false, status: 404, error: 'Not found' }, { status: 404 });
  }
  // Health
  else if (method === 'GET' && path === '/health') {
    response = await handleHealth(request, env);
  }
  // Shared design system CSS
  else if (method === 'GET' && path === '/ui.css') {
    response = await revalidatingCss(request);
  }
  // Auth endpoints
  else if (method === 'POST' && path === '/auth/register') {
    response = await handleRegister(request, env);
  }
  // Admin: confer a privileged role (dj/curator) — token-gated, F1.
  else if (method === 'POST' && path === '/admin/roles/grant') {
    response = await handleGrantRole(request, env);
  }
  else if (method === 'POST' && path === '/admin/skins/grant') {
    response = await handleGrantSkins(request, env);
  }
  else if (method === 'GET' && path === '/auth/start') {
    response = await handleAuthStart(request, env);
  }
  else if (method === 'GET' && path === '/auth/callback') {
    response = await handleAuthCallback(request, env);
  }
  else if (method === 'POST' && path === '/auth/logout') {
    response = await handleLogout(request, env);
  }
  else if (method === 'GET' && path === '/auth/session/me') {
    response = await handleAuthSession(request, env);
  }
  // Spotify sync (legacy, still functional for <=5 users)
  else if (method === 'POST' && path.startsWith('/spotify/sync/')) {
    response = await handleSync(request, env);
  }
  // CSV import
  else if (method === 'POST' && path.startsWith('/import/')) {
    const contributorId = extractUuid(path, '/import/');
    if (!contributorId) {
      response = Response.json({ ok: false, error: 'Invalid contributor ID format' }, { status: 400 });
    } else {
      response = await handleImport(request, env, contributorId);
    }
  }

  // --- Catalog API (WKRP-6) ---
  else if (method === 'GET' && path === '/api/tracks') {
    response = await handleGetTracks(request, env);
  }
  else if (method === 'GET' && path === '/api/me/export') {
    response = await handleExportMyData(request, env);
  }
  else if (method === 'DELETE' && path.startsWith('/api/contributors/') && path.endsWith('/identity')) {
    const contributorId = extractUuid(path, '/api/contributors/', '/identity');
    if (!contributorId) {
      response = Response.json({ ok: false, error: 'Invalid contributor ID format' }, { status: 400 });
    } else {
      response = await handleEraseIdentity(request, env, contributorId);
    }
  }
  else if (method === 'GET' && path.startsWith('/api/contributors/') && path.endsWith('/brands')) {
    const contributorId = extractUuid(path, '/api/contributors/', '/brands');
    if (!contributorId) {
      response = Response.json({ ok: false, error: 'Invalid contributor ID format' }, { status: 400 });
    } else {
      response = await handleGetContributorBrands(request, env, contributorId);
    }
  }
  else if (method === 'GET' && path.startsWith('/api/contributors/') && path.endsWith('/portfolio')) {
    const contributorId = extractUuid(path, '/api/contributors/', '/portfolio');
    if (!contributorId) {
      response = Response.json({ ok: false, error: 'Invalid contributor ID format' }, { status: 400 });
    } else {
      response = await handleGetPortfolio(request, env, contributorId);
    }
  }
  else if (method === 'GET' && path.startsWith('/api/contributors/') && !path.includes('/brands') && !path.endsWith('/portfolio')) {
    const contributorId = extractUuid(path, '/api/contributors/');
    if (!contributorId) {
      response = Response.json({ ok: false, error: 'Invalid contributor ID format' }, { status: 400 });
    } else {
      response = await handleGetContributorProfile(request, env, contributorId);
    }
  }
  else if (method === 'GET' && path === '/api/contributors') {
    response = await handleGetContributors(request, env);
  }
  else if (method === 'GET' && path === '/api/stats') {
    response = await handleGetStats(request, env);
  }
  else if (method === 'GET' && path === '/api/layers') {
    response = await handleGetLayers(request, env);
  }
  else if (method === 'GET' && path === '/api/brands') {
    response = await handleGetBrands(request, env);
  }

  // --- Playlist routes (WKRP-6 contributor playlists + WKRP-7 playlist builder) ---
  else if (method === 'POST' && path === '/api/playlists') {
    response = await handleCreatePlaylist(request, env);
  }
  else if (method === 'GET' && path.startsWith('/api/playlists/') && path.endsWith('/export')) {
    const playlistId = extractUuid(path, '/api/playlists/', '/export');
    if (!playlistId) {
      response = Response.json({ ok: false, error: 'Invalid playlist ID' }, { status: 400 });
    } else {
      response = await handleExportPlaylist(request, env, playlistId);
    }
  }
  else if (path.startsWith('/api/playlists/') && path.endsWith('/tracks')) {
    const playlistId = extractUuid(path, '/api/playlists/', '/tracks');
    if (!playlistId) {
      response = Response.json({ ok: false, error: 'Invalid playlist ID' }, { status: 400 });
    } else if (method === 'POST') {
      response = await handleAddPlaylistTracks(request, env, playlistId);
    } else if (method === 'DELETE') {
      response = await handleRemovePlaylistTracks(request, env, playlistId);
    } else {
      response = Response.json({ ok: false, error: 'Method not allowed' }, { status: 405 });
    }
  }
  else if (method === 'GET' && path.startsWith('/api/playlists/')) {
    const id = path.slice('/api/playlists/'.length);
    if (UUID_RE.test(id)) {
      response = await handleGetPlaylist(request, env, id);
    } else {
      // Treat as contributor ID for contributor playlists
      response = await handleGetContributorPlaylists(request, env, id);
    }
  }

  // --- Portfolio (preferred playlists) ---
  else if (method === 'POST' && path === '/api/portfolio') {
    response = await handleAddPortfolioPlaylist(request, env);
  }
  else if (method === 'DELETE' && path.startsWith('/api/portfolio/')) {
    const id = path.slice('/api/portfolio/'.length);
    if (!UUID_RE.test(id)) {
      response = Response.json({ ok: false, error: 'Invalid playlist ID' }, { status: 400 });
    } else {
      response = await handleRemovePortfolioPlaylist(request, env, id);
    }
  }

  // --- Profile vanity slug (OW-122) ---
  else if (method === 'POST' && path === '/api/profile/slug') {
    response = await handleClaimProfileSlug(request, env);
  }
  // --- Profile type (profiles-and-voting launch, story 2) ---
  else if (method === 'POST' && path === '/api/profile/type') {
    response = await handleSetProfileType(request, env);
  }
  // --- "People may vote for me" (profiles-and-voting launch, story 3) ---
  else if (method === 'POST' && path === '/api/profile/votable') {
    response = await handleSetVotable(request, env);
  }
  // --- Profile skin (self-serve skin editor; lib/layout-skins.ts) ---
  else if (method === 'GET' && path === '/api/profile/layout') {
    response = await handleGetProfileLayout(request, env);
  }
  else if (method === 'PUT' && path === '/api/profile/layout') {
    response = await handlePutProfileLayout(request, env);
  }
  else if (method === 'GET' && path === '/look') {
    response = await handlePages(request, env);
  }

  // --- Flag Facets (declared domains + depth) ---
  else if (method === 'POST' && path === '/api/facets') {
    response = await handleDeclareFacet(request, env);
  }
  else if (method === 'DELETE' && path.startsWith('/api/facets/')) {
    const id = path.slice('/api/facets/'.length);
    if (!UUID_RE.test(id)) {
      response = Response.json({ ok: false, error: 'Invalid facet ID' }, { status: 400 });
    } else {
      response = await handleRemoveFacet(request, env, id);
    }
  }

  // --- Last.fm Integration ---
  else if (method === 'GET' && path === '/auth/lastfm/start') {
    response = await handleLastfmAuthStart(request, env);
  }
  else if (method === 'GET' && path === '/auth/lastfm/callback') {
    response = await handleLastfmAuthCallback(request, env);
  }
  else if (method === 'POST' && path.startsWith('/lastfm/sync/')) {
    response = await handleLastfmSync(request, env);
  }
  else if (method === 'GET' && path.startsWith('/lastfm/status/')) {
    response = await handleLastfmStatus(request, env);
  }

  // Pages
  // --- DJ Attribution (WKRP-22) ---
  else if (method === 'POST' && path === '/api/sets') {
    response = await handleStartSet(request, env);
  }
  else if (method === 'POST' && path.startsWith('/api/sets/') && path.endsWith('/tracks')) {
    const setId = path.slice('/api/sets/'.length, -'/tracks'.length);
    response = await handleAddSetTrack(request, env, setId);
  }
  else if (method === 'POST' && path.startsWith('/api/sets/') && path.endsWith('/end')) {
    const setId = path.slice('/api/sets/'.length, -'/end'.length);
    response = await handleEndSet(request, env, setId);
  }
  else if (method === 'POST' && path === '/api/attributions') {
    response = await handleCreateAttribution(request, env);
  }
  else if (method === 'GET' && path.startsWith('/dj/') && path.endsWith('/stats')) {
    const djId = path.slice('/dj/'.length, -'/stats'.length);
    response = await handleGetDjStats(request, env, djId);
  }
  else if (method === 'GET' && path.startsWith('/dj/') && path.endsWith('/live')) {
    const djId = path.slice('/dj/'.length, -'/live'.length);
    response = await handleGetLiveSet(request, env, djId);
  }

  // --- Catalog Export (WKRP-29) ---
  else if (method === 'GET' && path === '/api/export/tracks') {
    response = await handleExportTracks(request, env);
  }

  // --- Sponsor Reporting (WKRP-25) ---
  else if (method === 'GET' && path.startsWith('/api/sponsors/') && path.endsWith('/report')) {
    const eventId = path.slice('/api/sponsors/'.length, -'/report'.length);
    response = await handleSponsorReport(request, env, eventId);
  }

  // --- OurSharedEvents Integration (WKRP-26) ---
  else if (method === 'GET' && path.startsWith('/api/events/') && path.endsWith('/music')) {
    const eventId = path.slice('/api/events/'.length, -'/music'.length);
    response = await handleGetEventMusic(request, env, eventId);
  }

  // Pages — DJ poster must match before generic /dj/ page
  else if (method === 'GET' && path.startsWith('/dj/') && path.endsWith('/poster')) {
    response = await handlePages(request, env);
  }
  else if (method === 'GET' && path.startsWith('/dj/')) {
    response = await handlePages(request, env);
  }
  else if (method === 'GET' && path.startsWith('/contributor/')) {
    response = await handlePages(request, env);
  }
  // Vanity profile URL (OW-122) — resolves a slug to the same profile page.
  // handlePages 404s a slug that matches no contributor.
  else if (method === 'GET' && path.startsWith('/c/')) {
    response = await handlePages(request, env);
  }
  else if (method === 'GET' && ['/', '/catalog', '/create', '/import', '/dashboard', '/stats', '/privacy'].includes(path)) {
    response = await handlePages(request, env);
  }
  // 404
  else {
    response = Response.json(
      { ok: false, status: 404, error: 'Not found' },
      { status: 404 },
    );
  }

  response = addSecurityHeaders(response);
  response = addCorsHeaders(response, request, env);
  return response;
}

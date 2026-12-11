/**
 * The request path as a route pattern, never the raw path (OW-266).
 *
 * A raw path can hold a person's chosen vanity slug or an id. The logs carry the
 * pattern from the route table instead: static words stay, a dynamic segment
 * becomes its `:name`. A path no route owns is logged as "/[unmatched]", never
 * echoed, because an attacker chooses it.
 *
 * The table is the header of router.ts; tests/unit/log-default-deny.test.ts reads
 * that header and fails when a route there is missing here.
 */
const ROUTES: readonly string[] = [
  '/health',
  '/ui.css',
  '/',
  '/catalog',
  '/create',
  '/import',
  '/dashboard',
  '/stats',
  '/privacy',
  '/auth/register',
  '/auth/start',
  '/auth/callback',
  '/auth/logout',
  '/auth/session/me',
  '/admin/roles/grant',
  '/admin/skins/grant',
  '/spotify/sync/:userId',
  '/import/:contributorId',
  '/api/tracks',
  '/api/contributors',
  '/api/contributors/:id',
  '/api/contributors/:id/brands',
  '/contributor/:id',
  '/c/:slug',
  '/api/profile/slug',
  '/api/profile/type',
  '/api/profile/votable',
  '/api/profile/layout',
  '/look',
  '/api/playlists/:id',
  '/api/stats',
  '/api/brands',
  '/api/layers',
  '/api/export/tracks',
  '/api/contributors/:id/identity',
  '/api/me/export',
  '/api/playlists',
  '/api/playlists/:id/tracks',
  '/api/playlists/:id/export',
  '/api/portfolio',
  '/api/contributors/:id/portfolio',
  '/api/portfolio/:id',
  '/api/facets',
  '/api/facets/:id',
  '/api/sets',
  '/api/sets/:id/tracks',
  '/api/sets/:id/end',
  '/api/attributions',
  '/dj/:id/live',
  '/dj/:id/stats',
  '/dj/:id/poster',
  '/dj/:id',
  '/api/events/:eventId/music',
  '/api/sponsors/:eventId/report',
  '/auth/lastfm/start',
  '/auth/lastfm/callback',
  '/lastfm/sync/:userId',
  '/lastfm/status/:userId',
];

const COMPILED = ROUTES.map((p) => ({ pattern: p, parts: p.split('/') }));

/** Static segments beat dynamic ones, so the table is walked static-first. */
function specificity(parts: string[]): number {
  return parts.filter((s) => !s.startsWith(':')).length;
}
const ORDERED = [...COMPILED].sort((a, b) => specificity(b.parts) - specificity(a.parts));

export function routePattern(path: string): string {
  const parts = path.split('/');
  for (const r of ORDERED) {
    if (r.parts.length !== parts.length) continue;
    const fits = r.parts.every((seg, i) => seg.startsWith(':') ? parts[i].length > 0 : seg === parts[i]);
    if (fits) return r.pattern;
  }
  return '/[unmatched]';
}

const PATTERNS = new Set<string>([...ROUTES, '/[unmatched]']);

/** True only for a pattern this module can return: a raw path is refused. */
export function isRoutePattern(v: unknown): boolean {
  return typeof v === 'string' && PATTERNS.has(v);
}

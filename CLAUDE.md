# CLAUDE.md — Persistent Brain for ourWKRP

> **Session protocol**: Read this file -> Understand the architecture -> Branch from `main` per Linear story (the old `claude/spotify-auth-mobile-q8O6D` branch is gone). The canonical route table is the header comment in `src/router.ts`; the canonical schema is `migrations/`.

---

## 1. What is ourWKRP?

> **Music is switched off on staging and production** (`MUSIC_ENABLED = "off"`, OW-224, owner 2026-11-24). ourWKRP launches as the named, plant-your-flag side: sign-up by name, profiles, slugs, facets and erasure. Every music route answers 404 and the code stays in place. See [docs/music-switch.md](docs/music-switch.md).

Mobile-first community music catalog platform. Contributors register with just a name (`POST /auth/register` — no third-party account required; "the act of registering is the consent") and may optionally link Spotify (OAuth PKCE), Last.fm, or CSV-import their library. Linked libraries sync progressively (playlists -> tracks -> audio features where available), and anyone can browse, filter, and create playlists from analyzed data. Public surfaces need no session at all: the catalog, contributor profiles (`/contributor/:id`), portfolios, and DJ live/poster pages are open.

Designed to scale from a local community (50-100 people) to white-labeled instances per neighborhood/venue:
- **Bronzeville's ourWKRP**
- **Reckless Records' ourWKRP**
- Each dovetails with **OurRecordStories**

### User Flow (3 Screens)
1. **Screen 1 — Add Contributor**: Name entry with three CTAs — "Bring Your Music" / "Browse the Catalog" (both hit `POST /auth/register`, no Spotify) and a smaller "Or connect with Spotify" link
2. **Screen 2 — Spotify Login (optional)**: Browser opens Spotify OAuth, user approves, Worker handles callback
3. **Screen 3 — Loading -> Catalog**: "Matt connected — syncing library..." -> catalog with filters

After Screen 2, **all Spotify work is backend**. User never sees tokens or URLs. Spotify is a *linked account*, not an identity prerequisite. OW-120 (the deprecated `/audio-features` endpoint) is handled rather than silent: `getAudioFeatures` isolates each batch, stops on a `not_entitled` 403 because every remaining batch would fail identically, and returns an `AudioFeaturesStatus` of `ok` / `partial` / `unavailable` to the caller instead of throwing. The sync result carries that stage status alongside the counts, so a Spotify app with no audio-features access reports `unavailable` rather than success-with-zero-features. Locked by `tests/contract/api-contract.test.ts`.

---

## 2. Architecture

One self-contained Cloudflare Worker serves frontend HTML + Spotify backend API.

**Spotify Client ID**: `b0af039c67b14c2fbeb1f5ab0b5ff662`
**Auth**: Authorization Code Flow + PKCE (no client_secret needed)
**Storage**: D1 (relational catalog) + KV (auth/session state)
**Domain**: `ourwkrp.com` (stg + prod in Cloudflare)

### Worker Structure
```
src/
├── index.ts                 # Worker entry point
├── router.ts                # Route dispatcher (60 route lines in its header comment, which is the canonical route table)
├── types.ts                 # Env, Contributor, Track, Playlist types
├── html.d.ts                # TypeScript HTML import declarations
├── auth/
│   ├── spotify-oauth.ts     # PKCE generation, token exchange
│   └── token-refresh.ts     # Auto-refresh before API calls
├── handlers/
│   ├── health.ts            # GET /health
│   ├── auth-start.ts        # GET /auth/start
│   ├── auth-callback.ts     # GET /auth/callback
│   ├── auth-session.ts      # GET /auth/session/:token
│   ├── sync.ts              # POST /spotify/sync/:userId
│   └── pages.ts             # HTML page serving
├── spotify/
│   ├── client.ts            # Spotify API wrapper (native fetch, rate limit retry)
│   └── sync-engine.ts       # playlists -> tracks -> audio features
├── lib/
│   ├── kv-storage.ts        # KV helpers (wkrp:* keys)
│   ├── cors.ts              # CORS headers
│   └── logger.ts            # Verbose structured logging
└── templates/               # 12 entries (one is the archived connect-legacy), mobile-first, per-request CSP nonces
    ├── connect.html          # Screen 1+2 (name entry + optional Spotify)
    ├── catalog.html          # Screen 3 (loading -> browse/filter)
    ├── create.html           # Playlist builder
    ├── profile.html          # Public contributor profile
    ├── import.html           # CSV (Exportify) import
    ├── live.html             # Public DJ live set (/dj/:id)
    ├── qr-poster.html        # Printable QR poster (/dj/:id/poster)
    ├── dashboard.html        # DJ dashboard
    └── stats.html            # Catalog stats
```

### Styling — the shared @ocr/ui design system (ADR-008)
Every template links `/ui.css` (served by `router.ts` via `serveCss` from `@ocr/ui`) and sets `<html data-brand="ow">` — amber on black in dark, burnt amber on warm paper in light, registered as `brandThemes.ow` in the hub. Templates keep only a tiny page `<style>` (≤400 chars, no tokens, no hex); anything bigger belongs in the hub's `styles.ts` "named surfaces (ourWKRP)" section. `--live` is the fleet teal and destructive actions use `.btn-danger` — both locked, the brand cannot recolour them. The hub commit is pinned in `.ocr-hub-ref` (CI stages exactly that SHA), and the blocking **Design check** step runs the hub's `check-spoke-styles.mjs` against `.ocr-design-check.json` — its baseline may only shrink.

**Pin and token hygiene (CCR OSE-1393, 2026-09-29).** Pinned at hub `4516b41` (bumped from `fe6b22c` on 11 Dec 2026 to take `@ocr/floor`, the one count floor; the pin itself is `.ocr-hub-ref`). The staging script copies `packages/ui` and `packages/floor`. `scripts/ci-stage-ocr-workspace.sh` refuses a pin that is not on hub `main` and prints `::error::` on failure. `OCR_HUB_READ` is a read-only token (Contents: read on the hub and OCR-docs; it replaced the all-repository write token, OSE-1695), and it still lives only as step-scoped `env:` on the staging steps, passed as a transient `http.extraheader` — never workflow-level, never in a clone URL. On PRs the design check runs with `--base-config` (main's `.ocr-design-check.json`), so a PR cannot raise its own baseline. `mobile-workability.yml` stages the pin before `npm ci`. `tests/security/adr008-wiring.invariant.spec.ts` locks all of this. `/ui.css` revalidates by ETag (`tests/unit/ui-css-cache.test.ts`), so a pin bump reaches browsers immediately.

### The music switch (OW-224)
One `[vars]` setting, `MUSIC_ENABLED`, in `src/lib/music-switch.ts`. With `"off"` (staging and production), every music route answers the router's own 404 before dispatch, and pages swap their `music:` marked blocks for their `music-off:` blocks. It replaced the 2026-11-23 `SPOTIFY_AND_DJ` switch. The router's header comment is the route table the switch is tested against (`tests/unit/music-switch.test.ts`): a new route there is closed unless that test names it as kept. CI runs the Tier-1 page smoke with music on and with music off. Full list of what closes and what stays: [docs/music-switch.md](docs/music-switch.md).

### Endpoints (core subset — see `src/router.ts` header for the full 60-line route table)
| Method | Path | Purpose |
|--------|------|---------|
| GET | /health | Health check |
| GET | / | Connect page (client-side redirect to catalog if session) |
| GET | /catalog, /create, /import, /dashboard, /stats | App pages |
| GET | /contributor/:id | Public profile page |
| GET | /dj/:id, /dj/:id/poster | Public live-set page + printable QR poster |
| POST | /auth/register | **Spotify-free signup** (name only) -> contributor + session |
| GET | /auth/start | PKCE -> KV -> redirect to Spotify (optional link) |
| GET | /auth/callback | Exchange code -> store tokens -> redirect |
| GET | /auth/session/me | Session JSON (cookie-based; no token in URL) |
| POST | /auth/logout | Clear session |
| POST | /spotify/sync/:userId | Sync playlists/tracks/audio-features -> D1 (session + ownership + cooldown) |
| GET | /api/tracks, /api/contributors, /api/stats, /api/playlists/:id, … | Public catalog API |
| POST | /api/playlists, /api/portfolio, /api/sets, … | Session-gated mutations |
| GET/POST | /auth/lastfm/*, /lastfm/sync/:userId | Last.fm link + sync |
| GET | /api/events/:eventId/music | Cross-product seam for OSE (aggregate-only) |
| DELETE | /api/contributors/:id/identity | Right to erasure |

### Data Model
**D1**: contributors, playlists, tracks, playlist_tracks (with audio feature indexes)
**KV**: auth state (10min TTL), sessions (30-day **absolute** + 7-day **idle** timeout, hourly-throttled touch — `lib/session.ts`), tokens, lastfm session, last_sync

### Multi-tenant
`brand_id` column on contributors. Default: 'wkrp'. Future: 'bronzeville', 'reckless', etc.

---

## 3. Testing

Counts below are a static count of `it()`/`test()` blocks (incl. `.each`/`.skip`/`.only`) per `tests/<layer>/`, re-measured 2026-12-12 at 9406fbb (OW-242). Method per layer: `grep -rhE "^\s*(it|test)(\.each|\.skip|\.only)?[(`\[]" tests/<layer> | wc -l` for blocks, and the same with `-l` for files. Run the suites for the authoritative collected count; these are the order-of-magnitude ground truth, not a hand-maintained guess.

| Layer | Tool | Count (blocks / files) |
|-------|------|-------|
| Unit | Vitest | 878 / 75 |
| Security | Vitest | 515 / 47 |
| Integration | Vitest | 188 / 22 |
| E2E | Playwright | 62 / 11 (the Tier-1 page smoke runs twice in CI: music on and music off) |
| Contract | Vitest (Pact-style) | 34 / 4 |
| Fuzz / Property | Vitest (fast-check) | 17 / 4 |
| Performance | Vitest + k6 | 13 / 2 (+ k6 scenarios) |
| Mobile workability | Playwright | 1 / 1 |

**1,708 `it`/`test` blocks across 166 files** (sum of the rows above; the 2026-11-13 figure was ≈1,131 / 116) — plus k6 load scripts, Bruno API contract collections (`bruno/wkrp-api`, ex-Newman), and the Python `level0_security.py` gate. (Re-measured 2026-11-13 during the OW security/testing audit; the 2026-09-10 figures of ~873 / ~84 were stale, chiefly in unit and security.)

### Invariant enforcement (how the shared constitution binds WKRP)

WKRP enforces the OCR governance brain (`OCR-docs/ocr-docs-brain`) through two mechanisms, both blocking on PR:

1. **Security-tier invariant specs** — `tests/security/*.invariant.spec.ts` (e.g. `deprecation-lock`, `explicit-identity`, `no-biometrics`, and `cross-repo-import-isolation`) run in the **Security Tests** job (`npm run test:security`). `vitest.config.ts` includes `**/*.invariant.spec.ts`. Each is a structural tripwire plus an anti-theater lock that its own CI wiring cannot silently vanish.
2. **Brain conformance gate** — `.github/workflows/brain-contract-check.yml` checks out the brain at the OCR-docs commit pinned in `.ocr-brain-ref` (CCR F3, owner decision 2026-11-26; `scripts/ci/brain-pin.sh` refuses a pin that is not on OCR-docs `main` or that is older than the base branch's, and warns when it is behind `main`; bump it in a PR to adopt brain changes) and runs `check_brain_contract.py --repo wkrp --product-id wkrp` (blocking), so WKRP code cannot drift from what the brain declares.

**Invariant #22 (Cross-Repo Import Isolation) is now enforced on the WKRP side** (F13 / OSE-1288, ourWKRP#59, 2026-09-10): `brain-contract-check.yml` runs the canonical live-read brain guard `check_cross_repo_imports.py --product-id wkrp`, and `tests/security/cross-repo-import-isolation.invariant.spec.ts` locks the wiring. #22 declares `enforcement_kind: brain_script`; WKRP is `block` in the brain's `enforcement_mode` plane.

**No `0-architecture` tier.** Unlike OSE (which has `tests/e2e/0-architecture/` invariant gates), WKRP carries its architectural invariants inside the **security tier** (`tests/security/*.invariant.spec.ts`), not a dedicated `0-architecture` directory.

Run: `npm test` (unit + integration + contract + security + performance)
Run: `npm run test:e2e` (Playwright, requires wrangler dev)
Run: `npm run test:security` (security tier — includes the invariant specs)

---

## 4. ourCommunityRituals Ecosystem

| Product | Repo | Purpose |
|---|---|---|
| **ourSharedEvents** | `ourCommunityRituals/ourSharedEvents` | Core platform — event infrastructure |
| **ourWKRP** | `ourCommunityRituals/ourWKRP` | Music catalog — Spotify integration |
| **ourRecNights** | `ourCommunityRituals/ourRecNights` | Recreational night leagues |
| **OurRecordStories** | — | Record stories (joins via wkrp:contributors) |

---

## 5. Spotify Redirect URIs

Registered at developer.spotify.com for app `b0af039c67b14c2fbeb1f5ab0b5ff662`:
- `http://localhost:8787/auth/callback` (local dev)
- `https://stg.ourwkrp.com/auth/callback` (staging)
- `https://ourwkrp.com/auth/callback` (production)

---

## 6. Secrets / Config — Doppler

**Secrets manager: [Doppler](https://doppler.com)**

Doppler project: `ourwkrp`
Runtime configs: `dev`, `stg`, `prd`. Deploy keys live in a separate Doppler project, `ourwkrp-deploy` (configs `stg`, `prd`; ADR-012 §3). A separate project, not more environments here, because Doppler's free plan allows 4 environments per project.

| Value | Where it lives | Purpose |
|--------|---------------|---------|
| SPOTIFY_CLIENT_ID | `wrangler.toml` `[vars]` (public) | Spotify app ID (`b0af039c67b14c2fbeb1f5ab0b5ff662`) |
| SPOTIFY_REDIRECT_URI | `wrangler.toml` `[vars]`, per env (public) | OAuth callback URL |
| APP_URL | `wrangler.toml` `[vars]`, per env (public) | Frontend base URL; must pass that env's redirect allowlist |
| MUSIC_ENABLED | `wrangler.toml` `[vars]`, per env (public) | `"off"` closes the music slice (OW-224, `docs/music-switch.md`); staging and production are locked to `"off"` |
| CLOUDFLARE_API_TOKEN_OW | Doppler `ourwkrp-deploy/stg` + `ourwkrp-deploy/prd` only (secret) | Deploys and migrates. The Cloudflare token is named `ourwkrp-ci-deploy` and rotated every 90 days with `npm run deploy-keys` (PLAYBOOK 4.5). `scripts/ci/wrangler-ci.sh` checks the config and hands it to wrangler as `CLOUDFLARE_API_TOKEN`. GitHub holds only the read-only service tokens `DOPPLER_TOKEN_STG` / `DOPPLER_TOKEN_PRD`, as environment secrets, one per deploy config |
| KV namespace ID | wrangler.toml | Auth/session state (CF infra, not a secret) |
| D1 database ID | wrangler.toml | Catalog data (CF infra, not a secret) |

**Public config is not in Doppler** (OW-153). `wrangler deploy` uploads the `[vars]` tables as-is; the process environment that `doppler run` sets does not change them. So `APP_URL` / `SPOTIFY_REDIRECT_URI` / `SPOTIFY_CLIENT_ID` are set in `wrangler.toml` (top-level `[vars]` = staging, `[env.production.vars]` = production), and `tests/security/redirect-allowlist-env.test.ts` checks each against its environment's redirect allowlist. For local `wrangler dev`, put the localhost values in `.dev.vars` (gitignored). Doppler holds secrets only.

No client_secret needed — PKCE flow.

### Doppler Setup
```bash
# First time
doppler login
doppler setup            # select ourwkrp project + dev config

# Local dev
doppler run -- wrangler dev

# Deploy staging (Doppler ourwkrp-deploy/stg)
npm run deploy:staging

# Deploy production (Doppler ourwkrp-deploy/prd)
npm run deploy:prod
```

### Public config values per environment

`dev` → `.dev.vars`; `stg` → top-level `[vars]`; `prd` → `[env.production.vars]`.

**dev:**
```
SPOTIFY_CLIENT_ID=b0af039c67b14c2fbeb1f5ab0b5ff662
SPOTIFY_REDIRECT_URI=http://localhost:8787/auth/callback
APP_URL=http://localhost:8787
MUSIC_ENABLED=on
```

**stg:**
```
SPOTIFY_CLIENT_ID=b0af039c67b14c2fbeb1f5ab0b5ff662
SPOTIFY_REDIRECT_URI=https://stg.ourwkrp.com/auth/callback
APP_URL=https://stg.ourwkrp.com
MUSIC_ENABLED=off
```

**prd:**
```
SPOTIFY_CLIENT_ID=b0af039c67b14c2fbeb1f5ab0b5ff662
SPOTIFY_REDIRECT_URI=https://ourwkrp.com/auth/callback
APP_URL=https://ourwkrp.com
MUSIC_ENABLED=off
```

---

## 7. Environment: staging, not the owner's computer

A standing order from the owner (2026-11-14) for every session.

- **Staging is the environment of record.** Work is run and checked against staging (`stg.oursharedevents.com`, `stg.ourwkrp.com`). A result counts when it is seen on staging, or in the CI that deploys to it.
- **Never the owner's own computer.** Do not ask the owner to run, build, seed or check anything on their machine, and do not plan work that depends on it. A throwaway worker inside a CI job or a session's own container is a test rig: it can support a result, and it does not stand in for staging.
- **One exception: a private showcase instance.** Its data file and built pages stay private. They are never committed, loaded into staging or published until the owner says the people named in them have agreed.
- **This grants nothing else.** Staging changes only through CI after a merge to `main`. Who merges, who deploys and who holds credentials are unchanged, and production is not staging.

## 8. Thread limits: budget, three tries, one owner per PR

A standing order from the owner (2026-11-27) for every session.

- **Budget.** At the start, write a rough budget on the checklist (for example 1 hour, or 3 CI runs). At twice the budget, stop and report what is done and what is left. Go on only when the owner says so.
- **Three tries, then stop.** After 3 failed tries at the same thing (the same failing test, check, command or fix), stop and report what was tried, the exact error, and the next idea. No fourth try without the owner's word.
- **One owner per PR.** Only the session that opened a PR pushes to it. Any other session sends its finding to that session or to the owner, and does not push. The owner can hand a PR to a new session in words.

---

*Doc status: corrected for drift 2026-08-28 (OCR-111 — register-first auth, route/template/test counts, session semantics, dead branch removed); test counts re-measured + invariant-enforcement / brain-conformance / #22-gate mechanisms documented 2026-09-10 (OSE-1292 / F14). Source of truth remains the code: `src/router.ts` header for routes, `migrations/` for schema, and the suites themselves for the authoritative test count.*

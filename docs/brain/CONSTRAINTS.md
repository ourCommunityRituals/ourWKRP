# ourWKRP known constraints

> **Needs human review: governance draft** (OW-242, 2026-12-12). Each line carries its source. Counts are the value on the date given; re-derive with the method named.

- **Music is off** on staging and production (`MUSIC_ENABLED = "off"`, `wrangler.toml` lines 131 and 197). Every music route answers 404. Source: `docs/music-switch.md`.
- **Cloudflare challenges CI reads of staging.** OW staging CI was confirmed challenged (run 48781084137). An interim OW copy of the OSE skip script is the stop-gap; the hub script replaces it (consolidation item 6). Until then the Deploy Staging smoke step can fail on the challenge, not on code. The last main run (9406fbb, 2026-12-11) failed only there.
- **ourwkrp.com registrar status "Suspended"** until the registrant email is verified (Matt's step). Staging smoke counts as proof only once the domain returns.
- **CodeQL is default setup only.** Advanced CodeQL steps in `ci.yml` clash with it (S0 error). Locked by `no-advanced-codeql.invariant.spec.ts`.
- **Hub pin is merged-only.** `.ocr-hub-ref` must be a commit on hub `main`; the design-check baseline may only shrink (`--base-config`).
- **Sessions:** 30 days absolute, 7 days idle (`src/lib/session.ts`).
- **Named side, floored counts.** Floor 5; a withheld count reads in words, never 0. Brain invariant #7 lists only OSE in `applies_to`, though OW enforces the floor (see `INVARIANT-MAP.md`).
- **Spotify audio features** can be unavailable (deprecated endpoint). Result carries `ok`, `partial` or `unavailable`.
- **Secrets** live in Doppler only; public config in `wrangler.toml` `[vars]`.
- **Standing orders** (staging is the environment of record; three tries then stop; one owner per PR) are in `CLAUDE.md` sections 7 and 8.
- **`CLAUDE.md` section 3 counts are stale.** See `ROLE-STATE.md` for the 2026-12-12 re-measure. Not edited here: `CLAUDE.md` is a governance file and gets its own reviewed PR.

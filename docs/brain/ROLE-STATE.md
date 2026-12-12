# ourWKRP role state

> **Needs human review: governance draft** (OW-242, 2026-12-12). Measured at origin/main 9406fbb. "Counts are the value on the date beside them."

## Measured facts (2026-12-12)

| Fact | Value | Method |
| --- | --- | --- |
| Route lines in router header | 60 | count of route lines in the `src/router.ts` header comment |
| Handler files | 22 | `ls src/handlers` |
| Migrations | 17 | `ls migrations` |
| Template entries | 12 (incl. `connect-legacy.html.archive`) | `ls src/templates` |
| Workflows | 9 | `ls .github/workflows` |
| Test files / `it`+`test` blocks | 166 / 1,708 | per-layer grep, method in `CLAUDE.md` section 3 |
| Security-tier invariant files | 26 match "invariant"; 24 have `.invariant.` in the name | `ls tests/security` |

By layer (files / blocks): unit 75/878, security 47/515, integration 22/188, e2e 11/62, contract 4/34, fuzz 4/17, performance 2/13, playwright 1/1.

## Stale text elsewhere

`CLAUDE.md` section 3 says about 1,131 blocks in 116 files (13 Nov), about 54 routes, 9 templates. Current: 1,708 / 166, 60, 12 (fixed in the CLAUDE.md counts PR).

## State by role (what is true now)

- **Back end:** register-first auth; sessions 30d/7d; floors via `dropSubFloorRows`/`flooredFields`; `@ocr/floor` swap in review (PR 189).
- **Front end:** every template on `@ocr/ui` with `data-brand="ow"`; mobile workability spec and workflow present.
- **CI/CD:** main run on 9406fbb failed only at the Deploy Staging smoke step (Cloudflare challenge). Creator Showcase, Mutation testing and Mobile Workability passed.
- **Security:** 26 invariant files in the security tier; no red-team harness and no threat ledger yet.
- **Docs and brain:** no ADRs of its own until this PR; brain loop through `brain-contract-check.yml` and `.ocr-brain-ref`.

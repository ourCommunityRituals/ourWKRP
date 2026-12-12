# ourWKRP ADR index

> **Needs human review: governance draft.** Written 2026-12-12 under OW-242 (F5). Nothing here changes code or a rule; it points at decisions and records where each one is enforced.

## Rule (same as OSE)

- Code and tests are the system of record. An ADR is the rationale.
- Cite by owner: `OCR-docs ADR-NNN`, `OSE ADR-NNN`, `OW ADR-NNN`. The numbers overlap by design.
- If an ADR and the code differ, update or supersede the ADR in the same change.
- OW has no ADR of its own yet. The next section lists candidates; none is written without the owner's yes.

## OCR-docs ADRs that ourWKRP depends on

Status is read from each ADR's own Status line on 2026-12-12. Evidence is the OW file that cites it. Counting method for "cited": `grep -rn "ADR-0NN"` over the OW tree at origin/main 9406fbb.

| ADR | Status | What OW takes from it | OW evidence | Enforced by |
| --- | --- | --- | --- | --- |
| OCR-docs ADR-002 (two identity profiles) | Accepted, implementation pending | Fist of Five carries both identity profiles | `docs/features/fist-of-five-competition.md` lines 88, 94, 194 | `tests/security/security-control-wiring.invariant.test.ts` (line 7 names it) |
| OCR-docs ADR-008 (hub monorepo, shared design system) | Accepted (ratified 2026-09-29) | `@ocr/ui`, hub pin in `.ocr-hub-ref`, blocking design check | `CLAUDE.md` line 72, `ci.yml` line 143 | `tests/security/adr008-wiring.invariant.spec.ts`, `tests/unit/shared-design-system.test.ts`, Design check step |
| OCR-docs ADR-009 | Proposed | Web UI verification skill | `.claude/skills/verify-web-ui/SKILL.md` line 20 | none |
| OCR-docs ADR-012 §3 (deploy keys in a separate Doppler project) | **Proposed** | Deploy token lives in `ourwkrp-deploy`, rotated every 90 days | `CLAUDE.md` line 168, `ci.yml` line 499, `scripts/ops/rotate-deploy-keys.mjs` | `tests/security/deploy-token-wiring.invariant.test.ts` |

**Owner ruling (2026-12-12, decision card):** keep ADR-012 Proposed. OW runs §3 provisionally, enforced by `deploy-token-wiring.invariant.test.ts`, until the whole ADR is accepted in OCR-docs.

## OCR-docs ADRs that matter to OW but no OW file cites

ADR-010, ADR-014, ADR-016, ADR-017 and ADR-018 (all Proposed). Count method: the same grep returns no match for each. ADR-018 (two sign-ins) is the one that will change OW most: it decides how a named OW profile and an OA account relate. OW must not build against it until it is Accepted. Related brain rows: data edges E16 to E19 in `ocr-docs-brain/data-edges.yaml`, and `OCR_STANDARD_tokenContract.md`.

## OSE ADRs that OW depends on

| ADR | Status | OW evidence |
| --- | --- | --- |
| OSE ADR-040 (vote link) | Accepted 2026-11-18 | `src/lib/ose-vote-link.ts`, `src/lib/music-switch.ts` line 5, `tests/integration/playback-vote-link.test.ts` |
| OSE ADR-029 | Accepted 2026-11-12 | `showcase/lib/ose.mjs` line 128, `showcase/seed-local.mjs` line 158 |
| OSE ADR-033 | Proposed (built as written) | `showcase/lib/map.mjs`, `README` line 86 |

## Candidate OW ADRs (decisions that exist only in code, docs or chat)

Not written. Each needs the owner's yes before it becomes an ADR.

1. Music off on staging and production (OW-224, 2026-11-24). Today: `docs/music-switch.md`.
2. Count floor on the named side: floor 5, rounded down to 5 (rulings 2026-11-18). Today: `tests/security/count-floor.invariant.spec.ts`.
3. Register-first consent: name only, no third-party account. Today: `CLAUDE.md` section 1.
4. Session lifetimes: 30 days absolute, 7 days idle (`src/lib/session.ts`).
5. Audio-features handling (OW-120): status `ok`, `partial` or `unavailable`, never silent zero.
6. CodeQL by default setup only (Jon, option A). Today: `tests/security/no-advanced-codeql.invariant.spec.ts`.

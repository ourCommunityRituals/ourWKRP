# ourWKRP invariant diff

> **Needs human review: governance draft** (OW-242, 2026-12-12). Compares OW's enforcement with `OCR-docs ocr-docs-brain/architectural-invariants.yaml` (schema 1.2.0). Brain counts: parse the yaml and count `invariants[]` by `status`: 30 total, 17 live, 11 partial, 2 retired. OW counts: `ls tests/security` at origin/main 9406fbb. Brain status is quoted, not re-judged.

## Brain invariants that name wkrp in `applies_to`

| # | Name | Brain status | OW enforcement | Gap |
| --- | --- | --- | --- | --- |
| 10 | deprecation_lock | live | `tests/security/deprecation-lock.invariant.spec.ts` | none found |
| 14 | mobile_workability | partial | `tests/playwright/mobile-workability.spec.ts` (1 block), `mobile-workability.yml` | confirm the brain's `test_file` path matches this one |
| 22 | cross_repo_import_isolation | live (brain_script) | `brain-contract-check.yml` runs `check_cross_repo_imports.py`; `cross-repo-import-isolation.invariant.spec.ts` locks the wiring | none found |
| 23 | red_team_coverage | partial | none | OW has no `tests/red-team` and no threat ledger |
| 26 | explicit_identity | partial | `explicit-identity.invariant.test.ts` | partial in the brain; no OW-side blocker identified |
| 27 | no_biometric_identifiers | partial | `no-biometrics.invariant.test.ts` | as above |
| 29 | declined_regulatory_regimes | live | `declined-regimes.invariant.test.ts` | none found |
| 30 | honesty_lexicon | partial | lexicon facet inside `count-floor.invariant.spec.ts` | the facet cites "#27 wording"; the brain's lexicon is #30. Number drift in OW's spec |
| 11, 12 | (retired) | retired | none needed | none |

## Brain notes (for the owner)

- **#7 aggregate_only_reporting** lists only `ose`, and that is correct: it guards SharedReport projections of anonymous ids, which OW does not have. OW's floor of 5 is a separate, named-side rule enforced by `count-floor.invariant.spec.ts`. No brain change proposed (an earlier draft of this file called it drift; that was wrong).
- **#9 tenant_isolation** lists `oaw`, not `wkrp`. OW has `brand_id` on contributors; whether #9 should apply is the owner's decision, not a finding.
- **#1 anonymous_id** is not applicable: OW is the named side.

## OW specs the brain does not name (24 + 2 = 26 files, minus those above)

action-pinning, adr008-wiring, agent-permissions, brain-pin, ccr-invariants, claude-workflow-hardening, contract-staging, count-floor, cross-product-boundary, deploy-gating, deploy-supply-chain, deploy-token-wiring, determinism, env-isolation, invariant-spec-wiring, music-switch, no-advanced-codeql, observability-invocation-logs, release-version, security-control-wiring, spotify-api-feb-2026.

Proposed, for the owner to decide: promote to the brain only the ones that other repos also need (action-pinning, brain-pin, deploy-supply-chain). The rest stay OW-local and get a line in `docs/adr/README.md` when an OW ADR covers them.

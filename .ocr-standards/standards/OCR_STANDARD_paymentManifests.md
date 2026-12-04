# Payment Manifests Standard — OCR Org-Level

> **Status:** PROPOSED (follows ADR-017, 2026-12-04). It becomes binding when this PR is merged by a human.
> **Applies to:** every OCR product or app that takes money through Stripe, today ourSharedEvents (sponsors), and next ourAirwaves, ourSharedMagnets, ourSharedPulse and the consulting app.
> **Decision behind it:** ADR-017 (Stripe is the one payments processor; hosted pages only; OCR LLC is the seller).

**One idea:** each app proves what it sells with a small committed manifest and a guard test, and takes the money on Stripe-hosted pages. The reusable part is this rule and the data shapes below. It is not shared code, because brain invariant #22 blocks imports across products and ADR-017 decision 4 keeps subscription code in ourAirwaves.

## 1. What an app commits

One manifest per app, in the app's own repo. It is data only (a TypeScript or YAML file), and it never holds a secret, an amount, a person, or a full link.

| Field | Meaning |
|---|---|
| `offer_id` | Stable id, lowercase with dashes, for example `first-look-review` |
| `name` | Plain name of what is sold. No slot, size or placement wording for sponsor offers (invariant #25) |
| `cadence` | `one_time`, `monthly` or `annual` |
| `link_ref_last6` | Last 6 characters of the Stripe Payment Link id, or `null` until it is created. Never the full link |
| `binding_key` | The metadata key that binds a payment to a customer: `brand_id` for OSE and OA, `client_id` for consulting |
| `owner` | Role that creates and checks the link, such as `account owner`. A role, never a person's name |
| `note` | Optional, no personal data |

Prices live in Stripe and in the offer document, never in the manifest. The owner of the price is Matt.

## 2. Link rules

- **Naming in Stripe:** `OCR <product> <offer_id> <cadence>`, for example `OCR consulting first-look-review one_time`.
- **Metadata:** exactly one binding key (`brand_id` or `client_id`), holding an opaque id. Never a name, email, event id, map cell, count or any attendee detail. Matches the privacy review of 4 Dec 2026.
- **Hosted pages only** (ADR-017 decision 5): Payment Links, Checkout, hosted invoices and the customer portal. No Stripe script, embed or pixel on any OCR page. A link on a page says it leaves our site.
- **Payers are named parties:** sponsors, hosts, anchors, enterprise or franchise operators, consulting clients. Never an anonymous attendee.
- **Flat pricing:** cadences are the three above. No metered or per-scan billing, so no counts ever go to Stripe.
- **While payments are manual** (today), an app holds no API keys, webhooks or processor code, and payments are matched by hand to invoices and the books. Hosted subscription billing in ourAirwaves, once it is hosted, follows ADR-017 decisions 4 and 6 and needs no new ADR for that; any other processor code, key or webhook in an app needs its own ADR.

## 3. The guard test every app carries

Each app adds a spec next to its manifest. OSE's `workers/oursharedevents/tests/ops/payment-links-guard.spec.ts` is the model. It must be born red: watched failing on an injected fault before it is trusted (ourSharedEvents AGENTS.md, Quality gates).

| Gate | Fails when |
|---|---|
| G1 coverage | An offer is missing from, or duplicated in, the manifest |
| G2 forbidden keys | A manifest key names a price, amount, slot, size, placement or tier (sponsor offers), or any key outside section 1 |
| G3 binding | A record lacks the `binding_key`, or uses another key |
| G4 no secrets | A value looks like a key, token, email, phone, name or a full Stripe URL |
| G5 no payment script | Any page the app serves loads a Stripe host or script |
| G6 inert code (apps that must stay inert, such as OSE) | Any processor SDK or Stripe API URL appears under `src/` |

## 4. The runbook every app carries

A short `docs/ops/` page, modelled on ourSharedEvents `sponsor-payment-runbook.md`, saying: who creates links, the test-mode run before any live link, how a payout is matched to an invoice in the books, how a refund or a failed payment is handled, and who may open the Stripe dashboard (Matt only, unless he says otherwise; account ids, keys and screenshots never go in chat, repos or Linear).

## 5. Reuse by the consulting app

The consulting app copies the manifest shape with `binding_key: client_id`, the guard test without G6, and the runbook. It needs no sign-in of its own at first: clients pay and manage through Stripe's hosted invoice and portal pages. If it ever reads a brand's plan state from ourAirwaves, that link must be listed in `ocr-docs-brain/data-edges.yaml` first. A sign-in for it waits on ADR-018 being accepted.

## 6. What this standard does not do

It does not set prices, open any Stripe account, or allow live charging. Nothing is live until Matt turns it on, and any live charge also waits on the legal questions tracked in Linear OCR-305.

## 7. Current manifests

**Transition for ourSharedEvents.** Its manifest predates this standard: it uses `frequency` and `brand_binding_key` and has no `offer_id`, `name`, `cadence` or `owner`. Until a separate ourSharedEvents story migrates the manifest and its guard to section 1, its existing guard (OSE-743 G1 to G4) is the one that applies, and section 3 gates G1 to G4 are not enforced against it. New apps follow section 1 from the start.

| App | Manifest | Guard |
|---|---|---|
| ourSharedEvents | `workers/oursharedevents/tests/fixtures/payment-links-manifest.ts` | `workers/oursharedevents/tests/ops/payment-links-guard.spec.ts` |
| Consulting app | not yet created | not yet created |
| ourAirwaves | not yet created | not yet created |

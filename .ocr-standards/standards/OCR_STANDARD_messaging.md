# Messaging Standard — OCR Org-Level

> **Status:** DECIDED by the owner, 2026-12-04 ("Yes, as recommended" on the communication-tools decision in the project thread "Pick communication tools for our infrastructure"). Not built.
> **Applies to:** every OCR product that sends email or any other message to a person, and the shared messaging package in the hub.
> **Data link:** `ocr-docs-brain/data-edges.yaml` edge C3 (hub → ose, wkrp, oaw).

Today no OCR product sends email, text or push. ourSharedEvents stores addresses on its named side (`FORMS_DB`: registrations, email sign-ups, `subscribers`, migration `migrations-forms/0017_subscribers.sql`), and privacy@ and hello@ are inbound only through Cloudflare Email Routing. This standard sets the rules before the first message is sent.

---

## 1. Who may be messaged

- **Never through anonymous participation.** Taking part without being tracked (choice 1) or anonymously (choice 2) never produces a way to reach a person. No message is sent because of it, and no product may build a contact path from it.
- **Only named people who opted in, on the named side:** a person who planted their flag (choice 3), or a host, sponsor, anchor or ourAirwaves account member, 18 or over.
- **The two never link.** A named ourWKRP member can still attend ourSharedEvents events anonymously (`docs/OCR_VISION.md` §7). Their named-side opt-in stays valid for named-side messages, but nothing about their anonymous attendance is used to choose, time or word a message.
- **Opt-in is per kind.** Agreeing to a confirmation is not agreeing to a broadcast. The broadcast box is separate and unticked by default.

## 2. Three kinds of message

| Kind | Examples | Sent by | Tool |
|---|---|---|---|
| Transactional | Registration confirmed, confirm your sign-up, ourAirwaves sign-in link, receipt, SharedReport ready, referee alert | The system, from a template a human approved once | Cloudflare Email Sending |
| Community broadcast | A corridor note, a new league season | A human, every time (human editorial board) | Resend Broadcasts, added only when the first one is ready |
| Internal team | CI alerts, agent hand-offs | The team | Not covered here; never sent to the public |

Person-to-person mail from the owner (Gmail) is outside this standard.

## 3. Rules on every send

1. **Consent record or no send.** The shared package refuses a send when the product has no consent record for that address and that kind.
2. **No tracking.** No open-tracking pixel, no link rewriting, no device or advertising id.
3. **No visitor IP** or request geography is passed to the sender.
4. **One-click unsubscribe** on every broadcast (`List-Unsubscribe` and `List-Unsubscribe-Post`), honoured at once.
5. **Quiet hours:** nothing sent between 9 PM and 8 AM in the reader's time zone, except a sign-in link the person just asked for.
6. **Low key:** plain words, every option shown, no countdowns, guilt lines or pre-ticked boxes.
7. **No counts of people** in a message unless they pass the under-5 floor ("Fewer than 5").

## 4. Where things live

- **Rules:** this file, in OCR-docs.
- **Code:** one package in the hub (ourCommunityRituals), pinned by each product in `.ocr-hub-ref` like `@ocr/ui`. It checks consent, strips tracking, adds the unsubscribe header, applies quiet hours and calls the sender. Changing the sender is a change inside that package only.
- **Contact lists:** each product keeps its own, in its own named-side database. ourSharedEvents and ourWKRP never share a list. ourEventRings never receives an address; at most it receives counts of messages sent.

## 5. Outside senders

| Sender | Use | Status |
|---|---|---|
| Cloudflare Email Sending | Transactional email | Decided; public beta since 2026-04-16 ([changelog](https://developers.cloudflare.com/changelog/product/email-service/)) |
| Resend | Community broadcasts only | Decided, added when the first broadcast is ready; needs a signed data processing agreement (stored account data is in the US, [GDPR page](https://resend.com/security/gdpr)) |

Not used: Klaviyo, Mailchimp, beehiiv, Firebase Cloud Messaging, WhatsApp Business, Telegram, and SMS (Twilio, GatewayAPI, Brevo SMS). Any new sender goes to the owner first.

## 6. Tests

Each sending product carries a born-red test that tries to message an anonymous attendee and must fail, and one that sends without a consent record and must fail.

# Paystack test checkout

Phase 4 supports guest checkout through Paystack’s hosted payment page and private Orders and Ghana delivery zones in the Admin CMS. The production build ships with an empty Worker URL by default. The Worker implementation accepts test credentials and test-mode verification only. No administrator, customer or payment credentials belong in this repository.

## Isolated setup after review

1. Use a dedicated staging Firebase project on Spark. Enable Email/Password and configure the staging storefront’s Firebase variables per [Setup](SETUP.md). Create a separate Firebase Auth user for checkout. In the staging console create `checkout_operators/{uid}` with `enabled: true`. Keep this identity outside the administrator, newsletter and media writer roles. Assign separate staging administrators through the existing setup.
2. Use the Paystack merchant dashboard in **Test Mode**. Confirm the account’s Ghana cedi and eligible Ghana Mobile Money/card channels, and use provider test instruments only. Keep the test API secret in the Worker’s `PAYSTACK_TEST_SECRET`. If the dashboard provides a dedicated webhook secret, store it as `PAYSTACK_WEBHOOK_SECRET`; optional `PAYSTACK_PREVIOUS_WEBHOOK_SECRET` allows a bounded rotation window.
3. Review the split Worker configuration in `checkout-worker/wrangler.toml`. With separate staging authorization, bind the Worker to an isolated HTTPS staging route and configure the following. Leave `CHECKOUT_ACCEPT_NEW` unset until recovery and the approved webhook protocol are verified.

   | Name | Purpose |
   |---|---|
   | `CHECKOUT_MODE=test` | Test mode. Live mode is rejected. |
   | `CHECKOUT_STOREFRONT_ORIGIN` | Exact approved HTTPS staging storefront origin, no path. |
   | `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY` | Isolated staging project. |
   | `FIREBASE_CHECKOUT_WRITER_EMAIL`, `FIREBASE_CHECKOUT_WRITER_PASSWORD` | Staging Worker secrets. |
   | `CHECKOUT_RATE_SECRET` | Unique high-entropy Worker secret of at least 32 characters. |
   | `CHECKOUT_RECOVERY_ENABLED=true` | Accept verification and run the configured once-per-minute Cron Trigger. |
   | `CHECKOUT_ACCEPT_NEW=true` | Allow new reservations after recovery emits a fresh heartbeat. Unset to stop new orders while continuing recovery. |
   | `PAYSTACK_TIMESTAMPED_SIGNATURE_CONFIRMED=true` | Set only after confirming the exact timestamped signing format with the staging merchant. |
   | `PAYSTACK_ALLOW_LEGACY_SIGNATURE=true` | Explicit compatibility setting if the staging merchant emits the established legacy header. |

4. Register `https://<staging-worker>/webhook` as the Test Mode webhook. The Worker sends `https://<staging-storefront>/checkout/return` as the Paystack callback. The timestamped adapter currently expects `t=<Unix seconds>,v1=<hex HMAC-SHA512>`, signing ASCII timestamp, a period, then the exact request bytes. It permits five minutes of skew and supports current and previous keys. This format has been exercised with synthetic fixtures. The merchant’s current timestamped contract could not be independently confirmed in this environment. Keep that adapter off until a signed staging delivery confirms the format and rotation behavior. The explicitly enabled legacy adapter accepts `X-Paystack-Signature` using HMAC-SHA512 over the raw body with the test API secret. When a timestamped header is present, the Worker never falls back to legacy verification. Confirm which header the account actually sends using the current [Paystack webhook documentation](https://paystack.com/docs/payments/webhooks/) and an isolated test.
5. Load the reviewed Firestore rules into the isolated staging project after approval. In **Administration → Orders**, add active delivery zones with supported town or city names and fees in cedis, and optionally a free-delivery threshold per zone. Unsupported locations are directed to contact the store. Set `VITE_CHECKOUT_WORKER_URL` on the staging storefront only, after verifying that the recovery job runs and the correct handler is configured. Synthetic tests require no Paystack account.

## Payment, inventory and recovery

- The Worker calculates quotes from published products and delivery-zone records. It retains a frozen GHS snapshot in integer pesewas. A changed quote requires customer review. The atomic Firestore commit checks the current product snapshots and delivery-zone revision.
- The same commit creates a pending order and reference index, deducts sellable stock, increments each product’s reservation count and records an audit event. The Products CMS blocks changes to held stock variants. Held items are already deducted from sellable stock, so verification converts the reservation to sold without a second deduction. A release restores stock once. The test cap is three distinct products, ten lines and twenty units per order. Malformed or oversized legacy stock records are rejected for manual review.
- A private session token is stored in the checkout tab and hashed for Firestore lookup. Order numbers and callback parameters do not grant access or confirm payment. The only payment initialization uses a unique server-generated reference, and an ambiguous initialization is reconciled by reference instead of creating another attempt. Staff can request cancellation or flag a refund for review. Refunds are performed separately under an approved policy. The status page confirms successful orders after server verification. Automated receipts and cross-device guest order recovery are future operational integrations.
- Verified inbound success events are durably recorded before acknowledgement and never include raw provider payloads. A cron invocation processes a bounded event and order batch. It confirms transaction ID, reference, amount, GHS currency and the Test Mode domain with Paystack before authorizing fulfillment. Compare-and-set writes protect against concurrent callbacks, reconciliation and stock updates. The worker does not rely on continuing work after an HTTP acknowledgement.
- Reservations expire after 15 minutes when recovery runs, even if Paystack verification is temporarily unavailable. Pending attempts stay eligible for later reconciliation, and authenticated late webhooks still enqueue verification. Late or cancelled successes and verification mismatches enter manual review without fulfillment. Staff verify stock and resolve the payment or arrange an approved refund. An outage or large queue can delay holds beyond their target expiry, so the worker refuses new orders when the last recovery heartbeat is older than three minutes.
- Restricted rules and identities keep checkout orders, email, phone, address, stock records, provider claims and audit data private. Store only address and contact details required for the order, and the verification metadata required to reconcile it. Do not log customer records, raw Paystack payloads, session tokens or secrets. Agree on retention and deletion before production. No automated PII cleanup or email provider is configured.

## Free-tier readiness

Firestore transactions are bounded by the cart and stock limits. Application quotas currently allow at most 60 new test orders per UTC day and ten per source-hour. This is an isolated test limit. Before any live activation, benchmark Firestore rule document access at the maximum cart size, Worker CPU/subrequest quotas, queue latency, webhook replay recovery, and reservation backlog under a realistic burst. Set up operational alerting for stale recovery and exceptions. Confirm Ghana merchant fees, refund procedures and per-channel settlement in the Paystack dashboard. Higher Worker throughput, email receipt tooling and merchant transaction charges may cost money. Firebase Functions and Admin keys are unnecessary for the current test path. No paid service is required for these local tests.

## Local checks

Run `npm run typecheck`, `npm test`, `npm run build`, and `npm audit`. With the Auth and Firestore emulators on loopback ports 9199 and 8181, run `npm run test:firebase` and `npm run test:homepage:browser`. The browser suite intercepts hosted checkout and uses synthetic orders. It does not call Paystack.

# Klick Executive Collection — Setup

Start with the [Phase 5 environment boundaries and browser-only checklist](STAGING.md). This branch permits offline demo and loopback emulators. All hosted connections are locked. Historical service setup below is a reference for separately approved work only.

## Run locally
```bash
npm install
cp .env.example .env.local  # optional, only if .env.local does not exist
npm run dev              # http://localhost:5173
npm run build            # production build → dist/
```

## Firebase

Use the synthetic values in [.env.example](../.env.example) for local development. Do not reuse existing production settings or credentials. The future staging build requires a separate reviewed origin and project approval. Only the four Firebase Web fields documented in [STAGING.md](STAGING.md) are supported. Leave Storage, Analytics, sender ID and unrelated public values unset. Administrator sign-in is at `/admin/login` on the approved origin.

The following provider and data procedures require separate approval. Do not perform them as part of Milestone 1.

#### Public storefront rules reference

For private staging skip this section and the legacy cutover. Follow the [private staging checklist](FIRESTORE-REVIEW.md) only. Never publish the shared rules to private staging.

1. Review [firestore.rules](../firestore.rules) and save a copy of the currently published rules from **Firestore Database → Rules**. Review the proposed file against any other application using this Firebase project. The Phase 1 rules deny storefront client access to orders, customer records, canonical subscribers and unlisted paths.
2. On the local emulator, confirm that storefront data has an explicit `status` of `published` or `draft`. Public reads filter by status in all six storefront collections, including `categories`, `media` and `site_settings`. For an existing database, finish the legacy cutover checklist below before switching the customer-facing app.
3. For your approved target project, open **Firestore Database → Rules**, paste the complete file and review the project name and changes. Select **Publish** only when ready. This is a rules-only Console action. The local tests and application never publish rules.
4. Sign in once with the administrator and verify the role is accepted. Open the storefront in a separate signed-out browser. After loading, only published records should appear. Check that empty lists, read failures and retries behave as described below.

#### Migrate existing content before cutover

1. Stage a representative copy of the six storefront collections. Include the existing `site_settings/main`, navigation, categories, products, their image references, homepage sections and information pages. Preserve document IDs. Verify the current administrator can read and update storefront documents through Firebase rules.
2. In a private build, sign in at `/admin/login` and select **Scan for missing status**. Inspect each record without a `status`. For settings, categories and media previously used on the public storefront, choose **Published** only after checking the current public content and linked assets. Use **Draft** for unpublished material, and leave uncertain records unchanged while investigating. Records with an existing status, including invalid values, require separate review and are skipped by this audit.
3. Select **Add selected statuses** for up to 40 records at a time. The transaction adds only the missing `status` field. It skips records with a new status, changed fields or a deletion since the audit. Rescan to review changes before trying again. Content IDs, data, navigation, images and section configurations stay intact.
4. With the shared rules active in the emulator, compare the guest storefront with the known public content, including the homepage, categories, product cards and image links. Check that statusless and draft records remain private. Capture the remaining audit paths that will stay private. For an eventual live cutover, use the private admin workflow and verified write access to finish classifying the existing public content before switching the public build. The homepage initializer is a separate create-only operation for missing starter records.

#### Initialize the homepage

1. Open `/admin/login` on the local app or private preview, then sign in as the UID with `role: true`.
2. On `/admin`, select **Review proposed import**. Expand the proposed paths and verify the target project. A clean project has 119 candidate documents across settings, categories, homepage sections, media, products and information pages.
3. Select **Create missing content**. A single Firestore transaction rechecks all paths and creates only missing documents. Existing records are kept even if someone creates them between review and import. A repeat run should report zero new documents.
4. Open the homepage and check section order, navigation, images and brand styling. The initializer publishes the homepage structure, categories, the existing About introduction and labelled editorial and category placeholder artwork. It stores demo products, their images, FAQs and policy pages as drafts. Before customer access, review the imported announcement copy and delivery threshold. Set the real contact details, replace placeholder artwork and sample stock and prices, and publish your reviewed information pages and merchandise.
5. An empty live homepage shows a labelled starter preview using existing homepage components. A failed read shows a retry message instead of an empty catalogue. Saved cart selections are preserved and unavailable items are flagged.

#### Newsletter service and Spark limits

Future reference only. Both newsletter client settings and the deployed service entry points are locked in this branch. Before any later deployment, check for existing pending jobs and require a separate approval for the service and its isolated queue.

1. In a Cloudflare Workers Free account, create a Turnstile widget for the exact storefront hostname. Use the site key in `VITE_TURNSTILE_SITE_KEY`. Keep the secret in the Worker. The browser uses the `newsletter` challenge action.
2. Use the Worker definition in [newsletter/wrangler.toml](../newsletter/wrangler.toml). It binds one SQLite-backed Durable Object for intake and delivery. Set `STOREFRONT_ORIGIN` to the exact storefront origin, including scheme and any preview port, with no trailing slash. Use a separate Worker configuration for staging. Set `FIREBASE_PROJECT_ID` and `FIREBASE_API_KEY` to the target project's web config.
3. Create a dedicated Firebase Email/Password user for newsletter delivery. In a privileged Firebase session, add `newsletter_writers/<UID>` with Boolean `enabled: true`. Keep this user out of `administrators`. Store its email and password as `FIREBASE_WRITER_EMAIL` and `FIREBASE_WRITER_PASSWORD` in Worker secrets. Also set `TURNSTILE_SECRET` and `IP_HASH_SECRET` there. Generate an independent random secret of at least 32 characters for IP hashing. Local Worker vars belong in an ignored `.dev.vars` file.
4. Before public enablement, verify the reviewed rules are active on the intended database and direct guest writes to canonical subscribers are denied. Existing normalized address IDs deduplicate automatically. For earlier records stored under random IDs, use a privileged operator to create missing canonical records without replacing existing ones. Update any mailing export to consume only one canonical record per address. The public intake does not migrate subscriber data.
5. For a separately approved rollout, point `VITE_NEWSLETTER_URL` at the Worker's full HTTPS `/subscribe` URL. The Vite build needs both public newsletter variables. If they are unset, signup stays unavailable. In restricted browser environments, allow `challenges.cloudflare.com` and the configured Worker hostname.
6. A verified submission enters the durable queue and receives the same empty receipt for new and repeated addresses. The public response describes queue acceptance. Delivery creates only missing canonical records and retries while Firebase is unavailable. Monitor Worker delivery logs and queue health, especially after credential rotation. Limit retention of historical newsletter records through the project's existing privacy process.

The service accepts at most five verified requests per Cloudflare-reported IP per fixed hour, 250 globally per UTC day, and 750 pending requests. The global cap still applies when IP addresses rotate. The queue stores an HMAC of each admitted IP in its current hourly counter bucket. Subscriber addresses remain in pending jobs until delivery succeeds. The Worker and Turnstile use free-tier features, and delivery uses Firebase Authentication and Firestore on Spark. Cloudflare request limits and Firebase quotas still apply. Turnstile checks the challenge and hostname. Email ownership verification and mailing are separate from this workflow.

#### Verify in emulators

Use an installed Firebase CLI and Java supported by the CLI. From the repository root, run:

```bash
npm run typecheck
npm test
npm run build
firebase emulators:exec --project demo-klick-phase1-rules --only firestore "npm run test:firebase"
```

The rules suite clears and seeds only the fixed `demo-klick-phase1-rules` and `demo-klick-rehearsal` namespaces on loopback port 8181. For a separate browser test, run `firebase emulators:start --project demo-klick-phase1 --only firestore,auth`. Supply a development-only configuration with `VITE_FIREBASE_USE_EMULATORS=true`, `VITE_FIREBASE_PROJECT_ID=demo-klick-phase1`, `VITE_FIREBASE_AUTH_DOMAIN=demo-klick-phase1.firebaseapp.com` and the synthetic values `VITE_FIREBASE_API_KEY=demo-key` and `VITE_FIREBASE_APP_ID=demo-app` with `VITE_KLICK_ENV=emulator`. Use ports 8181 for Firestore and 9199 for Auth. Create an Auth test user and its Boolean role document with a privileged emulator setup script or temporarily enable the Emulator UI in your local config. The emulator flag is rejected in production builds and for project IDs outside the `demo-` namespace.

### 2. Cloudinary

The Media Library uses a dedicated signing Worker and authenticated draft assets. Follow the [Cloudinary media staging guide](MEDIA.md) before enabling uploads. Cloudinary credentials belong only in Worker secrets. Existing media URLs continue to work during the staging review.

### 3. Paystack

Checkout uses a dedicated test-only Worker. No browser Paystack key is required. Leave the Worker URL unset outside the local synthetic fixture. Production billing, merchant contract verification and separate verifier execution require further review. See [CHECKOUT.md](CHECKOUT.md).

## Project layout
```
src/
  components/{layout,product,home,common}   UI building blocks
  pages/                                    route-level screens
  context/                                  ContentContext (live Firestore data), CartContext
  services/                                 Firestore source, newsletter
  data/                                     demo seed and starter import content
  lib/                                      format, media URLs, WhatsApp links, catalogue filtering
  types/                                    shared TypeScript types
```
In live mode, published storefront content is delivered through `ContentContext`. The original components, styles, typography and bundled logos are shared by Demo Mode and live mode.

## Paystack test checkout

See [isolated setup and activation gates](CHECKOUT.md).

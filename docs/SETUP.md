# Klick Executive Collection — Setup

The storefront supports Demo Mode and live Firestore reads. Firebase Phase 1 adds administrator sign-in, a starter content importer and Firestore rules for manual review.

## Run locally
```bash
npm install
cp .env.example .env     # then fill in values as you create each account below
npm run dev              # http://localhost:5173
npm run build            # production build → dist/
```

## Accounts you need (all have a free tier)
| Service | Used for | Plan |
|---|---|---|
| Firebase (Auth, Firestore, Hosting) | database, admin login, hosting | **Spark (free)** |
| Cloudinary | all images (upload + delivery) | Free |
| Paystack | Mobile Money / Visa / Mastercard | No monthly fee (per-transaction fees apply) |
| Cloudflare Workers | payment verification + webhook (server-side) | Free |

### 1. Firebase

#### Configure the Codex Cloud checkout

1. Open Firebase Console and select **klick-executive-collection**. In **Project settings → General → Your apps**, select the existing Web app or register one. Open **SDK setup and configuration → Config**.
2. In the Codex Cloud terminal, open this repository and run `cp -n .env.example .env.local`. Edit `.env.local` in the Cloud workspace. Vite also accepts the same names as process environment variables if they are supplied through the Cloud environment settings. Use session settings for the current machine and the reusable environment configuration only if future checkouts need the same variables.
3. Copy the fields into the matching variables.

   | Variable | Firebase Web SDK field | Phase 1 |
   | --- | --- | --- |
   | `VITE_FIREBASE_API_KEY` | `apiKey` | Required |
   | `VITE_FIREBASE_AUTH_DOMAIN` | `authDomain` | Required |
   | `VITE_FIREBASE_PROJECT_ID` | `projectId` | Required. Use `klick-executive-collection` for that project. |
   | `VITE_FIREBASE_APP_ID` | `appId` | Required |
   | `VITE_FIREBASE_STORAGE_BUCKET` | `storageBucket` | Optional |
   | `VITE_FIREBASE_MESSAGING_SENDER_ID` | `messagingSenderId` | Optional |

4. Keep `.env.local` out of version control. All `VITE_` variables are included in client builds, so keep admin passwords, service-account credentials and provider secrets outside them. Firebase Storage is unnecessary for Phase 1.
5. In **Authentication → Sign-in method**, confirm **Email/Password** is enabled. Under **Users**, look up the existing administrator’s UID. In Firestore, verify `administrators/<UID>` has a field named `role` of type Boolean with value `true`. Manage role documents with a privileged Firebase Console account.
6. For a restricted Codex Cloud browser, check that the environment allows `firestore.googleapis.com`, `identitytoolkit.googleapis.com`, `securetoken.googleapis.com` and the SDK’s Auth domain. Add the private preview hostname under **Authentication → Settings → Authorized domains** if your verification flow requires it. Restart Vite after configuring variables. Run `npm run dev -- --host 0.0.0.0` when using a configured private Cloud preview. For a local browser, `npm run dev` starts the app at [http://localhost:5173](http://localhost:5173). The sign-in route is [http://localhost:5173/admin/login](http://localhost:5173/admin/login), or `/admin/login` on the private preview origin.

#### Review and publish rules manually

1. Review [firestore.rules](../firestore.rules) and save a copy of the currently published rules from **Firestore Database → Rules**. Review the proposed file against any other application using this Firebase project. The Phase 1 rules deny storefront client access to orders, customer records, canonical subscribers and unlisted paths.
2. On a staging project or the local emulator, confirm that storefront data has an explicit `status` of `published` or `draft`. Public reads filter by status in all six storefront collections, including `categories`, `media` and `site_settings`. For an existing database, finish the legacy cutover checklist below before switching the customer-facing app.
3. For your approved target project, open **Firestore Database → Rules**, paste the complete file and review the project name and changes. Select **Publish** only when ready. This is a rules-only Console action. The local tests and application never publish rules.
4. Sign in once with the administrator and verify the role is accepted. Open the storefront in a separate signed-out browser. After loading, only published records should appear. Check that empty lists, read failures and retries behave as described below.

#### Migrate existing content before cutover

1. Stage a representative copy of the six storefront collections. Include the existing `site_settings/main`, navigation, categories, products, their image references, homepage sections and information pages. Preserve document IDs. Verify the current administrator can read and update storefront documents through Firebase rules.
2. In a private build, sign in at `/admin/login` and select **Scan for missing status**. Inspect each record without a `status`. For settings, categories and media previously used on the public storefront, choose **Published** only after checking the current public content and linked assets. Use **Draft** for unpublished material, and leave uncertain records unchanged while investigating. Records with an existing status, including invalid values, require separate review and are skipped by this audit.
3. Select **Add selected statuses** for up to 40 records at a time. The transaction adds only the missing `status` field. It skips records with a new status, changed fields or a deletion since the audit. Rescan to review changes before trying again. Content IDs, data, navigation, images and section configurations stay intact.
4. With the proposed rules active in staging, compare the guest storefront with the known public content, including the homepage, categories, product cards and image links. Check that statusless and draft records remain private. Capture the remaining audit paths that will stay private. For an eventual live cutover, use the private admin workflow and verified write access to finish classifying the existing public content before switching the public build. The homepage initializer is a separate create-only operation for missing starter records.

#### Initialize the homepage

1. Open `/admin/login` on the local app or private preview, then sign in as the UID with `role: true`.
2. On `/admin`, select **Review proposed import**. Expand the proposed paths and verify the target project. A clean project has 119 candidate documents across settings, categories, homepage sections, media, products and information pages.
3. Select **Create missing content**. A single Firestore transaction rechecks all paths and creates only missing documents. Existing records are kept even if someone creates them between review and import. A repeat run should report zero new documents.
4. Open the homepage and check section order, navigation, images and brand styling. The initializer publishes the homepage structure, categories, the existing About introduction and labelled editorial and category placeholder artwork. It stores demo products, their images, FAQs and policy pages as drafts. Before customer access, review the imported announcement copy and delivery threshold. Set the real contact details, replace placeholder artwork and sample stock and prices, and publish your reviewed information pages and merchandise.
5. An empty live homepage shows a labelled starter preview using existing homepage components. A failed read shows a retry message instead of an empty catalogue. Only a confirmed products snapshot can cause the app to remove cart items for products that are no longer published.

#### Newsletter service and Spark limits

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

The rules suite clears and seeds only the fixed `demo-klick-phase1-rules` namespace on loopback port 8181. For a separate browser test, run `firebase emulators:start --project demo-klick-phase1 --only firestore,auth`. Supply a development-only configuration with `VITE_FIREBASE_USE_EMULATORS=true`, `VITE_FIREBASE_PROJECT_ID=demo-klick-phase1`, `VITE_FIREBASE_AUTH_DOMAIN=demo-klick-phase1.firebaseapp.com` and arbitrary nonempty local values for `VITE_FIREBASE_API_KEY` and `VITE_FIREBASE_APP_ID`. Use ports 8181 for Firestore and 9199 for Auth. Create an Auth test user and its Boolean role document with a privileged emulator setup script or temporarily enable the Emulator UI in your local config. The emulator flag is rejected in production builds and for project IDs outside the `demo-` namespace.

### 2. Cloudinary

The Media Library uses a dedicated signing Worker and authenticated draft assets. Follow the [Cloudinary media staging guide](MEDIA.md) before enabling uploads. Cloudinary credentials belong only in Worker secrets. Existing media URLs continue to work during the staging review.

### 3. Paystack
1. Create a Paystack account (Ghana). Use **test keys** first.
2. Put the **public** key (`pk_…`) in `VITE_PAYSTACK_PUBLIC_KEY`.
3. The **secret** key (`sk_…`) must never be placed in this project or any `VITE_` variable — anything prefixed `VITE_` is shipped to every visitor's browser. It goes only into the Cloudflare Worker's encrypted secrets (set up in Phase 5).

## Why a Cloudflare Worker for payments
Paying safely requires server-side code (verify the transaction with Paystack, receive the payment webhook, mark the order *Paid*). Firebase's server-side option (Cloud Functions) requires the paid **Blaze** plan. A Cloudflare Worker does the same job on a free plan, so the project stays at zero fixed cost. The storefront never marks an order paid by itself — only the Worker can, after Paystack confirms.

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

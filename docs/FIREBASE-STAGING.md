# Firebase preparation · Phase 5, Milestone 2A

**Stop at review today.** No project, account, data, credential, deployment or payment is required to review this PR. Leave all four approvals empty. This checklist describes future work. The owner uses a browser only. Codex handles any separately approved build in an isolated cloud workspace.

## Approval boundaries

Obtain explicit permission for each row before proceeding. A code merge does not authorize any console operation.

| Future decision | Operator and boundary |
|---|---|
| Provision Firebase | Owner creates only a new Spark project, Web app and locked default database. Confirm location first. |
| Configure identity | Owner enables staging Auth and creates staging test accounts and role documents. |
| Prepare private hosting | Separately authorize Access configuration, then a harmless placeholder and hostname tests per [staging steps 1–3](STAGING.md#browser-only-staging-checklist). |
| Approve Firebase configuration | Review the exact public configuration and origin in a new PR. Require separate approval to merge. |
| Apply rules and indexes | Owner reviews the exact staging target, policy and index diff before any publication. |
| Deploy and verify | Separately approve updating the protected Worker and subsequent hosted acceptance tests. |
| Write test content | Approve the fixture list and each test session including role changes and cleanup. |
| Other services | Keep media, newsletter, checkout, verifier, email delivery and production disabled. Each requires separate design review and authorization. |

Use an approved company browser. If dashboards, downloads, sign-in or separate browser profiles are restricted, stop and ask IT. No terminal, extension or local installation is necessary.

## Future owner steps in Firebase Console

1. Open [Firebase Console](https://console.firebase.google.com/) with an authorized account protected by MFA. Choose **Create a project** or **Add project**. Enter a staging display name. Edit the proposed project ID before creation to `klick-stage-<suffix>` with 2–18 lowercase letters or digits and optional interior hyphens. Confirm it is new and distinct from production. Keep Analytics and optional integrations off. Skip billing, AI services and paid trials. If the console requires billing, stop.
2. Confirm **Spark** under **Usage and billing**. In **Project settings → General**, record the project ID and project number privately. In **Project overview → Web (</>)** register a Web app called **Klick staging storefront**. Leave Hosting unchecked. In **Project settings → General → Your apps → SDK setup and configuration → Config**, compare the app ID's second component with the project number. Do not download a service account key.
3. Under **Build → Firestore Database → Create database**, select Standard edition, native Firestore if prompted, database `(default)`, and the approved location. Location cannot be changed in place. Select **Production mode** for initially locked rules on this staging database. Never select test mode. Verify denial of client reads and writes before adding records. If any default grants access, stop.
4. After identity approval, open **Build → Authentication → Get started → Sign-in method → Email/Password**. Enable password sign-in only and save. Under **Settings → Authorized domains**, add only the verified staging hostname if needed, without scheme or path. Do not add production or wildcard hosts. Authorized domains do not restrict database access.
5. Under **Authentication → Users → Add user**, create a dedicated staging administrator using an approved test mailbox and a unique password stored in your password manager. Copy the exact UID. Create a second test user without privileges for acceptance tests. Avoid real customer details, password reset emails and shared production accounts.
6. Recheck the project ID. Under **Firestore Database → Data → Start collection**, enter `administrators`. Set the first document ID to the exact administrator UID, add field `role`, choose **boolean**, set **true** and save. Keep the second user without a role. Console project permissions and CMS roles are separate. Never give a CMS tester project Owner rights merely to sign in.

## Configuration review

Use [the inert template](../config/firebase-staging.env.example) as a field list. The owner enters public settings through the approved isolated cloud build environment's variable editor. Do not paste private values into chat. Do not share the build environment with production. Do not create a repository .env file.

| Setting | Exact source |
|---|---|
| VITE_KLICK_ENV | staging |
| VITE_SITE_URL | Verified https://worker.account.workers.dev origin with no path, port or trailing slash |
| VITE_FIREBASE_PROJECT_ID | projectId |
| VITE_FIREBASE_AUTH_DOMAIN | authDomain, exactly the project ID followed by .firebaseapp.com |
| VITE_FIREBASE_APP_ID | appId for the registered Web app |
| VITE_FIREBASE_API_KEY | apiKey from that same Web app |

Omit every other VITE setting, including the emulator flag. Treat the Web API key as a public client identifier. It will be visible in a future approved client build. Rules and authentication enforce permissions. No password, provider secret, private token or service account belongs here.

1. Codex runs `node config/firebase-pin.mjs` with Node 24 and the six process variables in a clean workspace. It reads no .env files, makes no network requests and prints only origin, project ID, app ID and the lowercase hexadecimal SHA-256 digest of the exact UTF-8 Web API key. It cannot approve a build.
2. Independently compare all values with the staging console and protected Worker. Recompute the digest from a second entry of the console key. A matching digest detects configuration changes but cannot prove the key belongs to that project. If the console uses an unexpected ID or key format, stop for review. Never change a console value to fit the validator.
3. Only after separate approval, propose the reviewed output as `approvedStorefront` in [environment.ts](../src/lib/environment.ts) in a future PR. Leave it null in 2A. Review the lock tests at that point. Never generate approval during a build. Any key rotation, app, project or hostname change requires a new review.
4. Following approval, Codex runs `npm run build:staging` in a fresh workspace, records the commit and artifact checksum and discards failed output. The build and browser both verify the pin. The browser checks its actual origin before initializing Firebase. A missing digest capability blocks staging. No other integration inherits Firebase approval.
5. After separate deployment approval, update only the **existing** Access-protected Worker on the recorded hostname using the verified dist-staging output. Follow [step 8](STAGING.md#browser-only-staging-checklist). If an in-place update with SPA fallback and privacy headers is unavailable, stop. Never create another application to complete an update.

## Proposed policy and index review

See the [local rehearsal and future approval checklist](FIRESTORE-REVIEW.md) before any hosted action.

Use only the [generated private staging policy and role procedure](FIRESTORE-REVIEW.md#private-policy-and-browser-access) and [index manifest](../firestore.indexes.json) from the approved commit. The shared rules permit public published reads and must never be used on private staging. Keep all content synthetic.

- After approval, save the existing staging rules and index inventory. Recheck the project ID and default database before every console change. In **Firestore Database → Indexes → Composite → Create index** use collection ID `checkout_audit`, scope **Collection**, field `order` ascending then `at` descending. Skip an identical index. Wait for Enabled. Retain other indexes. Emulator success does not verify hosted index readiness.
- In **Rules**, compare the approved source with the proposed console text and run Rules Playground checks. Publish only with specific staging authorization. Test guest and ordinary-user rejection for drafts, orders, role changes and private media. Test a permitted admin write and confirm a fresh attempt fails after changing that UID's role to false. Restore only the approved staging role. Verify signed-out and non-admin sessions cannot use the CMS.
- Leave service roles absent. Future distinct Auth UIDs would use Boolean `enabled` under `media_operators`, `newsletter_writers`, `checkout_operators` and `checkout_verifiers` respectively. No administrator roles or shared identities. The verifier must have no operator document and must run independently. Check issuer, audience, project, actual UID and role per service before activation. Credentials belong only in separately authorized Worker secrets.

## Synthetic rehearsal and acceptance

[Starter documents](../src/data/starterContent.ts) are the single fixture source. [Expected counts](../config/staging-fixture.json) are a local checklist, never a database import. The local test compares the complete collection and status inventory.

1. After approvals, use two Access-approved sessions. Sign in at `/admin/login` in one. Confirm the other displays only the staging gate before Firebase sign-in. Test denial with the ordinary account, sign out, then sign in with the approved tester. Verify a browser without Access cannot retrieve the site or assets.
2. At `/admin` choose **Review proposed import**. Confirm the staging project and 119 missing paths on a fresh database. Stop on unexplained records. Review tester-visible text and artwork before authorizing **Create missing content**. Repeat the review and expect zero missing. No production export, legacy migration or overwrite.
3. Expect 43 published documents and 76 drafts. Verify the About page, nine homepage sections, twelve categories and 20 published media records. Firestore rules restrict guest access to the draft records for 18 products, 54 images and four policy or FAQ pages. Anyone who receives the app bundle can still see its sample product data and generated artwork. Use only non-confidential fixtures. Never bundle unreleased merchandise or private images. Check the burgundy two-piece draft at GHS 3,200 in Suits. An empty public catalogue is expected initially.
4. With approved synthetic edits, test draft isolation, publication, stale changes and restoration for Pages, Products, Homepage and Settings. Use only compatible already-published fixture artwork for a test product. Check mobile and desktop tester navigation, stock and cart. Keep actual media operations, orders and customer communication on local fakes. Record results without personal information.

## Budget and rollback

Target USD 0/month. Verify Spark eligibility in the dashboard and [current database quotas](https://firebase.google.com/docs/firestore/quotas). Plan around one free database, 50,000 reads and 20,000 writes daily pending confirmation. Review **Firestore → Usage** and **Usage and billing** before and after each session. Count live listeners, reconnects, imports and rules reads. Pause at half the daily allowance during the pilot or earlier if usage is unexplained. Never enable billing, Storage, Functions or App Hosting to resolve a limit.

- [ ] Record the approved project ID, origin, app ID, pin, rules version, indexes, previous private artifact checksum and test paths before changes.
- [ ] On mismatch, deny Access, stop writes and close test sessions. Preserve sanitized evidence. Revoking the CMS role takes precedence over relying on browser sign-out. Disable affected staging users in Authentication.
- [ ] With incident approval restore the last reviewed restrictive staging rules or initial locked policy. Restore the previous private artifact on the same Worker or keep access closed. Return the approval to null through review. A source change alone cannot withdraw a deployed build.
- [ ] Recheck signed-out denial, project isolation and quotas. Do not delete records, indexes or inventory locks automatically. Require an approved path-by-path cleanup plan for synthetic data. Resume only after fresh authorization.

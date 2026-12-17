# Milestone 2D.5 · Local Firestore review and future staging checklist

**No console changes now.** The hosted default database must retain its deny-all policy. The application rules are an unpublished candidate. Never use the production project for these steps. Keep service roles absent, integration approvals null and real customer data out of staging.

## What changes if the application policy is published?

| Caller | Current locked database | Proposed application policy |
|---|---|---|
| Guest or ordinary user | No client document access | No storefront reads. Authenticated users can get their own two role documents only. |
| Approved tester | No client document access | Can also read published documents from site_settings, categories, homepage_sections, media, pages and products. No CMS privileges or writes. |
| Administrator with current Boolean role | No client document access | Can manage CMS content subject to collection-specific validation. Can access private order views. Cannot self-assign roles or read canonical subscribers. |
| Revoked administrator | No client document access | Future requests lose admin privileges. Storefront access also ends unless independently granted tester access. Previously downloaded data cannot be recalled by rules. |
| Dedicated service identities | No client document access | Specific roles apply independently. Do not create writer or verifier records during this milestone. |

These statements describe Firebase clients. Console IAM permissions and privileged server credentials are separate. Website Access does not cover Firestore endpoints. Anyone with access to a published document receives the entire document. Keep it non-confidential, including legacy fields.

## Private policy and browser access

The shared `firestore.rules` referenced by firebase.json allows public published reads. **Never publish that file to private staging.** In the cloud workspace on the reviewed commit run:

```sh
node scripts/staging-rules.mjs > /tmp/klick-private.rules && sha256sum /tmp/klick-private.rules
```

Expect SHA-256 `6995382074a2ac54023b6413fcdd503a9aa1850867840d40f9f65107e8640281`. Stop on any failure or mismatch. The [generator](../scripts/staging-rules.mjs) checks the normalized shared source digest. Review any future base changes before updating the digest, compare both policies, rerun the rehearsals and record the new output digest. Generation performs no deployment. Review the full generated output independently before any console action.

After separate role approval, keep the ordinary denial account unassigned. Use a third dedicated Email/Password account in staging Authentication → Users for the tester. Copy its UID in the console. In Firestore → Data create `staging_testers/{UID}` with only `enabled` set to Boolean true. Do not use Auto-ID. Keep administrator and tester assignments separate. Clients cannot grant either role. Remove tester access by setting enabled to Boolean false. Remove the Access grant separately. Previously delivered data and bundled assets cannot be recalled.

The [staging gate](../src/components/StagingAccess.tsx) requires a Firebase session and fresh server snapshots for both own roles before mounting content. An administrator needs no extra tester entry. A tester uses the storefront but cannot open the CMS. Cached or pending role snapshots suspend access. Sign out after each session. The outer Access gate must still cover all website assets. No hosted build or pin is approved.

## Rehearsal

Run `npm run test:firebase` in the cloud workspace with only the loopback emulator on port 8181. The existing suite also needs the historical Git revision referenced in its product compatibility test. The added rehearsal runs serially under `demo-klick-rehearsal`, starts and ends locked, and clears only synthetic emulator data. No dashboard or Windows installation is necessary.

- The previous import test pre-created settings. On a clean database the five starter links plus business settings exhausted the emulator's 1,000-expression budget. The candidate compares the entire known navigation list for exact equality on initial creation. Custom navigation still requires full validation. Changes to the seed require a fresh rehearsal.
- The additional tests exercise an invalid atomic batch, a 119-document transaction and a second run creating zero records. They compare filtered reads against the fixture source, revoke and restore a synthetic role, then verify locked access again. See [tests](../tests/staging-firestore.test.mjs).
- The 119 transaction reads are distinct from rules document lookups. Plan for at most 10 rules access calls per individual operation and 20 across a transaction or batch. Repeated reads may be cached. Maintain the 10 MiB request limit and 1 MiB document limit. Emulator success does not measure hosted evaluation, capacity, index readiness or quota consumption. See [Firestore quotas](https://firebase.google.com/docs/firestore/quotas).
- Recheck expression count and transaction size after any change to starter content, navigation, rule lookups or image data. Never work around a failure by enabling test mode or writing partial batches.

## Query and index inventory

- The six public listeners in [contentSource](../src/services/contentSource.ts) filter on published status. Category and homepage order are sorted locally. Preserve default single-field indexes.
- Page slugs and aliases, product slugs and stock adjustment history use separate queries. Order queues use single-field ordering or equality filters. Check combined payment and fulfillment filtering on hosted staging, where equality index merging is expected.
- Both timestamp and legacy numeric audit pages in [orderQueues](../src/services/orderQueues.ts) filter by order and range on at, then sort descending by at and document ID. The [manifest](../firestore.indexes.json) has one collection-scoped composite. Firestore implicitly orders the document ID in the last field's direction. No extra composite is proposed. Reassess any hosted missing-index error before creating another index.

## Future browser steps, each subject to separate approval

1. After independent review, record the exact approved commit. In Firebase Console verify project ID `klick-stage-ghana`, Spark plan, database `(default)` and Johannesburg region. Stop on any mismatch, billing request or unexpected existing content. Record the current Rules text and Indexes inventory privately.
2. **Index approval only.** In Cloud Firestore → Indexes → Composite, check for an existing match. If absent, choose Create index, collection ID `checkout_audit`, scope Collection, first field `order` Ascending, second field `at` Descending. Verify before creating. Wait for Enabled. Preserve unrelated indexes. Report status without sharing private records.
3. **Rules approval only.** Reconfirm the target and compare the reviewed generated private policy with the proposed editor contents. Use Rules Playground for a guest, an ordinary staging UID, an approved tester and the staging administrator UID. Verify guest and ordinary published read denial, tester published reads, tester draft denial, own role lookup and denied role changes. Publish only after explicit permission for that exact policy. Do not activate the application or import content in this step.
4. **Hosted verification approval.** Use only authorized synthetic sessions. Follow the [acceptance checklist](FIREBASE-STAGING.md#synthetic-rehearsal-and-acceptance). Verify a real audit query after the index is enabled. Test fresh server reads after role revocation, using a designated test administrator and separate authorized console operator. Restore only the approved role. Record results and Firestore usage. No production copies or provider traffic.
5. **Rollback.** On unexpected exposure or wrong permissions stop work and alert the owner. With incident authorization restore the saved deny-all rules in the staging database, confirm fresh guest and administrator client reads fail, and disable affected staging sessions. Preserve evidence and existing records. Access restrictions alone cannot roll back Firestore policy. Never delete indexes, accounts or documents as an automatic rollback.

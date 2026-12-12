# Phase 2 Visual Admin CMS

The visual information-page milestone is available on the Phase 2 branch. The existing protected `/admin` route opens the dashboard. **Pages** supports the five standard information pages and custom pages. The remaining sidebar modules are marked Planned.

## Run the milestone in isolation

1. Start the local Firebase emulators from the repository root.

   ```sh
   firebase emulators:start --project demo-klick-phase2 --only auth,firestore
   ```

2. In another terminal, put these development values in the ignored `.env.local` file. Keep the project ID identical to the emulator command.

   ```dotenv
   VITE_FIREBASE_USE_EMULATORS=true
   VITE_FIREBASE_PROJECT_ID=demo-klick-phase2
   VITE_FIREBASE_AUTH_DOMAIN=demo-klick-phase2.firebaseapp.com
   VITE_FIREBASE_API_KEY=demo-key
   VITE_FIREBASE_APP_ID=demo-app
   ```

3. Create an emulator-only administrator. This example sends the fixture email and password to local Auth and assigns the returned UID a role in local Firestore.

   ```sh
   node --input-type=module <<'NODE'
   const email = 'editor@example.test';
   const password = 'local-cms-demo-password';
   const auth = await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', {
     method: 'POST', headers: { 'content-type': 'application/json' },
     body: JSON.stringify({ email, password, returnSecureToken: true }),
   });
   if (!auth.ok) throw new Error('Could not create the emulator user.');
   const { localId } = await auth.json();
   const role = await fetch(`http://127.0.0.1:8181/v1/projects/demo-klick-phase2/databases/(default)/documents/administrators/${localId}`, {
     method: 'PATCH', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' },
     body: JSON.stringify({ fields: { role: { booleanValue: true } } }),
   });
   if (!role.ok) throw new Error('Could not assign the emulator administrator role.');
   NODE
   ```

4. Run `npm run dev` and sign in at [http://localhost:5173/admin/login](http://localhost:5173/admin/login) with the fixture account. In a fresh emulator, use **Dashboard → Storefront setup tools → Import starter content** to populate sample pages and published media. Review the proposed import before applying it.
5. Open **Pages**, edit an existing page or choose **New page**. Use the text toolbar for headings, lists, links, alignment and formatting. Use the block arrows to reorder content. Image blocks select existing published media records with valid HTTPS URLs. Switch to **Preview** and compare Desktop and Mobile.
6. Use **Save draft**, then check the old public page in a separate signed-out session. Choose **Publish** and confirm to update the public page. A renamed page keeps its previous URL as an alias. Choose **Unpublish** to hide the page and its Help link while retaining content in the editor.

## Data and access model

The private `page_drafts` collection holds editable content. Publishing copies a sanitized snapshot into `pages`, which the public storefront already watches. Transactions compare the loaded draft and publication versions and claim public slugs to prevent concurrent collisions. If another administrator saves while your editor is open, copy any unsaved text, reload and review their version, then reapply your changes deliberately. Unpublishing keeps your local edits tied to the draft revision you opened. Existing plain text pages render with their original layout and can be opened in the block editor directly.

Drafts, slug claims and publication archives use the existing administrator role. The rules restrict newly published page documents to `id`, `title`, `slug`, `body`, `blocks`, `aliases` and `status`. When an older record has extra fields or uses a different schema, publishing saves the full previous record in `page_publication_archives/{pageId}/versions/{revision}` within the same transaction. These archives are private and immutable through client rules. Newsletter rules are unchanged.

Before a live rollout, audit existing **published** page records for extra fields. An already-public document remains readable until it is safely republished or unpublished. Review the title, slug and body in the page editor before publishing. The migration tool directs pages with legacy fields to the editor so those fields can be archived. Deploy the application and corresponding Firestore rules together during the separately approved rollout.

Links are restricted to HTTP, HTTPS and internal paths. Content is rendered through approved React elements. To publish an image block, select a published media record with a valid HTTPS URL. Existing storefront images can still use bundled assets and starter artwork. Missing, unpublished, invalid or failed images display the existing fallback. The editor and archive use Firestore and Firebase Authentication and require no additional billing features.

Run `npm run typecheck`, `npm test`, `npm run test:firebase` and `npm run build` after changes. Use the [private staging guide](SETUP.md) for an isolated cloud project.

## Next modules

1. Extend the editor to products, categories, media references and homepage sections. Use the existing section types and renderers. Preserve stable document IDs, category and media references, slug links, and existing data fields. Define what happens when editors publish, unpublish or reorder records that other content references.
2. Add navigation and settings editing using the existing settings structure. Preserve the site's branding and design and preview changes to navigation and settings on desktop and mobile.

## Verification before a Phase 2 review

- Verify in the emulator that guests and signed-in non-admins cannot read drafts or write content. Keep Firestore rules as the authority for access.
- Verify that saving a draft or opening a preview cannot alter the public catalog, pages, homepage or navigation. Check publication and unpublication from a separate guest session.
- Exercise conflicting edits, failed saves and existing records with optional or extra fields. Check that edits preserve unrelated data and that the UI shows conflicts and errors.
- Verify the storefront logo, fonts, colours, layout, navigation and cart at mobile and desktop widths. Keep Firebase Spark compatibility and use staging fixtures with no customer or subscriber information.

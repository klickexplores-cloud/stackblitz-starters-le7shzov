# Product and Inventory Management

## Test with local emulators

1. Follow the [Phase 2 emulator guide](PHASE-2.md) to start local Auth and Firestore, set an emulator-only `demo-` project ID, and create an administrator with a Boolean `role: true`. Use the repository's current `firestore.rules`. For Cloud work, keep Vite and emulator ports bound locally.
2. Sign in at [http://localhost:5173/admin/login](http://localhost:5173/admin/login), then open [Products](http://localhost:5173/admin/products). For a clean emulator, import the starter content from the dashboard or seed your own category and media fixtures. Startup keeps demo merchandise and its images as drafts. For a publication test, use an existing published category and media fixtures with valid image URLs.
3. Create a product with a title, unique URL slug, regular price in Ghana cedis, a category, a size and one or more images. Smart collections use Featured, Best sellers, New arrivals and the promotional price. Attach images from Published media and use **Make main** or the arrows to change image order. Try both preview widths.
4. Set a shared stock count for each size. Choose **Split by colour** when a size needs separate counts. The initial split transfers the existing units to the first colour, and you can redistribute them before publishing. A colour without a count in a split size is unavailable. Return to a shared pool to add the colour counts together. Low stock means 1–3 units in any pool. Size and colour rows keep their stock when renamed or reordered. Duplicate labels are rejected before any stock changes.
5. **Save draft** and verify that a signed-out profile still sees the old product or a missing listing. Enter a reason before publishing any change to inventory. Review the before-and-after inventory comparison in the **Publish** confirmation. Publication applies the new listing and stock together and records the before and after counts, administrator UID and server timestamp. Open **Stock adjustment history** to inspect the record. Inventory represents administrator-entered counts. The cart checks availability and no orders or payment reservations are created.
6. Add the product to a guest cart, publish a zero count or unpublish the listing, and confirm that the cart retains the original line with an availability message. Restore stock or republish to make the same selection available again. A legacy line without a colour can use shared stock by size. For split stock, choose a valid colour and reduce quantities if other cart lines already use that pool.
7. Verify **Archive** hides the product without deleting it. **Restore** returns an archived product to Draft status. Unpublishing, archiving or restoring an existing product updates only its status, including legacy listings beyond the editor limits. Any existing private draft is preserved. **Duplicate** creates a new draft with zero stock and needs a new slug. Select products in the dashboard to bulk unpublish, archive or restore up to 20 eligible records. Each product uses its own transaction and failed operations are reported for retry.
8. Open the same product in two administrator sessions. Publish a change in one session, then try saving from the other. The stale editor must retain its local input and require reload and review.

To seed a published category and two local image records in the `demo-klick-phase2` emulator, run this fixture command after starting the emulators. Match the project ID to your Vite configuration.

```sh
node --input-type=module <<'NODE'
const endpoint = 'http://127.0.0.1:8181/v1/projects/demo-klick-phase2/databases/(default)/documents';
const fixtures = [
  ['categories/qa-products', {name: 'Product QA', slug: 'qa-products', order: 99, visible: true}],
  ['media/qa-front', {name: 'QA front', alt: 'Test front', url: '/logo-color.png', version: 1}],
  ['media/qa-back', {name: 'QA back', alt: 'Test back', url: '/logo-color.png', version: 1}],
];
for (const [path, value] of fixtures) {
  const fields = Object.fromEntries(Object.entries({...value, status: 'published'}).map(([key, field]) => [
    key, typeof field === 'number' ? {integerValue: String(field)}
      : typeof field === 'boolean' ? {booleanValue: field} : {stringValue: field},
  ]));
  const response = await fetch(`${endpoint}/${path}`, {
    method: 'PATCH', headers: {authorization: 'Bearer owner', 'content-type': 'application/json'},
    body: JSON.stringify({fields}),
  });
  if (!response.ok) throw new Error(`Could not seed ${path}: ${response.status}`);
}
NODE
```

## Data and rollout

- Existing storefront queries continue reading `products` filtered by `status == 'published'`. Existing IDs, category references, image references and legacy URLs remain stable. A safe existing URL segment can be kept exactly as written, including uppercase letters and underscores. New slugs use lowercase letters, digits and single hyphens. Drafts and internal stock reasons live in `product_drafts`. Private `product_variant_drafts` validate colour counts within Firestore rules limits. Publishing can save a private draft while validating its stock and specifications. If publication fails, reload and check the saved draft before retrying.
- Product publication replaces the public record using field and nested schema allowlists. An existing record is captured in the private, create-only `product_legacy` collection before its first replacement. Public stock fields remain available to the storefront. Stock history stays private at `products/{id}/stock_adjustments/{revision}`, with no client edits or deletion.
- Before any authorized live rollout, audit existing **published** records for internal fields. Fields on an already-public legacy record remain readable until it is safely republished or hidden. Use the product editor for publishing legacy records without a status. The bulk legacy tool can add Draft status and leave every other field untouched.
- Each editable listing supports up to 8 sizes, 6 colours, 12 explicit size-and-colour counts, 4 specifications and 6 images. The caps keep validation within Firestore rules limits. A legacy listing outside those limits stays readable until reviewed by an administrator.
- Product administration uses Firebase Auth and Firestore and remains compatible with Spark quotas. Images reference existing published media. Payment processing and uploads are separate milestones.

Run `npm run typecheck`, `npm test`, `npm run test:firebase`, `npm run build` and `npm audit` during review. Use a disposable emulator database for all write tests.

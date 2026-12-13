# Visual Homepage Builder

## Existing storefront architecture

The homepage reads published `homepage_sections` documents ordered by `order`. The storefront checks `visible` before rendering each section. Section IDs are Firestore document IDs. Published products, categories, media, and store settings come from their existing listeners. When there are no published documents, the existing storefront shows the starter homepage. The builder shares the storefront section renderers.

| Type | Existing content controls | Additional supported controls |
| --- | --- | --- |
| `hero_split` | One or two campaign panels with media, headline, subtitle and CTA | Per-panel text alignment and desktop/mobile image crop |
| `product_row` | Heading, catalogue source, limit and CTA | Ordered manual products or an existing collection |
| `editorial_tiles` | Ordered image tiles with headline, subtitle and CTA | Text alignment, aspect ratio and desktop/mobile crop |
| `category_tiles` | Heading and ordered category IDs | Category links and imagery follow their published records |
| `promo_banner` | Heading, copy, media and CTA | Eyebrow, text alignment and desktop/mobile crop |
| `brand_intro` | Eyebrow, heading, copy and image | CTA, text alignment, aspect ratio and desktop/mobile crop |
| `newsletter` | Heading and introductory copy | Preview uses the storefront layout with a disabled form |

The existing renderer continues to set responsive hero heights, grid widths, animation and typography. The builder supports fixed image positions, with separate mobile and desktop selections where available. Custom CSS, arbitrary section templates, background colours, and editor-defined breakpoints are outside this milestone.

## Test in the local Firebase emulators

1. Follow [Phase 2 local setup](PHASE-2.md) for the Auth and Firestore emulators, a `demo-` project ID, and an administrator record with Boolean `role: true`. Use this branch's rules with the emulator. Start Vite with `npm run dev`.
2. Sign in at [the local administrator login](http://localhost:5173/admin/login) and open [Homepage Builder](http://localhost:5173/admin/homepage). For a blank emulator, use **Dashboard → Import starter content** to add the existing homepage and approved starter media and categories. The starter product records stay private. Use published product fixtures for manual product selection.
3. Select a section to edit it. Use the drag handle or the up and down buttons to change the order. Use **Duplicate** to create a copy with a new section ID. **Hide section** excludes a section from rendering, and **Unpublish section** withdraws it from the public query. Removal or withdrawal takes effect when you publish.
4. Use **Desktop preview** and **Mobile preview** to inspect the real renderers at 1440 px and 390 px. Newsletter signup and navigation are disabled in both previews. Tab to the labelled preview content and use the arrow or Page Down keys to scroll. Headings, images and text are available to assistive technology. Save the draft and check that a separate signed-out browser still shows the old homepage.
5. Publish and leave the signed-out browser open. It should receive the new section order and content automatically. Try an unavailable image or category and verify that publication fails without modifying the live homepage. Edit from two administrator sessions and verify that the stale session must reload and review before saving.
6. Use **Reload saved draft** to discard unsaved changes, or **Start from published version** to replace the editor's working copy with the current publication. Save explicitly to replace a saved draft.

With Auth and Firestore emulators running locally on ports 9199 and 8181, run `npm run test:homepage:browser` using Node 24 or later and Chromium. Set `KLICK_CHROMIUM` if the executable has a different name. The test builds an emulator-enabled copy of the site, serves it locally, and opens two isolated Chromium profiles against a temporary demo project.

## Data and limits

- Private drafts are stored at `homepage_drafts/main`. Draft saving has no public writes. Publication updates the existing `homepage_sections` documents under their original IDs. The transaction keeps an immutable administrator-only archive of replaced records in `homepage_archives/{revision}`. Removed and unpublished records are retained with draft status.
- Firestore rules validate the public fields and supported nested configurations. The builder checks referenced products, visible categories and published HTTPS media URLs in the same transaction. The only media URL exception is exact bundled starter artwork at its original media ID. If renderability depends on a dynamic product row, the builder queries the published catalogue and re-reads the matching products in the transaction. The catalogue query counts toward Spark read quotas. The storefront skips unavailable product and category selections and uses the existing image fallback.
- The editor supports 12 sections, up to 2 hero panels, 4 editorial panels, and 8 product or category selections per section. Publishing requires at least one visible section that can render meaningful content. A Featured Products row needs at least one eligible published product if it is the only renderable section. Later catalogue changes can activate a branded storefront fallback based on public settings. Oversized legacy records that exceed Firestore's document or transaction limits need separate review. A rejected transaction leaves the published homepage unchanged.
- Already-public legacy documents remain readable until safely republished or withdrawn. Audit legacy public fields before an approved live rollout. Unknown section types are preserved and block the builder from replacing the homepage until reviewed.

The renderability check runs in the Homepage Builder. An administrator writing directly through the Firebase Console bypasses the builder checks. The storefront fallback still applies if published sections contain no renderable content.

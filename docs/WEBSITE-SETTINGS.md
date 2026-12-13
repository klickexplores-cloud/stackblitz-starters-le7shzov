# Website Settings

## Architecture and scope

The storefront already reads `site_settings/main` through the published-content listener. The header reads navigation and announcements. The footer reads policy pages, visible collections, contact details and social profiles. The cart consumes the existing delivery threshold and continues pricing in Ghana cedis. Visibility and published content continue to come from the existing Firestore collections.

The bundled primary logo, reversed logo and favicon remain the defaults. The existing burgundy, cream and gold palette, Inter and Cormorant Garamond typefaces, buttons, animation and layout remain the signature presets. The editor extends the existing settings model and renders the same header, homepage sections and footer in its previews.

| Editor section | Controls |
| --- | --- |
| Brand identity | Brand name and tagline, published logo and favicon references, six-digit colours and three presets, local heading and body typefaces, supported button shapes |
| Navigation | Up to six links, keyboard-operable ordering, desktop and mobile visibility, a collections menu and approved storefront, page and collection destinations |
| Footer | Shop, help and contact headings and group order, automatic or custom shop and help links, copyright and optional secured newsletter signup |
| Business details | Address, hours, phone, email, WhatsApp Business number and button with preset message, approved social profiles, delivery threshold and up to four notices |

The existing Information Page CMS owns full policy content. The newsletter option adds the existing secured signup above the footer. Independently managed Homepage Builder newsletter sections retain their own visibility.

## Test as an administrator

1. Start the local Auth and Firestore emulators with this branch's rules and a demo project. Sign in with a local administrator account and open `/admin/settings`. [Local Phase 2 setup](PHASE-2.md)
2. For a blank demo project, import the starter content from the administrator dashboard. Choose fixture images from published media. Supported brand images are HTTPS PNG, JPEG, WebP, AVIF, GIF or ICO files. Use a stable image URL.
3. Change a colour preset, adjust a navigation item, add a customer notice or enable the footer newsletter. Check the desktop and mobile previews. The links and newsletter signup are inactive in preview. The mobile menu and collections dropdown can be opened for visual inspection. Escape closes the mobile menu and returns focus to its opener.
4. Choose **Save draft**. In a separate signed-out browser, verify the public storefront keeps its previous settings. Choose **Publish settings**, confirm the action, and check that the storefront updates in the signed-out session.
5. Try a low-contrast palette, a hidden policy page, and an unpublished image. Try saving from a second administrator session while the first saves or publishes. The stale session must reload before writing. **Discard changes** resets the saved draft to the published record. **Reset brand defaults** restores the bundled artwork and signature appearance in the editor until published.

Run `npm run test:homepage:browser` with both emulators and Chromium available. The suite covers Website Settings and Homepage Builder in an isolated demo project.

## Security and compatibility

- Drafts live at `site_settings_drafts/main`. Each publication replaces only the approved public fields in `site_settings/main` and stores the previous original record in private `site_settings_revisions/{revision}`. The transaction checks for concurrent changes and re-reads linked content. The rules validate the public allowlists, media and publication records across the atomic writes to keep each rule below the evaluation cap. A failed transaction leaves the public record untouched.
- New publications require destinations supported by the editor. Existing safe header links, including internal query strings and lists exceeding six entries, stay in place while administrators review the draft. Update unsupported destinations and reduce the list to six before publishing. The header and footer continue filtering unavailable pages and collections at render time. The publish check reads the published page and category collections when custom links require them. Those reads count toward Firebase Spark quotas.
- The editor checks contrast for the supported text and background pairs. Footer text uses composited shades with at least 4.5:1 contrast against charcoal, including the copyright and currency text. The storefront uses the signature palette if stored values fail the theme checks. Style editing is limited to approved tokens and local typefaces.
- A legacy primary logo URL is kept if it is safe and the administrator has not replaced it. A missing or withdrawn media reference uses the bundled image. Media selection checks URL shape and publication status. Remote availability can still change after publication.
- Existing settings with no status can be reviewed in Website Settings for allowlisted publication and private archival. The legacy bulk status tool can mark those records as drafts. Already-public legacy fields remain publicly readable until republished. Review archived document size before a live migration if the legacy record contains unusually large fields.
- Existing formatted contact numbers remain readable. A new publication stores telephone numbers with an international plus prefix and WhatsApp numbers as country-code digits. The publication rules reject malformed values.

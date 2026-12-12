# Phase 2 Visual Admin CMS

Start from Phase 1 merge commit `98b7378e83d31f36591331f0f6f0c649e9faab52`. Use the [private staging setup](SETUP.md) for development and verification. The first implementation milestone is a complete draft editing and publication flow for one information page.

## Implementation sequence

1. Build an administration shell within the existing protected `/admin` route. Provide a content list, an editor and clear save and publication state. Keep the current starter import and legacy status audit available as administration tools.
2. Add the information-page editor first. Load published and draft records for authenticated administrators and validate slugs and content before saving. Define how an editor can preview changes to an already published page before exposing those changes publicly. Keep preview behind administrator access and reuse the storefront renderer for the preview.
3. Extend the editor to products, categories, media references and homepage sections. Use the existing section types and renderers. Preserve stable document IDs, category and media references, slug links, and existing data fields. Define what happens when editors publish, unpublish or reorder records that other content references.
4. Add navigation and settings editing using the existing settings structure. Preserve the site's branding and design and preview changes to navigation and settings on desktop and mobile.

## Verification before a Phase 2 review

- Verify in the emulator that guests and signed-in non-admins cannot read drafts or write content. Keep Firestore rules as the authority for access.
- Verify that saving a draft or opening a preview cannot alter the public catalog, pages, homepage or navigation. Check publication and unpublication from a separate guest session.
- Exercise conflicting edits, failed saves and existing records with optional or extra fields. Check that edits preserve unrelated data and that the UI shows conflicts and errors.
- Verify the storefront logo, fonts, colours, layout, navigation and cart at mobile and desktop widths. Keep Firebase Spark compatibility and use staging fixtures with no customer or subscriber information.

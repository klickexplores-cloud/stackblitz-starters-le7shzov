import {
  collection, doc, getDocFromServer, getDocsFromServer, query, runTransaction, serverTimestamp, where,
  type DocumentData, type DocumentSnapshot, type Firestore,
} from 'firebase/firestore';
import { legacyPageBlocks, pagePlainText, readPageBlocks, slugPattern, validatePage, type PageFields } from '../lib/infoContent';

export interface PageWorkspace {
  id: string;
  published: DocumentSnapshot<DocumentData>;
  draft: DocumentSnapshot<DocumentData>;
  fields: PageFields;
}

export type PageAction = 'save' | 'publish' | 'unpublish';

function getFields(value: DocumentData | undefined): PageFields {
  return {
    title: typeof value?.title === 'string' ? value.title : '',
    slug: typeof value?.slug === 'string' ? value.slug : '',
    blocks: readPageBlocks(value?.blocks) ?? legacyPageBlocks(value?.body),
  };
}

export async function listInformationPages(database: Firestore) {
  const [pages, drafts] = await Promise.all([
    getDocsFromServer(collection(database, 'pages')),
    getDocsFromServer(collection(database, 'page_drafts')),
  ]);
  const ids = new Set([...pages.docs.map((page) => page.id), ...drafts.docs.map((draft) => draft.id)]);
  const publicById = new Map(pages.docs.map((page) => [page.id, page.data()]));
  const draftsById = new Map(drafts.docs.map((draft) => [draft.id, draft.data()]));
  return [...ids].map((id) => {
    const snapshot = publicById.get(id);
    const draft = draftsById.get(id);
    const fields = getFields(draft ?? snapshot);
    return {
      id, title: fields.title, slug: fields.slug,
      aliases: existingAliases(snapshot, fields.slug),
      live: snapshot?.status === 'published',
      liveSlug: snapshot?.status === 'published' && typeof snapshot.slug === 'string' ? snapshot.slug : undefined,
      pending: Boolean(draft && draft.revision !== snapshot?.revision),
    };
  }).sort((a, b) => a.title.localeCompare(b.title));
}

export async function loadPageWorkspace(database: Firestore, id: string): Promise<PageWorkspace> {
  const [published, draft] = await Promise.all([
    getDocFromServer(doc(database, 'pages', id)),
    getDocFromServer(doc(database, 'page_drafts', id)),
  ]);
  return { id, published, draft, fields: getFields(draft.data() ?? published.data()) };
}

function existingAliases(data: DocumentData | undefined, slug: string): string[] {
  const values: unknown[] = [...(Array.isArray(data?.aliases) ? data.aliases : []), data?.slug];
  return [...new Set(values.filter((alias): alias is string => typeof alias === 'string'
    && alias !== slug && alias.length <= 80 && slugPattern.test(alias)))];
}

async function assertLegacySlugAvailable(database: Firestore, slug: string, pageId: string) {
  const pages = collection(database, 'pages');
  const matches = await Promise.all([
    getDocsFromServer(query(pages, where('slug', '==', slug))),
    getDocsFromServer(query(pages, where('aliases', 'array-contains', slug))),
  ]);
  if (matches.some((snapshot) => snapshot.docs.some(({ id }) => id !== pageId))) {
    throw new Error('This URL is already assigned to another information page.');
  }
}

function editorialVersion(snapshot: DocumentSnapshot<DocumentData>) {
  const page = snapshot.data();
  if (!page) return '';
  // Compare edited fields rather than SDK cache metadata. Unknown fields survive merge writes.
  return JSON.stringify([
    getFields(page), page.status, page.aliases, page.revision, page.updatedAt,
  ]);
}

export async function commitPage(database: Firestore, workspace: PageWorkspace, action: PageAction, input: PageFields) {
  const fields = action === 'unpublish' ? undefined : validatePage(input);
  if (action === 'publish' && fields) await assertLegacySlugAvailable(database, fields.slug, workspace.id);
  const revision = crypto.randomUUID();

  await runTransaction(database, async (transaction) => {
    const [published, draft] = await Promise.all([
      transaction.get(workspace.published.ref),
      transaction.get(workspace.draft.ref),
    ]);
    if (editorialVersion(published) !== editorialVersion(workspace.published)
      || editorialVersion(draft) !== editorialVersion(workspace.draft)) {
      throw new Error('This page changed after you opened it. Keep a copy of your edits, then reload the page before saving.');
    }

    if (action === 'unpublish') {
      if (published.data()?.status !== 'published') throw new Error('This page is already unpublished.');
      transaction.update(published.ref, { status: 'draft', updatedAt: serverTimestamp() });
      return;
    }

    if (!fields) return;
    // The encoded document preserves nested lists without hitting Firestore's map and array depth limit.
    const saved = { ...fields, blocks: JSON.stringify(fields.blocks), revision, updatedAt: serverTimestamp() };
    if (action === 'save') {
      transaction.set(draft.ref, saved, { merge: true });
      return;
    }

    const aliases = existingAliases(published.data(), fields.slug);
    if (aliases.length > 30) throw new Error('This page already has 30 previous URLs. Keep its current slug when publishing.');
    const claims = [fields.slug, ...aliases].map((slug) => doc(database, 'page_slug_claims', slug));
    const mediaIds = [...new Set(fields.blocks.flatMap((block) => block.type === 'image' ? [block.mediaId] : []))];
    if (mediaIds.some((id) => !id)) throw new Error('Choose an image for each image block before publishing.');
    const [usedSlugs, media] = await Promise.all([
      Promise.all(claims.map((claim) => transaction.get(claim))),
      Promise.all(mediaIds.map((id) => transaction.get(doc(database, 'media', id)))),
    ]);
    if (usedSlugs.some((claim) => claim.exists() && claim.data().pageId !== workspace.id)) {
      throw new Error('This URL is already assigned to another information page.');
    }
    if (media.some((snapshot) => snapshot.data()?.status !== 'published' || !snapshot.data()?.url)) {
      throw new Error('Each image must exist in the published media library before you publish this page.');
    }

    usedSlugs.forEach((claim) => {
      if (!claim.exists()) transaction.set(claim.ref, { pageId: workspace.id });
    });
    transaction.set(published.ref, { ...saved, aliases, body: pagePlainText(fields.blocks), status: 'published' }, { merge: true });
    transaction.set(draft.ref, saved, { merge: true });
  });
}

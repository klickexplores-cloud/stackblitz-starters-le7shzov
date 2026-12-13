import {
  collection, doc, getDocFromServer, getDocsFromServer, query, runTransaction, serverTimestamp, where,
  type DocumentData, type DocumentSnapshot, type Firestore,
} from 'firebase/firestore';
import { legacyPageBlocks, pagePlainText, readPageBlocks, slugPattern, validatePage, type PageFields } from '../lib/infoContent';
import { httpsMediaUrl } from '../lib/media';

const publicPageKeys = new Set(['id', 'title', 'slug', 'body', 'blocks', 'aliases', 'status']);

function hasLegacyPageFields(page: DocumentData) {
  return Object.keys(page).some((key) => !publicPageKeys.has(key));
}

// The bulk status migration cannot archive or sanitize a page snapshot.
export function canMigratePageStatus(pageId: string, page: DocumentData) {
  return !hasLegacyPageFields(page) && typeof page.title === 'string' && typeof page.slug === 'string'
    && (!Object.hasOwn(page, 'id') || page.id === pageId)
    && (!Object.hasOwn(page, 'body') || typeof page.body === 'string')
    && (!Object.hasOwn(page, 'blocks') || typeof page.blocks === 'string')
    && (!Object.hasOwn(page, 'aliases') || Array.isArray(page.aliases));
}

export class PageConflictError extends Error {
  constructor() {
    super('This page changed after you opened it. Copy any unsaved edits, then reload and review the latest version before saving.');
  }
}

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
      pending: hasUnpublishedDraft(snapshot, draft),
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

export function hasUnpublishedDraft(published: DocumentData | undefined, draft: DocumentData | undefined) {
  return Boolean(draft && (published?.status !== 'published'
    || JSON.stringify(getFields(draft)) !== JSON.stringify(getFields(published))));
}

function editorialVersion(page: DocumentData | undefined) {
  if (!page) return '';
  return JSON.stringify([getFields(page), page.status, page.aliases, page.revision]);
}

interface PageVersions {
  published: string;
  draft: string;
}

function workspaceVersions(workspace: Pick<PageWorkspace, 'published' | 'draft'>): PageVersions {
  return { published: editorialVersion(workspace.published.data()), draft: editorialVersion(workspace.draft.data()) };
}

function checkVersions(actual: PageVersions, expected: PageVersions) {
  if (actual.published !== expected.published || actual.draft !== expected.draft) throw new PageConflictError();
}

export async function loadCommittedPageWorkspace(database: Firestore, id: string, expected: PageVersions) {
  const workspace = await loadPageWorkspace(database, id);
  checkVersions(workspaceVersions(workspace), expected);
  return workspace;
}

export async function commitPage(database: Firestore, workspace: PageWorkspace, action: PageAction, input: PageFields) {
  const fields = action === 'unpublish' ? undefined : validatePage(input);
  const revision = crypto.randomUUID();

  return runTransaction(database, async (transaction): Promise<PageVersions> => {
    const [published, draft] = await Promise.all([
      transaction.get(workspace.published.ref),
      transaction.get(workspace.draft.ref),
    ]);
    const versions = workspaceVersions({ published, draft });
    checkVersions(versions, workspaceVersions(workspace));

    const previous = published.data();
    if (!fields) {
      if (previous?.status !== 'published') throw new Error('This page is already unpublished.');
      transaction.update(published.ref, { status: 'draft' });
      return { ...versions, published: editorialVersion({ ...previous, status: 'draft' }) };
    }

    // The encoded document preserves nested lists without hitting Firestore's map and array depth limit.
    const saved = { ...fields, blocks: JSON.stringify(fields.blocks), revision, updatedAt: serverTimestamp() };
    const draftVersion = editorialVersion({ ...draft.data(), ...saved });
    if (action === 'save') {
      transaction.set(draft.ref, saved, { merge: true });
      return { ...versions, draft: draftVersion };
    }

    await assertLegacySlugAvailable(database, fields.slug, workspace.id);
    const aliases = existingAliases(previous, fields.slug);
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
    if (media.some((snapshot) => snapshot.data()?.status !== 'published' || snapshot.data()?.selectable === false || !httpsMediaUrl(snapshot.data()?.url))) {
      throw new Error('Each image must exist in the published media library with a valid HTTPS URL before you publish this page.');
    }

    usedSlugs.forEach((claim) => {
      if (!claim.exists()) transaction.set(claim.ref, { pageId: workspace.id });
    });
    const publicPage = {
      id: workspace.id, title: fields.title, slug: fields.slug, aliases,
      blocks: saved.blocks, body: pagePlainText(fields.blocks), status: 'published',
    };
    if (previous && !canMigratePageStatus(workspace.id, previous)) {
      transaction.set(doc(database, 'page_publication_archives', workspace.id, 'versions', revision), previous);
    }
    transaction.set(published.ref, publicPage);
    transaction.set(draft.ref, saved, { merge: true });
    return { published: editorialVersion(publicPage), draft: draftVersion };
  });
}

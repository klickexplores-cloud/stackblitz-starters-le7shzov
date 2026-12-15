import {
  collection, doc, getDocFromServer, getDocsFromServer, query, runTransaction, serverTimestamp, snapshotEqual, where,
  type DocumentSnapshot, type Firestore,
} from 'firebase/firestore';
import { brandingImage, editableSettings, isPublishedDestination, siteSettings, storefrontRoutes, validateSettings } from '../lib/siteSettings';
import type { Category, InfoPage, SiteSettings } from '../types';

const publishedPath = 'site_settings/main';
const draftPath = 'site_settings_drafts/main';

export class SettingsConflict extends Error {
  constructor() { super('Website settings changed in another session. Reload the latest settings before saving.'); }
}

export interface SettingsWorkspace {
  published: DocumentSnapshot;
  draft: DocumentSnapshot;
  fields: SiteSettings;
}

export async function loadSettings(database: Firestore): Promise<SettingsWorkspace> {
  const [published, draft] = await Promise.all([
    getDocFromServer(doc(database, publishedPath)), getDocFromServer(doc(database, draftPath)),
  ]);
  return { published, draft, fields: draft.exists() ? editableSettings(draft.data().settings) : siteSettings(published.data()) };
}

async function resolveSettingsLinks(database: Firestore, settings: SiteSettings) {
  const links = [...settings.navigation, ...(settings.footer?.shopLinks ?? []), ...(settings.footer?.helpLinks ?? [])]
    .filter((item) => !item.hidden && !('dropdown' in item && item.dropdown) && !storefrontRoutes.some(({ href }) => href === item.href));
  if (!links.length) return [];
  const [pages, categories] = await Promise.all([
    getDocsFromServer(query(collection(database, 'pages'), where('status', '==', 'published'))),
    getDocsFromServer(query(collection(database, 'categories'), where('status', '==', 'published'))),
  ]);
  return [...new Set(links.map(({ href }) => href))].map((href) => {
    const slug = href.slice(href.startsWith('/collections/') ? 13 : 1);
    const linked = href.startsWith('/collections/')
      ? categories.docs.find((category) => category.data().visible === true && category.data().slug === slug)
      : pages.docs.find((page) => page.data().slug === slug)
        ?? pages.docs.find((page) => Array.isArray(page.data().aliases) && page.data().aliases.includes(slug));
    if (!linked) throw new Error('Review the link to ' + href + '. Select a published page or visible collection, or hide the link.');
    return { href, ref: linked.ref };
  });
}

export async function commitSettings(database: Firestore, opened: SettingsWorkspace, value: SiteSettings, publish: boolean) {
  const settings = publish ? validateSettings(value) : value;
  if (publish && settings.brandMedia && Object.hasOwn(settings.brandMedia, 'primary')) delete settings.logoUrl;

  const publishedRef = doc(database, publishedPath);
  const draftRef = doc(database, draftPath);
  const revision = crypto.randomUUID();
  const archiveRef = doc(database, 'site_settings_revisions', revision);
  const mediaIds = publish ? [...new Set(Object.values(settings.brandMedia ?? {}).filter(Boolean))] : [];
  const links = publish ? await resolveSettingsLinks(database, settings) : [];

  await runTransaction(database, async (transaction) => {
    const [published, draft, media, references] = await Promise.all([
      transaction.get(publishedRef), transaction.get(draftRef),
      Promise.all(mediaIds.map((id) => transaction.get(doc(database, 'media', id)))),
      Promise.all(links.map(({ ref }) => transaction.get(ref))),
    ]);
    if (!snapshotEqual(published, opened.published) || !snapshotEqual(draft, opened.draft)) throw new SettingsConflict();
    for (const asset of media) {
      if (asset.data()?.status !== 'published' || asset.data()?.selectable === false || !brandingImage(asset.data()?.url)) {
        throw new Error('Brand images must reference published HTTPS images. Review the image selections before publishing.');
      }
    }
    for (const [index, reference] of references.entries()) {
      const data = reference.data();
      const category = reference.ref.parent.id === 'categories';
      if (data?.status !== 'published' || !isPublishedDestination(links[index].href,
        category ? [] : [data as InfoPage], category ? [data as Category] : [])) {
        throw new Error('A linked page or collection changed. Review your links before publishing.');
      }
    }
    transaction.set(draftRef, { settings, revision, publishing: publish, updatedAt: serverTimestamp() });
    if (publish) {
      transaction.set(doc(archiveRef, 'footer', 'shop'), { links: settings.footer?.shopLinks ?? [], createdAt: serverTimestamp() });
      transaction.set(archiveRef, { previous: published.data() ?? null, fields: settings, createdAt: serverTimestamp() });
      transaction.set(publishedRef, { ...settings, status: 'published' });
    }
  });

  const current = await loadSettings(database);
  if (current.draft.data()?.revision !== revision) throw new SettingsConflict();
  return current;
}

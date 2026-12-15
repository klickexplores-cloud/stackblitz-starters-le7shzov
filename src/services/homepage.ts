import {
  collection, doc, getDocFromServer, getDocsFromServer, query, runTransaction, serverTimestamp, where,
  type DocumentData, type Firestore,
} from 'firebase/firestore';
import { canRenderHomepageSection, homepageLimit, homepageProducts, homepageReferences, readHomepageSection } from '../lib/homepageContent';
import { canUseHomepageMedia } from '../lib/homepageMedia';
import type { Category, HomepageSection, Product } from '../types';

type Records = Map<string, DocumentData>;
const draftPath = 'homepage_drafts/main';

function stable(value: unknown) {
  return JSON.stringify(value, (_, entry: unknown) => {
    if (!entry || Object.getPrototypeOf(entry) !== Object.prototype) return entry;
    const record = entry as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
  });
}

async function baseline(records: Records) {
  const entries = [...records.entries()].sort(([a], [b]) => a.localeCompare(b));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stable(entries)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class HomepageConflict extends Error {
  constructor() { super('The homepage changed after you opened it. Reload and review the latest version before saving.'); }
}

export interface HomepageWorkspace {
  records: Records;
  draft?: DocumentData;
  sections: HomepageSection[];
  published: HomepageSection[];
  stale: boolean;
  unsupported: string[];
}

async function loadRecords(database: Firestore) {
  const sections = await getDocsFromServer(collection(database, 'homepage_sections'));
  return new Map(sections.docs.map((snapshot) => [snapshot.id, snapshot.data()]));
}

export async function loadHomepage(database: Firestore, fromPublished = false, expectedRevision?: string): Promise<HomepageWorkspace> {
  const [records, snapshot] = await Promise.all([loadRecords(database), getDocFromServer(doc(database, draftPath))]);
  const draft = snapshot.data();
  if (expectedRevision && draft?.revision !== expectedRevision) throw new HomepageConflict();
  const existing = [...records.entries()].filter(([, value]) => value.status !== 'draft')
    .sort(([, a], [, b]) => (Number(a.order) || 0) - (Number(b.order) || 0));
  const published = existing.flatMap(([id, value]) => readHomepageSection({ ...value, id }) ?? []);
  return { records, draft, published, sections: !fromPublished && Array.isArray(draft?.sections) ? draft.sections : published,
    stale: !fromPublished && Array.isArray(draft?.sections) && draft.baseline !== await baseline(records),
    unsupported: existing.filter(([id, value]) => !readHomepageSection({ ...value, id })).map(([id]) => id) };
}

export async function commitHomepage(database: Firestore, opened: HomepageWorkspace, sections: HomepageSection[], publish: boolean) {
  if (opened.stale) throw new HomepageConflict();
  if (sections.length > homepageLimit) throw new Error(`Use up to ${homepageLimit} homepage sections.`);
  if (new Set(sections.map(({ id }) => id)).size !== sections.length) throw new Error('Homepage section IDs must be unique.');
  const revision = crypto.randomUUID();
  const current = await loadRecords(database);
  const currentBaseline = await baseline(current);
  if (currentBaseline !== await baseline(opened.records)) throw new HomepageConflict();
  const ordered = sections.map((section, order) => ({ ...section, order }));
  const published = publish ? ordered.filter(({ status }) => status === 'published').map((section) => {
    const value = readHomepageSection(section, true);
    if (!value) throw new Error('Review the unsupported section type before publishing.');
    return value;
  }) : [];
  if (publish && opened.unsupported.length) throw new Error('Review unsupported legacy section types before publishing.');
  if (publish && !published.some(({ visible }) => visible)) throw new Error('Keep at least one visible published section.');
  const toWrite = new Map(published.map((section) => [section.id, section]));
  const affected = new Set([
    ...[...current].flatMap(([id, section]) => section.status === 'published' ? [id] : []),
    ...published.map(({ id }) => id),
  ]);
  const previous = new Map<string, DocumentData>();
  const changes = new Map<string, DocumentData>();
  if (publish) {
    for (const id of affected) {
      const before = current.get(id);
      const after = toWrite.get(id);
      if (after && stable(before) !== stable(after)) {
        changes.set(id, after);
        if (before) previous.set(id, before);
      } else if (!after && before?.status === 'published') {
        changes.set(id, { ...before, status: 'draft' });
      }
    }
  }
  const next = new Map(current);
  if (publish) changes.forEach((value, id) => next.set(id, value));
  const nextBaseline = publish ? await baseline(next) : currentBaseline;
  const references = new Map<string, 'media' | 'categories' | 'products'>();
  for (const section of published) {
    const refs = homepageReferences(section);
    for (const group of ['media', 'categories', 'products'] as const) {
      for (const id of refs[group] ?? []) references.set(`${group}/${id}`, group);
    }
  }
  const draftRef = doc(database, draftPath);

  try {
    await runTransaction(database, async (transaction) => {
      const [draft, previousReads, linked] = await Promise.all([
        transaction.get(draftRef),
        publish ? Promise.all([...affected].map((id) => transaction.get(doc(database, 'homepage_sections', id)))) : [],
        Promise.all([...references.keys()].map((path) => transaction.get(doc(database, path)))),
      ]);
      if (stable(draft.data()) !== stable(opened.draft)
        || previousReads.some((snapshot) => stable(snapshot.data()) !== stable(current.get(snapshot.id)))) throw new HomepageConflict();
      const categories: Category[] = [];
      const products = new Map<string, Product>();
      const images = new Set<string>();
      for (const snapshot of linked) {
        const value = snapshot.data();
        const group = references.get(snapshot.ref.path);
        if (value?.status !== 'published' || (group === 'categories' && value.visible !== true)
          || (group === 'media' && (value.selectable === false || !canUseHomepageMedia(snapshot.id, value.url)))) {
          throw new Error(`Review ${snapshot.ref.path}. Choose a published reference with valid content. Images need HTTPS or approved starter artwork.`);
        }
        if (group === 'products') products.set(snapshot.id, { ...value, id: snapshot.id } as Product);
        if (group === 'categories') categories.push({ ...value, id: snapshot.id } as Category);
        if (group === 'media') images.add(snapshot.id);
      }
      const renderable = () => published.some((section) =>
        canRenderHomepageSection(section, [...products.values()], categories, (id) => images.has(id)));
      if (publish && !renderable()) {
        const dynamicRows = published.filter((section) =>
          section.visible && section.type === 'product_row' && section.config.source !== 'manual');
        if (dynamicRows.length) {
          // The web SDK cannot query in a transaction. Re-read matching witnesses in the
          // transaction so withdrawing the last eligible product prevents this commit.
          const catalogue = await getDocsFromServer(query(collection(database, 'products'), where('status', '==', 'published')));
          const candidates = catalogue.docs.map((item) => ({ ...item.data(), id: item.id } as Product));
          const witnesses = new Set(dynamicRows.flatMap((row) => homepageProducts(row.config, candidates, categories).map(({ id }) => id)));
          const confirmed = await Promise.all([...witnesses].map((id) => transaction.get(doc(database, 'products', id))));
          for (const snapshot of confirmed) {
            if (snapshot.data()?.status === 'published') products.set(snapshot.id, { ...snapshot.data(), id: snapshot.id } as Product);
          }
        }
        if (!renderable()) throw new Error('Keep at least one visible section with content visitors can see. Check product and category availability.');
      }
      const archived = Object.fromEntries(previous);
      if (previous.size) transaction.set(doc(database, 'homepage_archives', revision), { sections: archived, createdAt: serverTimestamp() });
      for (const [id, value] of changes) {
        const ref = doc(database, 'homepage_sections', id);
        if (value.status === 'draft') transaction.update(ref, { status: 'draft' });
        else transaction.set(ref, value);
      }
      transaction.set(draftRef, { sections: ordered, revision, baseline: nextBaseline, updatedAt: serverTimestamp() });
    });
  } catch (failure) {
    if (failure instanceof HomepageConflict) throw failure;
    // A concurrent commit can invalidate archive rules before the SDK retries its transaction.
    const latest = await getDocFromServer(draftRef).then((snapshot) => snapshot.data(), () => opened.draft);
    if (stable(latest) !== stable(opened.draft)) throw new HomepageConflict();
    throw failure;
  }
  return revision;
}

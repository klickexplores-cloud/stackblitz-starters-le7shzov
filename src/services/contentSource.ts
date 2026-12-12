import {
  collection, disableNetwork, enableNetwork, onSnapshot, query, where,
  type DocumentData, type FirestoreError, type Query, type QuerySnapshot, type SnapshotMetadata, type Unsubscribe,
} from 'firebase/firestore';
import { db, firebaseRequested } from '../lib/firebase';
import { demoState } from '../data/demoSeed';
import { defaultSettings } from '../data/defaultSettings';
import type { Category, ContentState, HomepageSection, InfoPage, Media, Product, SiteSettings } from '../types';

export const contentKeys = ['settings', 'categories', 'products', 'sections', 'media', 'pages'] as const;
export type ContentKey = typeof contentKeys[number];
export type ReadStatus = 'loading' | 'success' | 'error';
export type ReadStates = Record<ContentKey, ReadStatus>;

export function readStates(status: ReadStatus): ReadStates {
  return { settings: status, categories: status, products: status, sections: status, media: status, pages: status };
}

export const contentMode = firebaseRequested ? 'firestore' : 'demo';
const withId = <T,>(d: { id: string; data(): DocumentData }) => ({ ...d.data(), id: d.id }) as T;
const readTimeoutMs = 12_000;

export async function reconnectContent() {
  if (!db) return;
  await disableNetwork(db);
  await enableNetwork(db);
}

export function subscribeToContent(update: (key: ContentKey, state: ReadStatus, patch?: Partial<ContentState>) => void): Unsubscribe {
  const database = db;
  if (!database) {
    for (const key of contentKeys) {
      update(key, firebaseRequested ? 'error' : 'success', firebaseRequested ? undefined : { [key]: demoState[key] });
    }
    return () => {};
  }

  const cleanups: Unsubscribe[] = [];
  function watch<S extends { metadata: SnapshotMetadata }>(
    key: ContentKey,
    listen: (next: (snapshot: S) => void, fail: (error: FirestoreError) => void) => Unsubscribe,
    convert: (snapshot: S) => Partial<ContentState>,
  ) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function waitForServer() {
      if (timer !== undefined) return;
      update(key, 'loading');
      timer = setTimeout(() => update(key, 'error'), readTimeoutMs);
    }
    function clearWait() {
      clearTimeout(timer);
      timer = undefined;
    }

    waitForServer();
    const unsubscribe = listen((snapshot) => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
        waitForServer();
        return;
      }
      clearWait();
      update(key, 'success', convert(snapshot));
    }, (error) => {
      clearWait();
      console.error(`Firestore storefront read failed for ${key}: ${error.code}`);
      update(key, 'error');
    });
    cleanups.push(() => { clearWait(); unsubscribe(); });
  }

  function watchCollection<T>(key: ContentKey, source: Query, convert: (records: T[]) => Partial<ContentState>) {
    watch<QuerySnapshot>(key, (next, fail) => onSnapshot(source, { includeMetadataChanges: true }, next, fail),
      (snapshot) => convert(snapshot.docs.map(withId<T>)));
  }

  const published = (path: string) => query(collection(database, path), where('status', '==', 'published'));
  // A filtered collection read returns an empty result when main is missing or a draft.
  watchCollection<Partial<SiteSettings> & { id: string }>('settings', published('site_settings'), (records) => ({
    settings: { ...defaultSettings, ...records.find((record) => record.id === 'main') },
  }));
  watchCollection<Category>('categories', published('categories'), (categories) => ({ categories: categories.sort((a, b) => a.order - b.order) }));
  watchCollection<Product>('products', published('products'), (products) => ({ products }));
  watchCollection<HomepageSection>('sections', published('homepage_sections'), (sections) => ({ sections: sections.sort((a, b) => a.order - b.order) }));
  watchCollection<Media>('media', published('media'), (media) => ({ media: Object.fromEntries(media.map((item) => [item.id, item])) }));
  watchCollection<InfoPage>('pages', published('pages'), (pages) => ({ pages }));
  return () => cleanups.forEach((cleanup) => cleanup());
}

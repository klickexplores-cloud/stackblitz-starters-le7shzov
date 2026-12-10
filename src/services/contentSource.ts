import { collection, doc, onSnapshot, query, where, type DocumentData, type Unsubscribe } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { demoState } from '../data/demoSeed';
import { defaultSettings } from '../data/defaultSettings';
import type { Category, ContentState, HomepageSection, InfoPage, Media, Product, SiteSettings } from '../types';

export type ContentPatch = Partial<ContentState>;
export interface ContentSource {
  mode: 'firestore' | 'demo';
  /** Calls onChange whenever any source data changes. Returns an unsubscribe function. */
  subscribe(onChange: (patch: ContentPatch) => void): () => void;
}

const withId = <T,>(d: { id: string; data(): DocumentData }) => ({ ...(d.data() as object), id: d.id }) as T;

/**
 * Real-time Firestore source. Every admin change (product, price, image, banner, setting)
 * arrives here via onSnapshot and re-renders the storefront with no redeploy.
 * Public reads only ever request `published` content; Firestore rules enforce the same server-side.
 */
const firestoreSource: ContentSource = {
  mode: 'firestore',
  subscribe(onChange) {
    const d = db!;
    const subs: Unsubscribe[] = [];
    const loaded = new Set<string>();
    const KEYS = ['settings', 'categories', 'products', 'sections', 'media', 'pages'];
    const mark = (k: string, patch: ContentPatch) => {
      loaded.add(k);
      onChange({ ...patch, ready: loaded.size >= KEYS.length });
    };
    const fail = (k: string) => (e: Error) => {
      console.error(`[content] ${k} listener failed:`, e);
      mark(k, {}); // never leave the UI stuck on a loading state
    };

    subs.push(onSnapshot(doc(d, 'site_settings', 'main'),
      (s) => mark('settings', s.exists() ? { settings: { ...defaultSettings, ...(s.data() as Partial<SiteSettings>) } } : {}), fail('settings')));
    subs.push(onSnapshot(collection(d, 'categories'),
      (s) => mark('categories', { categories: s.docs.map((x) => withId<Category>(x)).sort((a, b) => a.order - b.order) }), fail('categories')));
    subs.push(onSnapshot(query(collection(d, 'products'), where('status', '==', 'published')),
      (s) => mark('products', { products: s.docs.map((x) => withId<Product>(x)) }), fail('products')));
    subs.push(onSnapshot(query(collection(d, 'homepage_sections'), where('status', '==', 'published')),
      (s) => mark('sections', { sections: s.docs.map((x) => withId<HomepageSection>(x)).sort((a, b) => a.order - b.order) }), fail('sections')));
    subs.push(onSnapshot(collection(d, 'media'), (s) => {
      const media: Record<string, Media> = {};
      s.docs.forEach((x) => { media[x.id] = withId<Media>(x); });
      mark('media', { media });
    }, fail('media')));
    subs.push(onSnapshot(query(collection(d, 'pages'), where('status', '==', 'published')),
      (s) => mark('pages', { pages: s.docs.map((x) => withId<InfoPage>(x)) }), fail('pages')));

    return () => subs.forEach((u) => u());
  },
};

/** Demo source: one-shot, in-memory. Only used when Firebase env vars are absent. */
const demoSource: ContentSource = {
  mode: 'demo',
  subscribe(onChange) {
    onChange(demoState);
    return () => {};
  },
};

export const contentSource: ContentSource = isFirebaseConfigured ? firestoreSource : demoSource;

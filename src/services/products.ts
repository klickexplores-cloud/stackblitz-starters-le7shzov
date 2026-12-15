import {
  collection, doc, getDocFromServer, getDocsFromServer, limit, orderBy, query, runTransaction,
  serverTimestamp, startAfter, where, type DocumentData, type DocumentSnapshot, type Firestore, type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { Media } from '../types';
import { mediaSelectable } from '../lib/media';
import { emptyProduct, productFields, productSlugClaim, validateProduct, type ProductFields } from '../lib/productContent';

export type ProductAction = 'save' | 'publish' | 'unpublish' | 'archive' | 'restore';
export interface ProductWorkspace {
  id: string;
  product: DocumentSnapshot<DocumentData>;
  draft: DocumentSnapshot<DocumentData>;
  fields: ProductFields;
}
export type ProductStatus = 'Published' | 'Draft' | 'Archived';

function productStatus(product?: DocumentData, draft?: DocumentData): ProductStatus {
  if (product?.status === 'archived' || (!product && draft?.archived === true)) return 'Archived';
  return product?.status === 'published' ? 'Published' : 'Draft';
}

function workspace(id: string, product: ProductWorkspace['product'], draft: ProductWorkspace['draft']): ProductWorkspace {
  return { id, product, draft, fields: productFields(draft.data()?.fields ?? product.data() ?? emptyProduct) };
}

export function workspaceStatus(current: ProductWorkspace) {
  return productStatus(current.product.data(), current.draft.data());
}

export class ProductConflict extends Error {
  constructor() {
    super('Another administrator changed this product. Copy your unsaved edits, then reload and review their changes.');
  }
}

export class ProductPublicationPending extends Error {
  constructor(cause: unknown) {
    super(`Draft saved. Publication was not confirmed. Reload before retrying. ${cause instanceof Error ? cause.message : ''}`);
  }
}

export async function loadProduct(database: Firestore, id: string, expectedRevision?: string) {
  const [product, draft] = await Promise.all([
    getDocFromServer(doc(database, 'products', id)),
    getDocFromServer(doc(database, 'product_drafts', id)),
  ]);
  if (expectedRevision && draft.data()?.revision !== expectedRevision) throw new ProductConflict();
  return workspace(id, product, draft);
}

export async function loadProductAfterAction(database: Firestore, opened: ProductWorkspace, action: ProductAction, revision: string) {
  if (!opened.product.exists() || action === 'save' || action === 'publish') {
    return loadProduct(database, opened.id, revision);
  }
  const result = await loadProduct(database, opened.id);
  const expected = { ...opened.product.data(), status: statusAfter(action, workspaceStatus(opened)) };
  if (version(result.product.data()) !== version(expected) || version(result.draft.data()) !== version(opened.draft.data())) {
    throw new ProductConflict();
  }
  return result;
}

export async function listProducts(database: Firestore) {
  const [products, drafts] = await Promise.all([
    getDocsFromServer(collection(database, 'products')),
    getDocsFromServer(collection(database, 'product_drafts')),
  ]);
  const live = new Map(products.docs.map((record) => [record.id, record.data()]));
  const saved = new Map(drafts.docs.map((record) => [record.id, record.data()]));
  return [...new Set([...live.keys(), ...saved.keys()])].map((id) => {
    const published = live.get(id);
    const draft = saved.get(id);
    return {
      id, status: productStatus(published, draft),
      fields: productFields(draft?.fields ?? published),
      versions: [version(published), version(draft)],
      liveFields: published?.status === 'published' ? productFields(published) : undefined,
    };
  }).sort((a, b) => a.fields.name.localeCompare(b.fields.name));
}

export async function commitListedProduct(database: Firestore, row: Awaited<ReturnType<typeof listProducts>>[number],
  action: 'unpublish' | 'archive' | 'restore') {
  const current = await loadProduct(database, row.id);
  if (version(current.product.data()) !== row.versions[0] || version(current.draft.data()) !== row.versions[1]) throw new ProductConflict();
  return commitProduct(database, current, action, current.fields);
}

export async function loadStockHistory(database: Firestore, id: string, cursor?: QueryDocumentSnapshot) {
  const source = collection(database, 'products', id, 'stock_adjustments');
  const sorted = query(source, orderBy('at', 'desc'), limit(31));
  const records = await getDocsFromServer(cursor ? query(sorted, startAfter(cursor)) : sorted);
  const rows = records.docs.slice(0, 30).map((record) => {
    const data = record.data();
    return {
      id: record.id, actor: String(data.actor), at: data.at.toDate() as Date, reason: String(data.reason),
      before: productFields(data.before), after: productFields(data.after),
    };
  });
  return { rows, next: records.size > 30 ? records.docs[29] : undefined };
}

function version(value: unknown) {
  return JSON.stringify(value, (_, entry: unknown) => {
    if (!entry || Object.getPrototypeOf(entry) !== Object.prototype) return entry;
    const record = entry as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
  });
}

export function stockSnapshot(value: DocumentData | undefined) {
  return { sizes: value?.sizes ?? [], variantStock: value?.variantStock ?? [] };
}

export function hasInventoryChange(previous: DocumentData | undefined, fields: ProductFields) {
  return version(stockSnapshot(previous)) !== version(stockSnapshot(productFields(fields)));
}

function statusAfter(action: ProductAction, status: ProductStatus) {
  if (action === 'archive' && status !== 'Archived') return 'archived';
  if ((action === 'restore' && status === 'Archived') || (action === 'unpublish' && status === 'Published')) return 'draft';
  throw new Error('This action is unavailable for the current product status.');
}

async function assertSlugAvailable(database: Firestore, slug: string, id: string) {
  const records = await getDocsFromServer(query(collection(database, 'products'), where('slug', '==', slug)));
  if (records.docs.some((record) => record.id !== id)) throw new Error('That URL is assigned to another product.');
}

export async function commitProduct(database: Firestore, opened: ProductWorkspace, action: ProductAction, input: ProductFields, adjustment?: { actor: string; reason: string }) {
  const oldSlug = opened.product.data()?.slug;
  const fields = action === 'save' || action === 'publish'
    ? validateProduct(input, action === 'publish', typeof oldSlug === 'string' ? oldSlug : undefined)
    : undefined;
  if (fields && !opened.product.exists() && fields.createdAt === undefined) fields.createdAt = Date.now();
  const revision = crypto.randomUUID();
  if (action === 'publish' && fields) {
    await assertSlugAvailable(database, fields.slug, opened.id);
    if (hasInventoryChange(opened.product.data(), fields) && (!adjustment?.actor || !adjustment.reason.trim()
      || adjustment.reason.trim().length > 300)) throw new Error('Enter a reason for the inventory adjustment.');
    const saved = opened.draft.data();
    if (!saved || hasInventoryChange(saved.fields, fields) || version(saved.fields?.specs ?? []) !== version(fields.specs)) {
      // Validate changed stock in its private draft write before the publication transaction.
      const stage = await commitProduct(database, opened, 'save', fields, adjustment);
      try {
        const staged = await loadProduct(database, opened.id, stage);
        if (version(staged.product.data()) !== version(opened.product.data())) throw new ProductConflict();
        return await commitProduct(database, staged, 'publish', fields, adjustment);
      } catch (failure) {
        if (failure instanceof ProductConflict) throw failure;
        throw new ProductPublicationPending(failure);
      }
    }
  }

  await runTransaction(database, async (transaction) => {
    const [product, draft] = await Promise.all([transaction.get(opened.product.ref), transaction.get(opened.draft.ref)]);
    if (version(product.data()) !== version(opened.product.data()) || version(draft.data()) !== version(opened.draft.data())) throw new ProductConflict();
    const current = workspace(opened.id, product, draft);
    const previous = product.data();
    const status = workspaceStatus(current);
    if (!fields) {
      if (!product.exists() && !draft.exists()) throw new Error('Save a draft before changing its status.');
      const nextStatus = statusAfter(action, status);
      if (product.exists()) transaction.update(product.ref, { status: nextStatus });
      else transaction.update(draft.ref, { archived: nextStatus === 'archived', revision, updatedAt: serverTimestamp() });
      return;
    }

    if (status === 'Archived') throw new Error('Restore the product before editing or publishing it.');
    if (action === 'publish') {
      const mediaIds = new Set([...fields.imageIds, ...(fields.seo?.ogImageId ? [fields.seo.ogImageId] : [])]);
      const claimRef = doc(database, 'product_slug_claims', productSlugClaim(fields.slug));
      const archiveRef = doc(database, 'product_legacy', opened.id);
      const [claim, category, archive, images, hold] = await Promise.all([
        transaction.get(claimRef),
        transaction.get(doc(database, 'categories', fields.categoryId)),
        transaction.get(archiveRef),
        Promise.all([...mediaIds].map((id) => transaction.get(doc(database, 'media', id)))),
        transaction.get(doc(database, 'checkout_stock', opened.id)),
      ]);
      if (claim.exists() && claim.data().productId !== opened.id) throw new Error('That URL is assigned to another product.');
      if (category.data()?.status !== 'published' || category.data()?.rule) throw new Error('Choose a published product category. Smart collections use the merchandising settings.');
      if (images.some((image) => image.data()?.status !== 'published' || !mediaSelectable(image.data()))) {
        throw new Error('Choose valid published images from the existing media library.');
      }
      const before = stockSnapshot(previous);
      const after = stockSnapshot(fields);
      if (hold.data()?.count > 0 && (version(before) !== version(after)
        || version(previous?.colours ?? []) !== version(fields.colours))) {
        throw new Error('This product has active checkout reservations. Wait for payment or expiry before publishing stock or colour changes.');
      }
      if (version(before) !== version(after)) {
        const reason = adjustment?.reason.trim();
        if (!adjustment?.actor || !reason || reason.length > 300) throw new Error('Enter a reason for the inventory adjustment.');
        transaction.set(doc(product.ref, 'stock_adjustments', revision), {
          before, after, reason, actor: adjustment.actor, at: serverTimestamp(),
        });
      }
      if (previous && !claim.exists() && !archive.exists()) transaction.set(archiveRef, previous);
      if (!claim.exists()) transaction.set(claimRef, { productId: opened.id });
      transaction.set(product.ref, { ...fields, id: opened.id, status: 'published' });
    }
    if (action === 'save' && fields.variantStock?.length
      && version(draft.data()?.fields?.variantStock) !== version(fields.variantStock)) {
      transaction.set(doc(database, 'product_variant_drafts', opened.id), { rows: fields.variantStock });
    }
    transaction.set(draft.ref, { fields, archived: false, revision, updatedAt: serverTimestamp(),
      stockReason: action === 'save' ? adjustment?.reason.trim().slice(0, 300) ?? '' : '',
    }, { merge: true });
  });
  return revision;
}

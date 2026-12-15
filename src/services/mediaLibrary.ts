import { auth, firebaseRequested } from '../lib/firebase';
import { normalizeManagedRecord } from '../lib/mediaRecords';

export type CropRatio = 'original' | 'square' | 'portrait' | 'landscape';
export interface ImageFrame { ratio: CropRatio; x: number; y: number }
export interface MediaDetails {
  name: string;
  alt: string;
  folder: string;
  crop: { desktop: ImageFrame; mobile: ImageFrame };
}
interface AssetDetails {
  width: number;
  height: number;
  bytes: number;
  format: string;
}
export interface LibraryItem extends MediaDetails {
  id: string;
  status: 'draft' | 'replacement' | 'published' | 'deletion-requested' | 'needs-review';
  revision: number;
  pending?: AssetDetails | null;
  active?: AssetDetails;
  rollback?: { until: number } | null;
  approval?: boolean;
  needsReview?: boolean;
  updatedAt?: number;
}
export interface LibraryResult { items: LibraryItem[]; cursor: string; privateUploads: boolean }

export const mediaLimit = 5_000_000;
export const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
export const imageRatios = { original: 'Original', square: '1:1', portrait: '4:5', landscape: '3:2' } as const;
export const defaultFrames: MediaDetails['crop'] = {
  mobile: { ratio: 'original', x: 50, y: 50 },
  desktop: { ratio: 'original', x: 50, y: 50 },
};
const root = import.meta.env.VITE_MEDIA_WORKER_URL?.trim();
const workerUrl = (() => {
  if (!root) return;
  try {
    const url = new URL(root);
    const local = firebaseRequested && import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true' && url.hostname === '127.0.0.1';
    if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) return;
    return url.href.replace(/\/$/, '');
  } catch { return; }
})();
export const mediaServiceConfigured = !!workerUrl;

async function credentials() {
  if (!workerUrl || !auth?.currentUser) throw new Error('The signed media service is not configured or your session has ended.');
  return { url: workerUrl, token: await auth.currentUser.getIdToken() };
}

export class MediaRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
async function mediaRequest(path: string, body?: object) {
  const { url, token } = await credentials();
  const response = await fetch(url + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', cache: 'no-store',
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new MediaRequestError(typeof result?.error === 'string' ? result.error : 'The media service could not complete this action.', response.status);
  }
  return response;
}

export async function listManagedMedia(cursor = ''): Promise<LibraryResult> {
  const data = await (await mediaRequest('/library' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''))).json();
  if (!Array.isArray(data?.items)) throw new Error('The media service returned an invalid library page.');
  return {
    items: data.items.map(normalizeManagedRecord).filter((item: LibraryItem | undefined) => item !== undefined),
    cursor: typeof data.cursor === 'string' ? data.cursor : '', privateUploads: data.privateUploads === true,
  };
}
export async function previewManagedMedia(id: string) {
  return (await mediaRequest('/preview/' + encodeURIComponent(id))).blob();
}
export async function downloadMediaInventory() {
  const data = await (await mediaRequest('/inventory')).json();
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'klick-media-dry-run.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function payload(details: MediaDetails) {
  return { name: details.name, alt: details.alt, folder: details.folder, crop: details.crop };
}

type Action = 'edit' | 'publish' | 'rollback' | 'delete-request' | 'cancel-deletion';
export async function changeManagedMedia(action: Action, item: Pick<LibraryItem, 'id' | 'revision'>, details?: MediaDetails): Promise<LibraryItem> {
  const data = await (await mediaRequest('/' + action + '/' + encodeURIComponent(item.id), { ...(details ? payload(details) : {}), revision: item.revision })).json();
  const record = normalizeManagedRecord(data);
  if (!record) throw new Error('Refresh the library to load the saved image.');
  return record;
}

export async function uploadManagedMedia(file: File, details: MediaDetails, progress: (value: number | null) => void,
  replacement?: { id: string; revision: number }): Promise<LibraryItem> {
  if (!imageTypes.includes(file.type) || file.size < 16 || file.size > mediaLimit) {
    throw new Error('Choose a JPEG, PNG, or WebP image up to 5 MB.');
  }
  const grant = await (await mediaRequest('/grant', { ...payload(details), ...replacement, bytes: file.size, mime: file.type })).json();
  const { url, token } = await credentials();
  return new Promise((resolve, reject) => {
    const upload = new XMLHttpRequest();
    upload.open('PUT', url + '/upload/' + encodeURIComponent(grant.grant));
    upload.responseType = 'json';
    upload.timeout = 60_000;
    upload.setRequestHeader('Authorization', 'Bearer ' + token);
    upload.setRequestHeader('Content-Type', file.type);
    upload.upload.addEventListener('progress', (event) => { if (event.lengthComputable) progress(event.loaded / event.total); });
    upload.upload.addEventListener('load', () => progress(null));
    upload.onload = () => {
      const record = upload.status === 201 ? normalizeManagedRecord(upload.response) : undefined;
      if (record) resolve(record);
      else reject(new MediaRequestError(upload.response?.error ?? 'The upload could not be verified. Refresh before retrying.', upload.status));
    };
    upload.onerror = upload.ontimeout = upload.onabort = () => reject(new Error('The upload was interrupted. Refresh before retrying.'));
    upload.send(file);
  });
}

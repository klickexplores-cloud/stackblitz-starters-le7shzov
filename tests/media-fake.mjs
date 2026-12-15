import { MediaError, MediaFirestore } from '../media-worker/firebase.mjs';
import { verifyAsset, validateImage } from '../media-worker/cloudinary.mjs';

// Synthetic 1×1 still PNG. The fake keeps media entirely in the local process.
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJ1cAAAAASUVORK5CYII=', 'base64');

export class FakeCloudinary {
  cloud = 'klick-review';
  assets = new Map();
  blobs = new Map();
  uploads = 0;
  fail = false;
  reshape;
  assetId(key, type) { return 'fixtures/' + (type === 'authenticated' ? 'drafts/' : 'published/') + key; }
  checked(...args) { return verifyAsset(...args); }
  publicUrl(asset) { return 'https://res.cloudinary.com/' + this.cloud + '/image/upload/' + this.path(asset); }
  path(asset) { return 'v' + asset.version + '/' + asset.publicId + '.' + asset.format; }
  async lookup(id, type) { return this.assets.get(type + ':' + id) ?? null; }
  async upload(id, type, bytes, format) {
    this.uploads++;
    if (this.fail) throw new MediaError(502, 'Synthetic provider failure.');
    const key = type + ':' + id;
    if (this.assets.has(key)) throw new MediaError(409, 'Asset ID already exists.');
    const result = {
      public_id: id, asset_id: crypto.randomUUID(), type, resource_type: 'image',
      format: validateImage(bytes), version: 1, bytes: bytes.length, width: 1, height: 1, ...this.reshape,
    };
    this.assets.set(key, result);
    this.blobs.set(key, bytes);
    return this.checked(result, id, type, { format, bytes: bytes.length });
  }
  async confirmPublic(asset) {
    if (!await this.lookup(asset.publicId, 'upload')) throw new MediaError(502, 'Synthetic delivery failure.');
  }
  async privateImage(asset) {
    const bytes = this.blobs.get('authenticated:' + asset.publicId);
    if (!bytes) throw new MediaError(404, 'Fake image missing.');
    return new Response(bytes, { headers: { 'Content-Type': 'image/png' } });
  }
}

export class FakeMediaDatabase {
  records = new Map();
  roles = new Map([['administrator', true], ['other-admin', true]]);
  serial = 0;
  async administrator(token) {
    if (!token) throw new MediaError(401, 'Sign in.');
    if (!this.roles.get(token)) throw new MediaError(403, 'Administrator required.');
    return token;
  }
  async get(path) {
    const current = this.records.get(path);
    return current ? structuredClone(current) : null;
  }
  async list(path, token, { cursor = '', limit = 48 } = {}) {
    await this.administrator(token);
    const all = Array.from(this.records.values()).filter((entry) => entry.path.split('/').slice(0, -1).join('/') === path);
    const index = Number(cursor) || 0;
    return { records: structuredClone(all.slice(index, index + limit)), cursor: index + limit < all.length ? String(index + limit) : '' };
  }
  async pageVersions(token, limit) {
    await this.administrator(token);
    return [...this.records.values()].filter(({ path }) => path.startsWith('page_publication_archives/')).slice(0, limit);
  }
  async commit(writes) {
    for (const { path, previous } of writes) {
      if (previous?.updateTime !== this.records.get(path)?.updateTime) throw new MediaError(409, 'Media revision changed.');
    }
    for (const { path, data } of writes) this.seed(path, data);
  }
  seed(path, data) {
    this.records.set(path, { path, id: path.split('/').at(-1), updateTime: String(++this.serial), data: structuredClone(data) });
  }
}


export function stagingStore(env) {
  const store = new MediaFirestore(env, (input, init) => {
    const url = new URL(input);
    const ports = { 'identitytoolkit.googleapis.com': 9199, 'firestore.googleapis.com': 8181 };
    const port = ports[url.hostname];
    if (!port || !env.FIREBASE_PROJECT_ID.startsWith('demo-')) throw new Error('Unexpected emulator endpoint.');
    const authPrefix = url.hostname === 'identitytoolkit.googleapis.com' ? '/identitytoolkit.googleapis.com' : '';
    return fetch('http://127.0.0.1:' + port + authPrefix + url.pathname + url.search, init);
  });
  // Firebase's Auth emulator deliberately returns an unsigned JWT. Acceptance of
  // that format lives strictly in this loopback test adapter.
  store.administrator = async (token) => {
    if (!token || !env.FIREBASE_PROJECT_ID.startsWith('demo-')) throw new MediaError(401, 'Sign in.');
    const response = await store.request('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=demo-key', null, 'POST', { idToken: token });
    if (!response.ok) throw new MediaError(401, 'Sign in.');
    const uid = (await response.json()).users?.[0]?.localId;
    const role = uid ? await store.get('administrators/' + uid, token) : null;
    if (role?.data.role !== true) throw new MediaError(403, 'Administrator required.');
    return uid;
  };
  return store;
}

import { MediaError } from './firebase.mjs';
import { formats, maxBytes, validateImage } from './cloudinary.mjs';

const idPattern = /^(?!__|\.{1,2}$)[a-zA-Z0-9._~-]{1,150}$/;
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const fileLifetime = 5 * 60_000;
const rollbackLifetime = 7 * 86_400_000;
const manifest = (id) => 'media_library/' + id;
const grantPath = (id) => 'media_upload_grants/' + id;
const publicPath = (id) => 'media/' + id;
const audit = (id, action, actor, now, data = {}) => ({
  path: 'media_history/' + crypto.randomUUID(), data: { id, action, actor, at: now, ...data },
});
const put = (path, data, previous) => ({ path, data, previous });

export async function readBody(request, max) {
  const stated = request.headers.get('Content-Length');
  if (stated !== null && (!/^\d+$/.test(stated) || Number(stated) > max)) {
    throw new MediaError(413, 'The request is larger than the permitted size.');
  }
  if (!request.body) throw new MediaError(400, 'The request body is missing.');
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > max) {
        void reader.cancel().catch(() => {});
        throw new MediaError(413, 'The request is larger than the permitted size.');
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

const compact = (text, max) => typeof text === 'string' && text.length <= max && !/[\u0000-\u001f\u007f]/.test(text)
  ? text.trim() : null;
const ratios = ['original', 'square', 'portrait', 'landscape'];
function cropFields(value) {
  const result = {};
  for (const viewport of ['mobile', 'desktop']) {
    const crop = value?.[viewport];
    if (!crop || !ratios.includes(crop.ratio) || ![crop.x, crop.y].every((point) => Number.isInteger(point) && point >= 0 && point <= 100)) {
      throw new MediaError(422, 'Choose a supported aspect ratio and focal point.');
    }
    result[viewport] = { ratio: crop.ratio, x: crop.x, y: crop.y };
  }
  return result;
}

const defaultCrop = {
  desktop: { ratio: 'original', x: 50, y: 50 },
  mobile: { ratio: 'original', x: 50, y: 50 },
};

function details(input) {
  const name = compact(input.name, 100);
  const alt = compact(input.alt, 180);
  const folder = compact(input.folder, 60);
  if (!name || alt === null || folder === null || folder && !/^[\p{L}\p{N} _-]+$/u.test(folder)) {
    throw new MediaError(422, 'Enter a valid image name, alt text and folder.');
  }
  return { name, alt, folder, crop: cropFields(input.crop ?? defaultCrop) };
}

function approvedPublic(record, asset, provider, version, selectable = true) {
  const fields = details(record);
  return {
    managed: true, status: 'published', selectable, url: provider.publicUrl(asset), ...fields, version,
    width: asset.width, height: asset.height, bytes: asset.bytes, format: asset.format,
  };
}

function hasReference(value, id, url, depth = 0) {
  if (depth > 32) throw new MediaError(409, 'The reference inventory needs manual review.');
  if (typeof value === 'string') {
    if (value === id || url && value === url) return true;
    // Information page blocks and some legacy snapshots use serialized JSON.
    if (value.startsWith('[') || value.startsWith('{')) {
      try { return hasReference(JSON.parse(value), id, url, depth + 1); } catch (error) {
        if (error instanceof MediaError) throw error;
      }
    }
    return false;
  }
  return !!value && typeof value === 'object'
    && Object.values(value).some((item) => hasReference(item, id, url, depth + 1));
}

export async function inventoryReferences(database, caller, id, url) {
  const limit = 650;
  let reviewed = 0;
  const matches = [];
  async function inspect(path) {
    let cursor = '';
    do {
      if (reviewed >= limit) throw new MediaError(409, 'The reference inventory exceeds the automatic review limit.');
      const page = await database.list(path, caller, { cursor, limit: Math.min(50, limit - reviewed) });
      for (const row of page.records) {
        if (++reviewed > limit) throw new MediaError(409, 'The reference inventory exceeds the automatic review limit.');
        if (row.path !== publicPath(id) && hasReference(row.data, id, url)) matches.push(row.path);
      }
      cursor = page.cursor;
    } while (cursor);
  }
  for (const path of [
    'products', 'product_drafts', 'product_legacy', 'categories', 'pages', 'page_drafts', 'media',
    'homepage_sections', 'homepage_archives', 'site_settings', 'site_settings_revisions',
  ]) await inspect(path);
  for (const path of ['homepage_drafts/main', 'site_settings_drafts/main']) {
    const row = await database.get(path, caller);
    if (row && hasReference(row.data, id, url)) matches.push(row.path);
  }
  const remaining = limit - reviewed;
  const versions = await database.pageVersions(caller, remaining + 1);
  if (versions.length > remaining) throw new MediaError(409, 'The reference inventory exceeds the automatic review limit.');
  for (const row of versions) {
    if (row.path.startsWith('page_publication_archives/') && hasReference(row.data, id, url)) matches.push(row.path);
  }
  return matches;
}

export class MediaLibrary {
  constructor(database, provider, allowPrivate, now = Date.now) {
    this.database = database;
    this.provider = provider;
    this.allowPrivate = allowPrivate;
    this.now = now;
  }

  privateEnabled() {
    if (!this.allowPrivate) throw new MediaError(503, 'Draft uploads are locked until private Cloudinary delivery is verified in staging.');
  }

  async allocate(actor, input) {
    this.privateEnabled();
    if (!Object.hasOwn(formats, input.mime) || !Number.isInteger(input.bytes) || input.bytes < 16 || input.bytes > maxBytes) {
      throw new MediaError(422, 'Choose a JPEG, PNG, or WebP image up to 5 MB.');
    }
    const fields = details(input);
    const now = this.now();
    const key = crypto.randomUUID();
    const id = input.id ?? key;
    if (!idPattern.test(id)) throw new MediaError(400, 'Invalid media ID.');
    const [record, currentPublic] = await Promise.all([
      this.database.get(manifest(id)), this.database.get(publicPath(id)),
    ]);
    if (input.id && !record && !currentPublic) throw new MediaError(404, 'The image to replace could not be found.');
    if (record?.data.status === 'deletion-requested') throw new MediaError(409, 'This image is under deletion review.');
    if (input.id && (record?.data.revision ?? 0) !== input.revision) throw new MediaError(409, 'The image changed. Refresh before replacing it.');
    const day = new Date(now).toISOString().slice(0, 10);
    const counters = [`media_rate/${day}`, `media_rate/${day}-${actor}`];
    const snapshots = await Promise.all(counters.map((path) => this.database.get(path)));
    const limits = [60, 20];
    const counts = snapshots.map((current, index) => {
      const value = (current?.data.count ?? 0) + 1;
      if (value > limits[index]) throw new MediaError(429, 'The daily media attempt limit has been reached.');
      return value;
    });
    const data = {
      id, actor, fields, bytes: input.bytes, mime: input.mime, state: 'issued',
      revision: record?.data.revision ?? 0, publicRevision: currentPublic?.updateTime ?? '',
      expires: now + fileLifetime, issuedAt: now,
    };
    await this.database.commit([
      ...counters.map((path, index) => put(path, { count: counts[index], day }, snapshots[index])),
      put(grantPath(key), data, null),
    ]);
    return { grant: key, id, expires: data.expires };
  }

  async accept(actor, token, key, request) {
    this.privateEnabled();
    if (!uuidPattern.test(key)) throw new MediaError(400, 'Invalid upload grant.');
    const grant = await this.database.get(grantPath(key));
    const now = this.now();
    if (!grant || grant.data.actor !== actor) throw new MediaError(404, 'Upload grant not found.');
    if (grant.data.state !== 'issued' || grant.data.expires <= now) throw new MediaError(409, 'The upload grant is no longer usable.');
    const expected = grant.data;
    if (request.headers.get('content-type') !== expected.mime) throw new MediaError(422, 'The image format differs from the upload grant.');
    // Advance the compare-and-set before accepting bytes or signing any provider request.
    await this.database.commit([put(grant.path, { ...expected, state: 'processing' }, grant)]);
    const claimed = await this.database.get(grant.path);
    try {
      const bytes = await readBody(request, maxBytes);
      const format = validateImage(bytes);
      if (!format || format !== formats[expected.mime] || bytes.length !== expected.bytes) {
        throw new MediaError(422, 'The uploaded bytes do not match the approved JPEG, PNG, or WebP file.');
      }
      await this.database.administrator(token);
      const asset = await this.provider.upload(this.provider.assetId(key, 'authenticated'), 'authenticated', bytes, format);
      await this.database.administrator(token);
      const [current, currentPublic] = await Promise.all([
        this.database.get(manifest(expected.id)), this.database.get(publicPath(expected.id)),
      ]);
      if ((current?.data.revision ?? 0) !== expected.revision || (currentPublic?.updateTime ?? '') !== expected.publicRevision
        || current?.data.status === 'deletion-requested') throw new MediaError(409, 'The image changed before the upload finished.');
      const data = {
        ...current?.data, ...expected.fields, pending: asset, status: currentPublic?.data.status === 'published' ? 'replacement' : 'draft',
        actor, updatedAt: now, revision: expected.revision + 1,
      };
      await this.database.commit([
        put(claimed.path, { ...claimed.data, state: 'accepted' }, claimed),
        put(manifest(expected.id), data, current),
        audit(expected.id, 'upload-accepted', actor, now, { assetId: asset.assetId, previousDraft: current?.data.pending ?? null }),
      ]);
      return { id: expected.id, ...data };
    } catch (error) {
      // The same grant is never re-enabled. A provider asset left after an interrupted
      // commit can be reconciled by the grant's deterministic private provider ID.
      await this.database.commit([
        put(claimed.path, { ...claimed.data, state: 'failed' }, claimed),
        audit(expected.id, 'upload-failed', actor, now, { grant: key }),
      ]).catch(() => {});
      throw error;
    }
  }

  async current(id, revision) {
    if (!idPattern.test(id)) throw new MediaError(400, 'Invalid media ID.');
    const current = await this.database.get(manifest(id));
    if (!current) throw new MediaError(404, 'Media record not found.');
    if (current.data.revision !== revision) throw new MediaError(409, 'This image changed. Refresh to load the current revision.');
    if (current.data.status === 'deletion-requested') throw new MediaError(409, 'This image is under deletion review.');
    return current;
  }

  async edit(actor, id, revision, input) {
    const current = await this.current(id, revision);
    const now = this.now();
    const data = { ...current.data, ...details(input), actor, updatedAt: now, revision: revision + 1 };
    // Metadata edits remain a draft until the explicit publish action.
    await this.database.commit([put(current.path, data, current), audit(id, 'edited', actor, now)]);
    return { id, ...data };
  }

  async publish(actor, token, id, revision) {
    this.privateEnabled();
    const current = await this.current(id, revision);
    const now = this.now();
    const previous = await this.database.get(publicPath(id));
    const pending = current.data.pending;
    let asset = current.data.active;
    if (pending) {
      // A retry reuses a deterministic public ID for the same verified draft bytes.
      const key = pending.publicId.split('/').at(-1);
      if (!uuidPattern.test(key)) throw new MediaError(422, 'Invalid pending asset.');
      const target = this.provider.assetId(key, 'upload');
      const existing = await this.provider.lookup(target, 'upload');
      if (existing) {
        asset = this.provider.checked(existing, target, 'upload', { format: pending.format, bytes: pending.bytes });
      } else {
        const original = await this.provider.privateImage(pending);
        const bytes = await readBody(original, maxBytes);
        if (validateImage(bytes) !== pending.format || bytes.length !== pending.bytes) throw new MediaError(422, 'The verified draft image changed.');
        await this.database.administrator(token);
        asset = await this.provider.upload(target, 'upload', bytes, pending.format);
      }
    }
    if (!asset) throw new MediaError(409, 'A verified image is required before publishing.');
    await this.database.administrator(token);
    const oldVersion = Number.isSafeInteger(previous?.data.version) && previous.data.version >= 0 ? previous.data.version : 0;
    const publicData = approvedPublic(current.data, asset, this.provider, oldVersion + 1);
    const previousActive = current.data.active;
    const replaced = pending && previousActive && previousActive.assetId !== asset.assetId;
    const data = {
      ...current.data, pending: null, active: asset, published: publicData, status: 'published',
      actor, updatedAt: now, revision: revision + 1,
      ...(replaced ? { rollback: { asset: previousActive, publicRecord: previous.data, until: now + rollbackLifetime } } : {}),
    };
    await this.database.commit([
      put(current.path, data, current), put(publicPath(id), publicData, previous),
      audit(id, 'published', actor, now, { previous: previous?.data ?? null, privateAsset: pending ?? null }),
    ]);
    return { id, ...data };
  }

  async rollback(actor, id, revision) {
    const current = await this.current(id, revision);
    const now = this.now();
    const rollback = current.data.rollback;
    if (!rollback || rollback.until <= now || current.data.pending) throw new MediaError(409, 'No previous managed version can be restored.');
    const previous = await this.database.get(publicPath(id));
    if (!previous?.data.managed) throw new MediaError(409, 'The published media record changed.');
    const asset = this.provider.checked(await this.provider.lookup(rollback.asset.publicId, 'upload'),
      rollback.asset.publicId, 'upload', { format: rollback.asset.format, bytes: rollback.asset.bytes });
    const published = approvedPublic(rollback.publicRecord, asset, this.provider, previous.data.version + 1);
    const data = {
      ...current.data, ...details(rollback.publicRecord), status: 'published', active: asset, rollback: null,
      published, revision: revision + 1, actor, updatedAt: now,
    };
    await this.database.commit([
      put(current.path, data, current), put(publicPath(id), published, previous),
      audit(id, 'rolled-back', actor, now, { previous: previous.data }),
    ]);
    return { id, ...data };
  }

  async requestDeletion(actor, token, id, revision) {
    const current = await this.current(id, revision);
    const previous = await this.database.get(publicPath(id));
    const matches = await inventoryReferences(this.database, token, id, previous?.data.url);
    const now = this.now();
    if (matches.length) {
      await this.database.commit([audit(id, 'deletion-blocked', actor, now, { references: matches.slice(0, 30) })]);
      throw new MediaError(409, 'This image is still referenced by ' + matches.length + ' public, draft, or archived record(s).');
    }
    const published = previous?.data.managed ? { ...previous.data, selectable: false } : null;
    const data = {
      ...current.data, status: 'deletion-requested', revision: revision + 1, actor, updatedAt: now,
      ...(published ? { published } : {}),
    };
    // A request is a reversible queue entry. There is no physical deletion route.
    // Publication clients are not all covered by a transactional reference barrier.
    await this.database.commit([
      put(current.path, data, current),
      ...(published ? [put(publicPath(id), published, previous)] : []),
      audit(id, 'deletion-requested', actor, now),
    ]);
    return { id, ...data };
  }

  async cancelDeletion(actor, id, revision) {
    if (!idPattern.test(id)) throw new MediaError(400, 'Invalid media ID.');
    const current = await this.database.get(manifest(id));
    if (!current || current.data.revision !== revision || current.data.status !== 'deletion-requested') {
      throw new MediaError(409, 'Refresh to load the current deletion request.');
    }
    const now = this.now();
    const previous = await this.database.get(publicPath(id));
    const published = previous?.data.managed ? { ...previous.data, selectable: true } : null;
    const status = previous?.data.status === 'published' ? (current.data.pending ? 'replacement' : 'published') : 'draft';
    const data = {
      ...current.data, status, revision: revision + 1, actor, updatedAt: now,
      ...(published ? { published } : {}),
    };
    await this.database.commit([
      put(current.path, data, current),
      ...(published ? [put(publicPath(id), published, previous)] : []),
      audit(id, 'deletion-cancelled', actor, now),
    ]);
    return { id, ...data };
  }

  async preview(id) {
    this.privateEnabled();
    if (!idPattern.test(id)) throw new MediaError(400, 'Invalid media ID.');
    const record = await this.database.get(manifest(id));
    if (!record?.data.pending) throw new MediaError(404, 'Private preview unavailable.');
    return this.provider.privateImage(record.data.pending, true);
  }
}

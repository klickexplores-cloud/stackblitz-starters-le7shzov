import { serviceApproved } from '../config/service-isolation.mjs';
import { CloudinaryImages, formats, maxBytes } from './cloudinary.mjs';
import { MediaError, MediaFirestore } from './firebase.mjs';
import { privateDeliveryVerified } from './private-proof.mjs';
import { MediaLibrary, readBody } from './library.mjs';

function requestOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return null;
  let parsed;
  try { parsed = new URL(origin); } catch { return null; }
  const allowed = (env.MEDIA_ALLOWED_ORIGINS ?? '').split(',').map((entry) => entry.trim());
  const local = env.FIREBASE_PROJECT_ID?.startsWith('demo-') && parsed.hostname === '127.0.0.1';
  if (parsed.origin !== origin || (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) || !allowed.includes(origin)) return null;
  return origin;
}

const matches = {
  POST: new Set(['grant', 'edit', 'publish', 'rollback', 'delete-request', 'cancel-deletion']),
  GET: new Set(['library', 'preview', 'inventory']), PUT: new Set(['upload']),
};

export function createMediaHandler({ database, provider, now, privateVerified = privateDeliveryVerified } = {}) {
  return async (request, env) => {
    const origin = requestOrigin(request, env);
    const headers = new Headers({
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin',
    });
    if (origin) headers.set('Access-Control-Allow-Origin', origin);
    const json = (data, status = 200) => {
      const responseHeaders = new Headers(headers);
      responseHeaders.set('Content-Type', 'application/json; charset=utf-8');
      return new Response(JSON.stringify(data), { status, headers: responseHeaders });
    };
    if (!origin) return json({ error: 'This origin is not allowed.' }, 403);
    if (request.method === 'OPTIONS') {
      const asked = (request.headers.get('Access-Control-Request-Headers') ?? '').toLowerCase().split(',').map((part) => part.trim());
      if (!matches[request.headers.get('Access-Control-Request-Method')] || asked.some((part) => part && !['authorization', 'content-type'].includes(part))) {
        return json({ error: 'Unsupported request.' }, 403);
      }
      headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
      return new Response(null, { status: 204, headers });
    }
    try {
      const url = new URL(request.url);
      const parts = url.pathname.split('/');
      const [, action, id] = parts;
      if (parts.length > 3 || !matches[request.method]?.has(action)) throw new MediaError(404, 'Media action not found.');
      const token = /^Bearer ([^\s]+)$/.exec(request.headers.get('Authorization') ?? '')?.[1];
      const store = database ?? new MediaFirestore(env);
      const actor = await store.administrator(token);
      const enabled = await privateVerified(env);
      if (action === 'inventory') {
        const items = [];
        let cursor = '';
        do {
          const page = await store.list('media', token, { cursor, limit: 50 });
          for (const { id: mediaId, data } of page.records) {
            if (items.length >= 500) throw new MediaError(409, 'The dry run exceeds 500 entries. Review a paginated export with an administrator.');
            const bundled = typeof data.url === 'string' && data.url.startsWith('data:');
            items.push({
              id: mediaId, status: typeof data.status === 'string' ? data.status : 'unknown',
              name: typeof data.name === 'string' ? data.name.slice(0, 100) : '',
              originalUrl: !bundled && typeof data.url === 'string' && data.url.length <= 2048 ? data.url : null,
              crop: data.crop ?? null,
              action: data.managed ? 'keep-managed' : bundled ? 'keep-bundled' : 'review-existing',
            });
          }
          cursor = page.cursor;
        } while (cursor);
        const grants = await store.list('media_upload_grants', token, { limit: 100 });
        const cutoff = Date.now() - 5 * 60_000;
        const orphanCandidates = grants.records.flatMap(({ id: key, data }) =>
          (data.state === 'failed' || data.state === 'processing' && data.issuedAt <= cutoff)
            ? [{ grant: key, mediaId: data.id, state: data.state, issuedAt: data.issuedAt }] : []);
        return json({ mode: 'dry-run', writes: 0, items, orphanCandidates, orphanScanTruncated: !!grants.cursor });
      }
      if (action === 'library') {
        const cursor = url.searchParams.get('cursor') ?? '';
        if (cursor.length > 1500) throw new MediaError(400, 'Invalid library cursor.');
        const page = await store.list('media_library', token, { cursor });
        return json({ items: page.records.map(({ id: mediaId, data }) => ({ ...data, id: mediaId })), cursor: page.cursor, privateUploads: enabled });
      }
      const library = new MediaLibrary(store, provider ?? new CloudinaryImages(env), enabled, now);
      if (action === 'upload') return json(await library.accept(actor, token, id, request), 201);
      if (action === 'preview') {
        const upstream = await library.preview(id);
        const mime = upstream.headers.get('Content-Type')?.split(';', 1)[0];
        if (!Object.hasOwn(formats, mime)) throw new MediaError(502, 'Private preview format is unsupported.');
        headers.set('Content-Type', mime);
        headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
        const body = await readBody(upstream, maxBytes);
        await store.administrator(token);
        return new Response(body, { headers });
      }
      if (request.headers.get('Content-Type')?.split(';', 1)[0] !== 'application/json') throw new MediaError(415, 'Expected JSON.');
      let input;
      const bytes = await readBody(request, 4096);
      try { input = JSON.parse(new TextDecoder().decode(bytes)); }
      catch { throw new MediaError(400, 'The media request contains invalid JSON.'); }
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new MediaError(400, 'Invalid media request.');
      if (action === 'grant') return json(await library.allocate(actor, input), 201);
      if (action === 'edit') return json(await library.edit(actor, id, input.revision, input));
      if (action === 'publish') return json(await library.publish(actor, token, id, input.revision));
      if (action === 'rollback') return json(await library.rollback(actor, id, input.revision));
      if (action === 'delete-request') return json(await library.requestDeletion(actor, token, id, input.revision));
      return json(await library.cancelDeletion(actor, id, input.revision));
    } catch (error) {
      if (error instanceof MediaError) return json({ error: error.message }, error.status);
      return json({ error: 'The media service is temporarily unavailable. Retry after refreshing the library.' }, 503);
    }
  };
}

const handleMedia = createMediaHandler();
export default {
  fetch(request, env) {
    if (!serviceApproved('media', env)) return new Response(null, {status:503});
    return handleMedia(request, env);
  },
};

import { maxBytes, validateImage } from './cloudinary.mjs';
import { readBody } from './library.mjs';

const encoder = new TextEncoder();
const lifetime = 7 * 86_400_000;
const supportedPolicy = 'authenticated-originals-and-derivatives-v2';

function scope(env) {
  const config = [
    env.MEDIA_ENVIRONMENT, env.FIREBASE_PROJECT_ID, env.FIREBASE_API_KEY, env.FIREBASE_MEDIA_WRITER_EMAIL,
    env.MEDIA_WORKER_DEPLOYMENT, env.MEDIA_DELIVERY_POLICY, env.CLOUDINARY_CLOUD_NAME,
    env.CLOUDINARY_MEDIA_PREFIX, env.CLOUDINARY_API_KEY, env.MEDIA_ALLOWED_ORIGINS,
  ];
  if (!config.every((part) => typeof part === 'string' && part.trim())
    || !['staging', 'production'].includes(env.MEDIA_ENVIRONMENT)
    || env.MEDIA_DELIVERY_POLICY !== supportedPolicy
    || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{15,127}$/.test(env.MEDIA_WORKER_DEPLOYMENT)
    || typeof env.MEDIA_PROOF_SIGNING_KEY !== 'string' || env.MEDIA_PROOF_SIGNING_KEY.length < 32) return null;
  return config;
}

async function proofSignature(env, observedAt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(JSON.stringify([env.MEDIA_PROOF_SIGNING_KEY, env.CLOUDINARY_API_SECRET])), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const evidence = JSON.stringify(['klick-private-delivery-v2', scope(env), observedAt]);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(evidence));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function privateDeliveryVerified(env, now = Date.now()) {
  const proof = /^([0-9]{13})\.([a-f0-9]{64})$/.exec(env.CLOUDINARY_PRIVATE_PROOF ?? '');
  if (!proof || !scope(env) || !env.CLOUDINARY_API_SECRET) return false;
  const observedAt = Number(proof[1]);
  if (observedAt > now || now - observedAt >= lifetime) return false;
  const expected = await proofSignature(env, observedAt);
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ proof[2].charCodeAt(i);
  return mismatch === 0;
}

export async function verifyPrivateDelivery(env, provider, publicId, fetcher = fetch, now = Date.now()) {
  if (!scope(env) || !env.CLOUDINARY_API_SECRET) throw new Error('Configure the complete deployment scope before testing delivery.');
  if (!publicId.startsWith(env.CLOUDINARY_MEDIA_PREFIX + '/drafts/')) {
    throw new Error('Choose a synthetic authenticated image in the configured draft folder.');
  }
  const asset = provider.checked(await provider.lookup(publicId, 'authenticated'), publicId, 'authenticated');
  const base = 'https://res.cloudinary.com/' + provider.cloud + '/image/';
  const path = provider.path(asset);
  for (const thumbnail of [false, true, 'crop']) {
    const response = await provider.privateImage(asset, thumbnail);
    if (!response.ok || !/^image\/(?:jpeg|png|webp)\b/.test(response.headers.get('Content-Type') ?? '')) {
      throw new Error('Signed original or thumbnail delivery did not return an image.');
    }
    const bytes = await readBody(response, maxBytes);
    const format = validateImage(bytes);
    if (!thumbnail && (bytes.length !== asset.bytes || format !== asset.format)) {
      throw new Error('Signed original delivery changed the verified file.');
    }
  }
  for (const type of ['authenticated', 'upload']) {
    for (const transform of ['', 'c_limit,w_320/', 'f_auto,q_auto,c_limit,w_320/', 'c_fill,ar_1:1,w_320/']) {
      for (const candidate of [path, path.replace(/^v[0-9]+\//, '')]) {
        const response = await fetcher(base + type + '/' + transform + candidate, {
          redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000),
        });
        await response.body?.cancel();
        if (![401, 403, 404].includes(response.status)) throw new Error('Unauthenticated delivery was not conclusively denied.');
      }
    }
  }
  return now + '.' + await proofSignature(env, now);
}

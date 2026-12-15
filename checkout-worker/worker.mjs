import { MediaError } from '../media-worker/firebase.mjs';
import { readBody } from '../media-worker/library.mjs';
import { hash } from './catalogue.mjs';
import { CheckoutFirestore } from './firebase.mjs';
import { Orders } from './orders.mjs';
import { PaystackTest, verifySignature } from './paystack.mjs';

function allowedOrigin(env) {
  try {
    const url = new URL(env.CHECKOUT_STOREFRONT_ORIGIN);
    return url.protocol === 'https:' && url.origin === env.CHECKOUT_STOREFRONT_ORIGIN ? url.origin : null;
  } catch { return null; }
}

function enabled(env) {
  return env.CHECKOUT_MODE === 'test' && env.CHECKOUT_RECOVERY_ENABLED === 'true'
    && allowedOrigin(env) && typeof env.CHECKOUT_RATE_SECRET === 'string' && env.CHECKOUT_RATE_SECRET.length >= 32
    && env.PAYSTACK_TEST_SECRET?.startsWith('sk_test_')
    && (env.PAYSTACK_ALLOW_LEGACY_SIGNATURE === 'true'
      || (env.PAYSTACK_TIMESTAMPED_SIGNATURE_CONFIRMED === 'true'
        && typeof env.PAYSTACK_WEBHOOK_SECRET === 'string' && env.PAYSTACK_WEBHOOK_SECRET.length >= 16));
}

function parse(bytes) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new MediaError(400, 'Invalid checkout request.'); }
}

export function createCheckoutWorker({ database, provider, now = Date.now } = {}) {
  const service = (env) => new Orders(database ?? new CheckoutFirestore(env), provider ?? new PaystackTest(env), now);
  return {
    async fetch(request, env) {
      const path = new URL(request.url).pathname;
      const origin = allowedOrigin(env);
      const cors = origin && request.headers.get('Origin') === origin;
      const headers = {
        'Cache-Control': 'private, no-store', Vary: 'Origin', 'X-Content-Type-Options': 'nosniff',
        ...(cors ? { 'Access-Control-Allow-Origin': origin } : {}),
      };
      const json = (body, status = 200) => Response.json(body, { status, headers });
      try {
        if (!enabled(env)) return json({ error: 'Checkout is currently unavailable.' }, 503);
        if (path === '/webhook') {
          if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
          const bytes = await readBody(request, 32_000);
          if (!await verifySignature(request.headers, bytes, env, now())) return json({ error: 'Webhook rejected.' }, 401);
          await service(env).acceptEvent(parse(bytes));
          return new Response(null, { status: 204, headers });
        }
        if (!cors) return json({ error: 'Checkout origin is not allowed.' }, 403);
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
          ...headers, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        } });
        if (path === '/zones' && request.method === 'GET') {
          const store = database ?? new CheckoutFirestore(env);
          const page = await store.list('checkout_zones', undefined, { limit: 30 });
          if (page.cursor) throw new MediaError(503, 'Delivery zones need review.');
          return json(page.records.filter(({ data }) => data.enabled === true && typeof data.label === 'string')
            .map(({ id, data }) => ({ id, label: data.label })));
        }
        if (request.method !== 'POST' || !['/quote', '/checkout', '/status', '/refresh', '/cancel'].includes(path)) {
          return json({ error: 'Checkout route not found.' }, 404);
        }
        const orders = service(env);
        const secret = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
        if (path === '/status' || path === '/refresh' || path === '/cancel') return json(await orders.guest(secret, path.slice(1)));
        if (request.headers.get('Content-Type')?.split(';', 1)[0] !== 'application/json') {
          return json({ error: 'Expected a JSON checkout request.' }, 415);
        }
        const input = parse(await readBody(request, 8192));
        if (path === '/quote') return json(await orders.quote(input));
        const heartbeat = await orders.store.get('checkout_health/current');
        if (env.CHECKOUT_ACCEPT_NEW !== 'true' || !Number.isSafeInteger(heartbeat?.data.at)
          || heartbeat.data.at > now() || now() - heartbeat.data.at > 180_000) {
          return json({ error: 'New checkout is paused while payment recovery is checked.' }, 503);
        }
        const source = await hash(env.CHECKOUT_RATE_SECRET + ':' + (request.headers.get('CF-Connecting-IP') || 'unknown'));
        return json(await orders.create(input, secret, source), 201);
      } catch (error) {
        if (error instanceof MediaError) return json({ error: error.message }, error.status);
        return json({ error: 'Checkout is temporarily unavailable. If you already attempted payment, check its status before retrying.' }, 503);
      }
    },
    async scheduled(_event, env) {
      if (!enabled(env)) return;
      const orders = service(env);
      await orders.recover();
      const path = 'checkout_health/current';
      const previous = await orders.store.get(path);
      await orders.store.commit([{ path, previous, data: { at: now() } }]);
    },
  };
}

export default createCheckoutWorker();

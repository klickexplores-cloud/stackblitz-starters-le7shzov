import { serviceApproved } from '../config/service-isolation.mjs';
import { SubscriberWriter } from './firebase.mjs';

const verifyUrl = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const maxBodyBytes = 8192;
const maxAcceptedPerHourPerIp = 5;
const maxAcceptedPerDay = 250;
const maxPending = 750;
const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
const retryMs = 60_000;
const emailPattern = /^[a-z0-9!#$%&'*+=?^_`{|}~-]+([.][a-z0-9!#$%&'*+=?^_`{|}~-]+)*@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*[.][a-z]{2,63}$/;

const reply = (status, headers) => new Response(null, { status, headers });

async function readSubmission(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Body missing');
  const bytes = new Uint8Array(maxBodyBytes);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > maxBodyBytes) throw new Error('Body too large');
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    await reader.cancel();
  }
  return JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
}

async function ipBucket(secret, ip) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const hash = await crypto.subtle.sign('HMAC', key, encoder.encode(ip));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function handleSignup(request, env, fetcher = fetch) {
  const url = new URL(request.url);
  if (url.pathname !== '/subscribe') return reply(404);
  const origin = request.headers.get('origin');
  if (!env.STOREFRONT_ORIGIN || origin !== env.STOREFRONT_ORIGIN) return reply(403);

  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (request.method === 'OPTIONS') return reply(204, headers);
  if (request.method !== 'POST') return reply(405, headers);
  if (!env.TURNSTILE_SECRET || !env.IP_HASH_SECRET || env.IP_HASH_SECRET.length < 32) return reply(503, headers);
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip) return reply(403, headers);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply(415, headers);

  let data;
  try { data = await readSubmission(request); } catch { return reply(400, headers); }
  const email = typeof data?.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (email.length > 254 || email.indexOf('@') > 64 || !emailPattern.test(email)
      || typeof data?.token !== 'string' || !data.token || data.token.length > 2048) return reply(400, headers);

  try {
    const check = await fetcher(verifyUrl, {
      method: 'POST',
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: data.token, remoteip: ip }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!check.ok) return reply(503, headers);
    const challenge = await check.json();
    if (challenge.success !== true || challenge.action !== 'newsletter'
        || challenge.hostname !== new URL(origin).hostname) return reply(403, headers);

    const queue = env.INTAKE.get(env.INTAKE.idFromName('storefront'));
    const status = (await queue.fetch('https://newsletter.internal/', {
      method: 'POST',
      body: JSON.stringify({ email, bucket: await ipBucket(env.IP_HASH_SECRET, ip) }),
    })).status;
    return reply(status === 202 || status === 429 ? status : 503, headers);
  } catch {
    return reply(503, headers);
  }
}

export default {
  fetch(request, env) {
    if (!serviceApproved('newsletter', env)) return reply(503);
    return handleSignup(request, env);
  },
};

export class NewsletterIntake {
  constructor(state, env) {
    this.storage = state.storage;
    this.writer = serviceApproved('newsletter', env) ? new SubscriberWriter(env) : null;
  }

  async fetch(request) {
    if (!this.writer) return reply(503);
    if (request.method !== 'POST') return reply(405);
    const { email, bucket } = await request.json();
    const now = Date.now();
    const hour = Math.floor(now / hourMs);
    const day = Math.floor(now / dayMs);
    const status = await this.storage.transaction(async (tx) => {
      const [hourState, dayState, pending, alarm] = await Promise.all([
        tx.get('hour'), tx.get('day'), tx.get('pending'), tx.getAlarm(),
      ]);
      const counts = hourState?.window === hour ? hourState.counts : {};
      const accepted = dayState?.window === day ? dayState.accepted : 0;
      const ipCount = counts[bucket] ?? 0;
      if (ipCount >= maxAcceptedPerHourPerIp || accepted >= maxAcceptedPerDay) return 429;
      if ((pending ?? 0) >= maxPending) return 503;

      await tx.put({
        hour: { window: hour, counts: { ...counts, [bucket]: ipCount + 1 } },
        day: { window: day, accepted: accepted + 1 },
        pending: (pending ?? 0) + 1,
        [`job:${now}:${crypto.randomUUID()}`]: email,
      });
      if (alarm === null) await tx.setAlarm(now + 1000);
      return 202;
    });
    return reply(status);
  }

  async alarm() {
    if (!this.writer) throw new Error('Newsletter delivery is disabled.');
    // Keep a durable retry scheduled before contacting Firebase.
    await this.storage.setAlarm(Date.now() + retryMs);
    const jobs = await this.storage.list({ prefix: 'job:', limit: 20 });
    for (const [key, email] of jobs) {
      try { await this.writer.create(email); } catch {
        console.error('Newsletter delivery paused. Check Firebase writer configuration and quota.');
        return;
      }
      await this.storage.transaction(async (tx) => {
        const pending = await tx.get('pending');
        await tx.delete(key);
        await tx.put('pending', pending - 1);
      });
    }

    await this.storage.transaction(async (tx) => {
      if ((await tx.get('pending')) === 0) await tx.deleteAlarm();
      else await tx.setAlarm(Date.now() + 1000);
    });
  }
}

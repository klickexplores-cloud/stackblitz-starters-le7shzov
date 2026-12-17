// This module is shared by Vite and the browser. Never echo values on failure.
type PublicEnv = Record<string, unknown>;
type ApprovedStage = {
  origin: string;
  projectId: string;
  apiKeySha256: string;
  appId: string;
};

// Requires a separate reviewed change after Access and Firebase isolation checks.
// Approval here would enable Firebase only. Each integration has its own gate.
export const approvedStorefront: ApprovedStage | null = null;
const allowed = new Set([
  'VITE_KLICK_ENV', 'VITE_FIREBASE_USE_EMULATORS', 'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID',
  'VITE_MEDIA_WORKER_URL', 'VITE_CHECKOUT_WORKER_URL', 'VITE_SITE_URL',
]);

function reject(): never {
  throw new Error('Store connections disabled. Check the environment profile and approved settings in docs/STAGING.md.');
}

function loopback(origin: string) {
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
}

function fixtureOrigin(value: string) {
  if (!value) return null;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(value) || new URL(value).origin !== value || new URL(value).port === '0') reject();
  return value;
}

function readSettings(env: PublicEnv) {
  const read = (key: string) => {
    const value = env[key];
    if (value === undefined || value === '') return '';
    if (typeof value !== 'string' || value.trim() !== value || /[\s\0]/.test(value)) reject();
    return value;
  };
  for (const key of Object.keys(env)) {
    if (key.startsWith('VITE_') && read(key) && !allowed.has(key)) reject();
  }
  const flag = read('VITE_FIREBASE_USE_EMULATORS');
  if (!['', 'true', 'false'].includes(flag)) reject();
  const profile = read('VITE_KLICK_ENV') || (flag === 'true' ? 'emulator' : 'demo');
  const projectId = read('VITE_FIREBASE_PROJECT_ID');
  const apiKey = read('VITE_FIREBASE_API_KEY');
  const authDomain = read('VITE_FIREBASE_AUTH_DOMAIN');
  const appId = read('VITE_FIREBASE_APP_ID');
  const site = read('VITE_SITE_URL');
  const media = read('VITE_MEDIA_WORKER_URL');
  const checkout = read('VITE_CHECKOUT_WORKER_URL');
  return { profile, flag, projectId, apiKey, authDomain, appId, site, media, checkout };
}

async function fingerprint(settings: ReturnType<typeof readSettings>): Promise<ApprovedStage> {
  const { profile, flag, projectId, apiKey, authDomain, appId, site, media, checkout } = settings;
  // Restrict the first pilot to a dedicated staging namespace and one Worker hostname.
  if (profile !== 'staging' || flag || media || checkout ||
      !/^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2}workers\.dev$/.test(site) ||
      !/^klick-stage-[a-z0-9][a-z0-9-]{0,16}[a-z0-9]$/.test(projectId) ||
      authDomain !== projectId + '.firebaseapp.com' ||
      !/^1:[1-9]\d*:web:[a-f0-9]+$/.test(appId) ||
      !/^AIza[A-Za-z0-9_-]{35}$/.test(apiKey)) reject();
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(apiKey));
  const apiKeySha256 = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  return { origin: site, projectId, appId, apiKeySha256 };
}

// Returns review material only. Does not establish project ownership or grant access.
export function stagingPin(env: PublicEnv) {
  return fingerprint(readSettings(env));
}

export async function validateEnvironment(env: PublicEnv, development: boolean, origin?: string,
  stage: ApprovedStage | null = approvedStorefront) {
  const settings = readSettings(env);
  const { profile, flag, projectId, apiKey, authDomain, appId, site, media, checkout } = settings;
  const offline = { firebase: null, checkout: null, media: null, newsletter: null, turnstile: null };
  if (profile === 'staging') {
    if (!stage || development || (origin !== undefined && origin !== stage.origin) ||
        site !== stage.origin || projectId !== stage.projectId || appId !== stage.appId ||
        (await fingerprint(settings)).apiKeySha256 !== stage.apiKeySha256) reject();
    return { ...offline, profile, firebase: { projectId, authDomain, apiKey, appId } };
  }
  if (site && !loopback(site)) reject();
  if (profile === 'demo') {
    if (flag === 'true' || projectId || apiKey || appId || authDomain || checkout || media) reject();
    return { ...offline, profile };
  }
  if (profile !== 'emulator' || flag !== 'true' || !development ||
      (origin !== undefined && !loopback(origin)) ||
      !/^demo-[a-z0-9-]+$/.test(projectId) || authDomain !== projectId + '.firebaseapp.com' ||
      apiKey !== 'demo-key' || appId !== 'demo-app') reject();
  return { ...offline, profile, firebase: { projectId, authDomain, apiKey, appId },
    media: fixtureOrigin(media), checkout: fixtureOrigin(checkout) };
}

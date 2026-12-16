// This module is shared by Vite and the browser. Never echo values on failure.
type PublicEnv = Record<string, unknown>;
type ApprovedStage = {
  origin: string;
  projectId: string;
  apiKey: string;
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

export function validateEnvironment(env: PublicEnv, development: boolean, origin?: string,
  stage: ApprovedStage | null = approvedStorefront) {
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
  const offline = { firebase: null, checkout: null, media: null, newsletter: null, turnstile: null };
  if (profile === 'staging') {
    if (!stage || development || flag === 'true' || media || checkout ||
        !/^https:\/\/[a-z0-9.-]+$/.test(stage.origin) || site !== stage.origin ||
        (origin !== undefined && origin !== stage.origin) ||
        !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || projectId.startsWith('demo-') ||
        projectId === 'klick-executive-collection' || projectId !== stage.projectId ||
        authDomain !== projectId + '.firebaseapp.com' ||
        !apiKey || apiKey !== stage.apiKey || !appId || appId !== stage.appId) reject();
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

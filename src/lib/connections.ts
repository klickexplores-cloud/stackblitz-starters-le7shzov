import { validateEnvironment } from './environment';

async function resolve() {
  try {
    return await validateEnvironment(import.meta.env, import.meta.env.DEV,
      typeof window === 'undefined' ? '' : window.location.origin);
  } catch {
    // A rejected build on the wrong origin must not silently show demo data.
    return { profile: 'blocked', firebase: null, media: null, checkout: null, newsletter: null, turnstile: null };
  }
}
export const connections = await resolve();

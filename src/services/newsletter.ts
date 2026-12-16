import { connections } from '../lib/connections';
const endpoint: string | null = connections.newsletter;
export const turnstileSiteKey: string | null = connections.turnstile;
export const newsletterConfigured = Boolean(endpoint && turnstileSiteKey);

const emailPattern = /^[a-z0-9!#$%&'*+=?^_`{|}~-]+([.][a-z0-9!#$%&'*+=?^_`{|}~-]+)*@[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*[.][a-z]{2,63}$/;

export async function subscribeToNewsletter(rawEmail: string, token: string): Promise<void> {
  const email = rawEmail.trim().toLowerCase();
  if (email.length > 254 || email.indexOf('@') > 64 || !emailPattern.test(email)) {
    throw new Error('Please enter a valid email address.');
  }
  if (!endpoint || !token) throw new Error('Complete the verification before subscribing.');

  let response: Response;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' && !(import.meta.env.DEV && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      throw new Error('Unexpected newsletter URL');
    }
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      body: JSON.stringify({ email, token }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('We couldn’t accept your request. Please try again.');
  }
  if (response.status === 429) throw new Error('Sign-up is busy right now. Please try again later.');
  if (response.status !== 202) throw new Error('We couldn’t accept your request. Complete verification and try again.');
}

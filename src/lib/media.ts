import { demoState } from '../data/demoSeed';
import type { Media } from '../types';

const unsafeCharacters = /[\s\u0000-\u001f\u007f\\]/;

export function httpsMediaUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || !/^https:\/\/[^/?#]/i.test(value) || unsafeCharacters.test(value)) return;
  try {
    const url = new URL(value);
    if (url.hostname && !url.username && !url.password) return url;
  } catch {
    return undefined;
  }
}

const starterImages = new Set(Object.values(demoState.media).map((item) => item.url).filter((url) => url.startsWith('data:')));

/** Resolves CMS images while preserving the bundled demo and starter artwork. */
export function mediaSrc(media: Media | undefined, width?: number): string | undefined {
  if (!media) return;
  const source = media.url;
  if (typeof source !== 'string') return;
  if (starterImages.has(source)) return source;

  const remote = httpsMediaUrl(source);
  const local = source.startsWith('/') && !source.startsWith('//') && !unsafeCharacters.test(source);
  if (!remote && !local) return;

  let delivered = source;
  if (remote?.hostname === 'res.cloudinary.com' && remote.pathname.includes('/upload/')
    && !/\/upload\/[^/]*(f_auto|q_auto)/.test(remote.pathname)) {
    const transform = width ? `f_auto,q_auto,w_${width},c_limit` : 'f_auto,q_auto';
    remote.pathname = remote.pathname.replace('/upload/', `/upload/${transform}/`);
    delivered = remote.href;
  }

  if (typeof media.version !== 'number' || !Number.isFinite(media.version)) return delivered;
  const hash = delivered.indexOf('#');
  const path = hash < 0 ? delivered : delivered.slice(0, hash);
  const fragment = hash < 0 ? '' : delivered.slice(hash);
  return `${path}${path.includes('?') ? '&' : '?'}v=${media.version}${fragment}`;
}

export const FALLBACK_IMG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000"><rect width="800" height="1000" fill="#F5F5F5"/><g fill="none" stroke="#C6A15B" stroke-width="3"><rect x="300" y="420" width="200" height="160"/><path d="M300 580l70-80 50 50 40-40 40 70"/></g></svg>`,
  );

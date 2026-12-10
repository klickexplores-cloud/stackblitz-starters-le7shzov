import type { Media } from '../types';

/**
 * Builds a delivery URL for a media record.
 * - Cloudinary URLs get f_auto,q_auto and a width so each context loads a right-sized image.
 * - `version` is appended so a replaced image is never served from a stale cache.
 */
export function mediaSrc(m: Media | undefined, width?: number): string | undefined {
  if (!m) return undefined;
  let url = m.url;
  if (url.startsWith('data:')) return url;
  if (url.includes('res.cloudinary.com') && url.includes('/upload/') && !/\/upload\/[^/]*(f_auto|q_auto)/.test(url)) {
    const t = ['f_auto', 'q_auto', width ? `w_${width}` : null, width ? 'c_limit' : null].filter(Boolean).join(',');
    url = url.replace('/upload/', `/upload/${t}/`);
  }
  return url + (url.includes('?') ? '&' : '?') + `v=${m.version}`;
}

export const FALLBACK_IMG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000"><rect width="800" height="1000" fill="#F5F5F5"/><g fill="none" stroke="#C6A15B" stroke-width="3"><rect x="300" y="420" width="200" height="160"/><path d="M300 580l70-80 50 50 40-40 40 70"/></g></svg>`,
  );

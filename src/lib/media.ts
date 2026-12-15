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

const managedPath = /^\/[a-z0-9_-]+\/image\/upload\/v[0-9]+\/[a-z0-9_-]+\/published\/[a-f0-9-]+[.](jpg|png|webp)$/;
const managedUrl = (source: unknown) => {
  const url = httpsMediaUrl(source);
  return url?.host === 'res.cloudinary.com' && !url.search && !url.hash && managedPath.test(url.pathname) ? url : undefined;
};

export function mediaSelectable(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const media = value as Media;
  return media.selectable !== false && Boolean(mediaSrc(media));
}

const responsiveWidths = [160, 320, 480, 640, 800, 960, 1200, 1440, 1800] as const;
const aspectRatios = { square: '1:1', portrait: '4:5', landscape: '3:2' };

export function managedImageSet(media: Media | undefined, width: number, viewport: 'desktop' | 'mobile', crop: boolean) {
  if (!media?.managed || !Number.isFinite(media.width) || !Number.isFinite(media.height)) return;
  const url = managedUrl(media.url);
  if (!url) return;
  const source = url.href;
  const frame = crop ? media.crop?.[viewport] : undefined;
  const ratio = frame?.ratio && Object.hasOwn(aspectRatios, frame.ratio)
    ? aspectRatios[frame.ratio as keyof typeof aspectRatios] : undefined;
  const maxWidth = responsiveWidths.find((value) => value >= width * 2) ?? responsiveWidths.at(-1)!;
  const ceiling = Math.max(1, Math.min(media.width!, maxWidth));
  const widths = [...responsiveWidths.filter((value) => value < ceiling), ceiling];
  const set = widths.map((value) => {
    const options = ['f_auto', 'q_auto', 'w_' + value, 'c_limit'];
    if (ratio && frame && [frame.x, frame.y].every((point) => Number.isInteger(point) && point >= 0 && point <= 100)) {
      options[3] = 'c_fill';
      options.push('ar_' + ratio, 'g_xy_center',
        'x_' + Math.round(media.width! * frame.x / 100), 'y_' + Math.round(media.height! * frame.y / 100));
    }
    return source.replace('/image/upload/', '/image/upload/' + options.join(',') + '/') + ' ' + value + 'w';
  });
  return set.join(', ');
}

/** Resolves CMS images while preserving the bundled demo and starter artwork. */
export function mediaSrc(media: Media | undefined, width?: number): string | undefined {
  if (!media) return;
  const source = media.url;
  if (typeof source !== 'string') return;
  if (media.managed && !managedUrl(source)) return;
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

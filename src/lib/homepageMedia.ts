import { starterHomepage } from '../data/starterContent';
import { httpsMediaUrl } from './media';

export function canUseHomepageMedia(id: string, url: unknown) {
  if (httpsMediaUrl(url)) return true;
  // Only the exact bundled artwork at its original starter document ID is exempt.
  return typeof url === 'string' && url.startsWith('data:image/svg+xml')
    && Object.hasOwn(starterHomepage.media, id) && starterHomepage.media[id].url === url;
}

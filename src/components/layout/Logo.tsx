import { useState } from 'react';
import { brandingImage } from '../../lib/siteSettings';
import { httpsMediaUrl } from '../../lib/media';
import PreviewLink from '../common/PreviewLink';
import { useContent } from '../../context/ContentContext';

/**
 * The official Klick emblem, unmodified (proportions + colours preserved).
 * The wordmark beside it is live text, so the emblem artwork itself is never altered.
 * `reversed` swaps to the cream version of the same artwork for dark backgrounds.
 */
export default function Logo({ reversed, compact, className = '' }: { reversed?: boolean; compact?: boolean; className?: string }) {
  const { settings, media, img } = useContent();
  const [failed, setFailed] = useState<string>();
  const id = reversed ? settings.brandMedia?.reversed : settings.brandMedia?.primary;
  const fallback = reversed ? '/logo-reversed.png' : '/logo-color.png';
  const selected = id && brandingImage(media[id]?.url) ? img(id, 400) : undefined;
  const legacy = !reversed && !id && httpsMediaUrl(settings.logoUrl) ? settings.logoUrl : undefined;
  const src = selected ?? legacy ?? fallback;
  return (
    <PreviewLink to="/" aria-label={`${settings.brandName} — home`} className={`flex items-center gap-3 ${className}`}>
      <img src={failed === src ? fallback : src} onError={() => setFailed(src)} alt="" width={711} height={577} className="h-9 w-auto md:h-10" />
      {!compact && (
        <span className={`hidden leading-none sm:block ${reversed ? 'text-cream' : 'text-burgundy'}`}>
          <span className="block font-serif text-[22px] font-semibold tracking-[0.12em]">KLICK</span>
          <span className="mt-1 block text-[8.5px] font-medium tracking-[0.34em]">EXECUTIVE COLLECTION</span>
        </span>
      )}
    </PreviewLink>
  );
}

import { useState } from 'react';
import { useContent } from '../../context/ContentContext';
import { FALLBACK_IMG, managedImageSet } from '../../lib/media';
import { canUseHomepageMedia } from '../../lib/homepageMedia';

interface Props {
  mediaId?: string;
  width?: number; // requested delivery width (Cloudinary)
  className?: string;
  eager?: boolean;
  sizes?: string;
  style?: React.CSSProperties;
  homepageMedia?: boolean;
}

/**
 * The ONLY way components render CMS images. Resolves a media id → URL through the media collection,
 * lazy-loads by default, and falls back gracefully if the file is missing.
 * Replacing a media record in the CMS updates every <Img> that references the id.
 */
export default function Img({ mediaId, width = 900, className = '', eager, sizes, style, homepageMedia }: Props) {
  const { img, alt, media } = useContent();
  const [failedSource, setFailedSource] = useState<string>();
  const allowed = !homepageMedia || (mediaId && canUseHomepageMedia(mediaId, media[mediaId]?.url));
  const source = allowed ? img(mediaId, width) : undefined;
  const src = source && source !== failedSource ? source : FALLBACK_IMG;
  const altText = alt(mediaId);
  const record = mediaId ? media[mediaId] : undefined;
  const useCrop = className.includes('object-cover') && !/object-(center|top|bottom|left|right)/.test(className);
  const desktop = src !== FALLBACK_IMG ? managedImageSet(record, width, 'desktop', useCrop) : undefined;
  const mobile = desktop ? managedImageSet(record, width, 'mobile', useCrop) : undefined;
  const responsiveSizes = sizes ?? Math.round(width / 2) + 'px';
  const focal = (viewport: 'mobile' | 'desktop') => {
    const crop = record?.crop?.[viewport];
    return crop && [crop.x, crop.y].every((point) => Number.isInteger(point) && point >= 0 && point <= 100)
      ? crop.x + '% ' + crop.y + '%' : '50% 50%';
  };
  const focalStyle = useCrop && desktop && record?.crop ? {
    '--asset-focus-mobile': focal('mobile'),
    '--asset-focus-desktop': focal('desktop'),
  } as React.CSSProperties : undefined;
  const image = (
    <img
      src={src}
      alt={typeof altText === 'string' ? altText : ''}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      sizes={desktop ? responsiveSizes : sizes}
      srcSet={desktop}
      onError={() => { if (source === src) setFailedSource(source); }}
      style={focalStyle ? { ...focalStyle, ...style } : style}
      draggable={false}
      className={focalStyle ? className + ' object-[var(--asset-focus-mobile)] md:object-[var(--asset-focus-desktop)]' : className}
    />
  );
  return mobile && mobile !== desktop ? <picture className="contents">
    <source media="(max-width: 767px)" srcSet={mobile} sizes={responsiveSizes} />
    {image}
  </picture> : image;
}

import { useState } from 'react';
import { useContent } from '../../context/ContentContext';
import { FALLBACK_IMG } from '../../lib/media';

interface Props {
  mediaId?: string;
  width?: number; // requested delivery width (Cloudinary)
  className?: string;
  eager?: boolean;
  sizes?: string;
  style?: React.CSSProperties;
}

/**
 * The ONLY way components render CMS images. Resolves a media id → URL through the media collection,
 * lazy-loads by default, and falls back gracefully if the file is missing.
 * Replacing a media record in the CMS updates every <Img> that references the id.
 */
export default function Img({ mediaId, width = 900, className = '', eager, sizes, style }: Props) {
  const { img, alt } = useContent();
  const [failedSource, setFailedSource] = useState<string>();
  const source = img(mediaId, width);
  const src = source && source !== failedSource ? source : FALLBACK_IMG;
  const altText = alt(mediaId);
  return (
    <img
      src={src}
      alt={typeof altText === 'string' ? altText : ''}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      sizes={sizes}
      onError={() => { if (source === src) setFailedSource(source); }}
      style={style}
      draggable={false}
      className={className}
    />
  );
}

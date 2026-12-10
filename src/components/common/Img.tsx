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
  const [failed, setFailed] = useState(false);
  const src = failed ? FALLBACK_IMG : img(mediaId, width) ?? FALLBACK_IMG;
  return (
    <img
      src={src}
      alt={alt(mediaId)}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      sizes={sizes}
      onError={() => setFailed(true)}
      style={style}
      draggable={false}
      className={className}
    />
  );
}

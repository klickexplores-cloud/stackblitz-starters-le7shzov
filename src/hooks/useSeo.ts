import { useEffect } from 'react';

interface Seo { title?: string; description?: string; image?: string; type?: string }

/** Sets title + description + Open Graph tags per page. CMS-managed values are passed in by the caller. */
export function useSeo({ title, description, image, type = 'website' }: Seo) {
  useEffect(() => {
    const full = title ? `${title} | Klick Executive Collection` : 'Klick Executive Collection — Premium Menswear';
    document.title = full;
    const set = (attr: 'name' | 'property', key: string, val?: string) => {
      let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
      if (!val) { el?.remove(); return; }
      if (!el) { el = document.createElement('meta'); el.setAttribute(attr, key); document.head.appendChild(el); }
      el.setAttribute('content', val);
    };
    set('name', 'description', description);
    set('property', 'og:title', full);
    set('property', 'og:description', description);
    set('property', 'og:type', type);
    set('property', 'og:url', window.location.href);
    set('property', 'og:image', image && !image.startsWith('data:') ? image : undefined);
    set('name', 'twitter:card', image ? 'summary_large_image' : 'summary');
  }, [title, description, image, type]);
}

import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useContent } from '../../context/ContentContext';
import { brandingImage } from '../../lib/siteSettings';
import Header from './Header';
import Footer from './Footer';
import WhatsAppFloat from './WhatsAppFloat';

export default function Layout() {
  const { pathname } = useLocation();
  const { mode, settings, media, img } = useContent();
  const favicon = settings.brandMedia?.favicon;
  const faviconUrl = favicon && brandingImage(media[favicon]?.url) ? img(favicon) : undefined;
  useEffect(() => { window.scrollTo({ top: 0 }); }, [pathname]);
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) return;
    link.setAttribute('href', '/favicon.png');
    link.type = 'image/png';
    if (!faviconUrl) return;
    const image = new Image();
    image.onload = () => { link.removeAttribute('type'); link.href = faviconUrl; };
    image.src = faviconUrl;
    return () => { image.onload = null; };
  }, [faviconUrl]);

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:bg-white focus:px-4 focus:py-2">Skip to content</a>
      <Header />
      {mode === 'demo' && (
        <div className="bg-gold/20 px-4 py-1.5 text-center text-[11px] uppercase tracking-[0.14em]" role="note">
          Demo mode — Firebase isn't configured, so you're seeing sample data and placeholder images.
        </div>)}
      <main id="main" className="min-h-[60vh]"><div key={pathname} className="page-enter"><Outlet /></div></main>
      <Footer />
      <WhatsAppFloat />
    </>
  );
}

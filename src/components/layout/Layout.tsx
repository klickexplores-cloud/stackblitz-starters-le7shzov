import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useContent } from '../../context/ContentContext';
import Header from './Header';
import Footer from './Footer';
import WhatsAppFloat from './WhatsAppFloat';

export default function Layout() {
  const { pathname } = useLocation();
  const { mode } = useContent();
  useEffect(() => { window.scrollTo({ top: 0 }); }, [pathname]);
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

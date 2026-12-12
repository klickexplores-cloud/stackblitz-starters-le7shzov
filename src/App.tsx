import { lazy, Suspense, type ReactNode } from 'react';
import { Route, Routes } from 'react-router-dom';
import ContentStatus from './components/common/ContentStatus';
import { GridSkeleton } from './components/common/ui';
import type { ContentKey } from './services/contentSource';
import Layout from './components/layout/Layout';
import Home from './pages/Home';
import ShopPage from './pages/ShopPage';
import CollectionPage from './pages/CollectionPage';
import ProductDetail from './pages/ProductDetail';
import CartPage from './pages/CartPage';
import InfoPage from './pages/InfoPage';
import ContactPage from './pages/ContactPage';
import { CheckoutPending, NotFound } from './pages/Misc';

const AdminPage = lazy(() => import('./pages/AdminPage'));
const catalogue: ContentKey[] = ['categories', 'products', 'media'];

function catalogueRoute(page: ReactNode, keys = catalogue, skeletonCount?: number) {
  return (
    <ContentStatus keys={keys} loading={<div className="container-x py-12" role="status" aria-label="Loading"><GridSkeleton n={skeletonCount} /></div>}>
      {page}
    </ContentStatus>
  );
}

function infoRoute(slug: string) {
  return (
    <ContentStatus keys={['pages']} loading={<div className="container-x py-20" role="status" aria-label="Loading page"><div className="skeleton h-10 w-1/3" /></div>}>
      <InfoPage slug={slug} />
    </ContentStatus>
  );
}

export default function App() {
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route path="admin" element={<AdminPage />} />
        <Route path="admin/login" element={<AdminPage />} />
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="shop" element={catalogueRoute(<ShopPage />)} />
          <Route path="collections/:slug" element={catalogueRoute(<CollectionPage />)} />
          <Route path="products/:slug" element={catalogueRoute(<ProductDetail />, catalogue, 4)} />
          <Route path="cart" element={catalogueRoute(<CartPage />, ['products'])} />
          <Route path="checkout" element={<CheckoutPending />} />
          <Route path="contact" element={<ContactPage />} />
          <Route path="about" element={infoRoute('about')} />
          <Route path="faq" element={infoRoute('faq')} />
          <Route path="privacy-policy" element={infoRoute('privacy-policy')} />
          <Route path="terms" element={infoRoute('terms')} />
          <Route path="shipping-returns" element={infoRoute('shipping-returns')} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

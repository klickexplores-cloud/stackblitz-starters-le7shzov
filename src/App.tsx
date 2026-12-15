import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, createRoutesFromElements, Route, RouterProvider } from 'react-router-dom';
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
import { NotFound } from './pages/Misc';

const Checkout = lazy(() => import('./pages/Checkout'));
const AdminOrders = lazy(() => import('./components/admin/AdminOrders'));

const AdminPage = lazy(() => import('./pages/AdminPage'));
const AdminDashboard = lazy(() => import('./components/admin/AdminDashboard'));
const AdminPages = lazy(() => import('./components/admin/AdminPages'));
const PageEditor = lazy(() => import('./components/admin/PageEditor'));
const MediaLibrary = lazy(() => import('./components/admin/MediaLibrary'));
const AdminProducts = lazy(() => import('./components/admin/AdminProducts'));
const WebsiteSettings = lazy(() => import('./components/admin/WebsiteSettings'));
const HomepageBuilder = lazy(() => import('./components/admin/HomepageBuilder'));
const ProductEditor = lazy(() => import('./components/admin/ProductEditor'));
const catalogue: ContentKey[] = ['categories', 'products', 'media'];

function catalogueRoute(page: ReactNode, keys = catalogue, skeletonCount?: number) {
  return (
    <ContentStatus keys={keys} loading={<div className="container-x py-12" role="status" aria-label="Loading"><GridSkeleton n={skeletonCount} /></div>}>
      {page}
    </ContentStatus>
  );
}

function infoRoute(slug?: string) {
  return (
    <ContentStatus keys={['pages']} loading={<div className="container-x py-20" role="status" aria-label="Loading page"><div className="skeleton h-10 w-1/3" /></div>}>
      <InfoPage slug={slug} />
    </ContentStatus>
  );
}

const router = createBrowserRouter(createRoutesFromElements(
  <>
    <Route path="admin" element={<AdminPage />}>
      <Route index element={<AdminDashboard />} />
      <Route path="login" element={null} />
      <Route path="products" element={<AdminProducts />} />
      <Route path="products/create" element={<ProductEditor create />} />
      <Route path="products/edit/:id" element={<ProductEditor />} />
      <Route path="homepage" element={<HomepageBuilder />} />
      <Route path="orders" element={<AdminOrders />} />
      <Route path="media" element={<MediaLibrary />} />
      <Route path="settings" element={<WebsiteSettings />} />
      <Route path="pages" element={<AdminPages />} />
      <Route path="pages/create" element={<PageEditor create />} />
      <Route path="pages/edit/:id" element={<PageEditor />} />
    </Route>
    <Route element={<Layout />}>
      <Route index element={<Home />} />
      <Route path="shop" element={catalogueRoute(<ShopPage />)} />
      <Route path="collections/:slug" element={catalogueRoute(<CollectionPage />)} />
      <Route path="products/:slug" element={catalogueRoute(<ProductDetail />, catalogue, 4)} />
      <Route path="cart" element={<CartPage />} />
      <Route path="checkout" element={<Checkout />} />
      <Route path="checkout/return" element={<Checkout returned />} />
      <Route path="contact" element={<ContactPage />} />
      <Route path="about" element={infoRoute('about')} />
      <Route path="faq" element={infoRoute('faq')} />
      <Route path="privacy-policy" element={infoRoute('privacy-policy')} />
      <Route path="terms" element={infoRoute('terms')} />
      <Route path="shipping-returns" element={infoRoute('shipping-returns')} />
      <Route path=":slug" element={infoRoute()} />
      <Route path="*" element={<NotFound />} />
    </Route>
  </>,
));

export default function App() {
  return (
    <Suspense fallback={null}>
      <RouterProvider router={router} />
    </Suspense>
  );
}

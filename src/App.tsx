import { Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import Layout from './components/layout/Layout';
import Home from './pages/Home';
import ShopPage from './pages/ShopPage';
import CollectionPage from './pages/CollectionPage';
import ProductDetail from './pages/ProductDetail';
import CartPage from './pages/CartPage';
import InfoPage from './pages/InfoPage';
import ContactPage from './pages/ContactPage';
import { CheckoutPending, NotFound } from './pages/Misc';

export default function App() {
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="shop" element={<ShopPage />} />
          <Route path="collections/:slug" element={<CollectionPage />} />
          <Route path="products/:slug" element={<ProductDetail />} />
          <Route path="cart" element={<CartPage />} />
          <Route path="checkout" element={<CheckoutPending />} />
          <Route path="contact" element={<ContactPage />} />
          <Route path="about" element={<InfoPage slug="about" />} />
          <Route path="faq" element={<InfoPage slug="faq" />} />
          <Route path="privacy-policy" element={<InfoPage slug="privacy-policy" />} />
          <Route path="terms" element={<InfoPage slug="terms" />} />
          <Route path="shipping-returns" element={<InfoPage slug="shipping-returns" />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import StagingAccess from './components/StagingAccess';
import { connections } from './lib/connections';
import App from './App';
import { ContentProvider } from './context/ContentContext';
import { CartProvider } from './context/CartContext';
import '@fontsource/cormorant-garamond/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/inter/300.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import './styles/index.css';

const storefront = (
  <ContentProvider>
    <CartProvider>
      <App />
    </CartProvider>
  </ContentProvider>
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {connections.profile === 'staging' ? <StagingAccess>{storefront}</StagingAccess> : storefront}
  </StrictMode>,
);

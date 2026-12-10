import type { SiteSettings } from '../types';

/** Neutral fallbacks used before/without a Firestore `site_settings/main` document. No demo contact data. */
export const defaultSettings: SiteSettings = {
  brandName: 'Klick Executive Collection',
  tagline: 'Premium menswear',
  announcement: [],
  contact: { email: '', phone: '', whatsapp: '', address: '' },
  social: {},
  navigation: [
    { label: 'New Arrivals', href: '/collections/new-arrivals' },
    { label: 'Shop', href: '/shop' },
    { label: 'Collections', href: '/shop', dropdown: 'collections' },
    { label: 'Sale', href: '/collections/promotions' },
  ],
  currency: 'GHS',
};

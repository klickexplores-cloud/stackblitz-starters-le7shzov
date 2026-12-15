import type { InfoBlock } from '../lib/infoContent';

export type Status = 'draft' | 'published';

export interface Media {
  id: string;
  name: string;
  url: string;
  publicId?: string; // Cloudinary public id (used for replace/delete)
  alt: string;
  folder?: string;
  width?: number;
  height?: number;
  managed?: boolean;
  selectable?: boolean;
  bytes?: number;
  format?: string;
  crop?: Record<'desktop' | 'mobile', { ratio: 'original' | 'square' | 'portrait' | 'landscape'; x: number; y: number }>;
  version: number; // bumped on replace → cache-busts every consumer
}

export interface SizeOption { label: string; stock: number }
export interface VariantStock { size: string; colour: string; stock: number }
export interface ColourOption { name: string; hex: string }

export interface Product {
  id: string;
  slug: string;
  name: string;
  description: string;
  categoryId: string;
  price: number; // GHS, major units
  salePrice?: number | null;
  imageIds: string[]; // ordered media ids; [0] primary, [1] hover image
  sizes: SizeOption[];
  colours: ColourOption[];
  variantStock?: VariantStock[];
  specs: { label: string; value: string }[];
  featured?: boolean;
  bestSeller?: boolean;
  isNew?: boolean;
  status: Status;
  seo?: { title?: string; description?: string; ogImageId?: string };
  createdAt?: number;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  imageId?: string;
  order: number;
  visible: boolean;
  /** 'smart' categories collect products by rule instead of by categoryId */
  rule?: 'new' | 'sale' | 'bestseller' | 'featured';
  description?: string;
}

export interface SettingsLink { label: string; href: string; hidden?: boolean }
export interface NavItem extends SettingsLink { dropdown?: 'collections'; mobile?: boolean; desktop?: boolean }
export type FooterGroup = 'shop' | 'help' | 'contact';
export interface FooterSettings {
  order?: FooterGroup[];
  headings?: Partial<Record<FooterGroup, string>>;
  shopLinks?: SettingsLink[];
  helpLinks?: SettingsLink[];
  copyright?: string;
  newsletter?: boolean;
}

export interface SiteSettings {
  brandName: string;
  tagline: string;
  logoUrl?: string; // optional CMS override of /logo-color.png
  brandMedia?: { primary?: string; reversed?: string; favicon?: string };
  announcement: string[];
  contact: { email: string; phone: string; whatsapp: string; address: string; hours?: string };
  social: { instagram?: string; facebook?: string; tiktok?: string };
  navigation: NavItem[];
  mobileCollections?: boolean;
  footer?: FooterSettings;
  whatsapp?: { visible?: boolean; message?: 'enquiry' | 'styling' | 'order' };
  currency: string;
  freeDeliveryThreshold?: number;
  theme?: {
    burgundy?: string; cream?: string; gold?: string;
    heading?: 'signature' | 'classic'; body?: 'signature' | 'system'; buttons?: 'signature' | 'soft' | 'square';
  };
}

export type SectionType =
  | 'hero_split' | 'product_row' | 'editorial_tiles' | 'category_tiles'
  | 'promo_banner' | 'brand_intro' | 'newsletter';

export interface Cta { label: string; href: string }
export interface HomepageSection {
  id: string;
  type: SectionType;
  order: number;
  visible: boolean;
  status: Status;
  config: Record<string, any>;
}

export interface InfoPage { id: string; slug: string; title: string; body: string; status: Status; blocks?: InfoBlock[] | string; aliases?: string[] }

export interface ContentState {
  settings: SiteSettings;
  categories: Category[];
  products: Product[];
  sections: HomepageSection[];
  media: Record<string, Media>;
  pages: InfoPage[];
}

export interface CartLine {
  key: string;
  productId: string;
  name?: string;
  size: string;
  colour?: string;
  qty: number;
}

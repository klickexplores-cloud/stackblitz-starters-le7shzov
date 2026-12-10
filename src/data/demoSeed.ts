/**
 * DEMO SEED — used ONLY when Firebase env vars are missing (local review / first run).
 * Once Firebase is configured the storefront reads exclusively from Firestore, and the CMS (Phase 4)
 * owns all of this content. Nothing in components references these records directly.
 */
import type { Category, ContentState, HomepageSection, Media, Product } from '../types';
import { editorialShot, productShot, wideShot } from './placeholders';

const BURG = '#541F2B', NAVY = '#1f2a44', CHAR = '#3a3a3c', STONE = '#b9ad98', INK = '#171717', GOLD = '#C6A15B', TAN = '#8a6a4b';

const media: Record<string, Media> = {};
const addMedia = (id: string, url: string, alt: string, folder = 'demo'): string => {
  media[id] = { id, name: id, url, alt, folder, version: 1 };
  return id;
};

const catDefs: [string, string, string, string?][] = [
  // id/slug, name, glyph key, rule
  ['suits', 'Suits', 'suits'], ['blazers', 'Blazers', 'blazers'], ['formal-shirts', 'Formal Shirts', 'shirts'],
  ['trousers', 'Trousers', 'trousers'], ['waistcoats', 'Waistcoats', 'waistcoats'], ['shoes', 'Shoes', 'shoes'],
  ['ties-bow-ties', 'Ties & Bow Ties', 'ties'], ['pocket-squares', 'Pocket Squares', 'pocket-squares'],
  ['belts', 'Belts', 'belts'], ['accessories', 'Other Accessories', 'accessories'],
  ['new-arrivals', 'New Arrivals', 'suits', 'new'], ['promotions', 'Promotions & Sale', 'suits', 'sale'],
];
const categories: Category[] = catDefs.map(([id, name, glyph, rule], i) => ({
  id, slug: id, name, order: i, visible: true, rule: rule as Category['rule'],
  imageId: addMedia(`cat-${id}`, editorialShot(glyph, rule ? GOLD : BURG, name, 800, 1000), name, 'categories'),
}));

type P = [string, string, string, number, number | null, string, string[], string, ('new' | 'best' | 'feat')[]];
const sizesFor = (cat: string, soldOut = false, missing: string[] = []) => {
  const set =
    cat === 'suits' || cat === 'blazers' || cat === 'waistcoats' ? ['46', '48', '50', '52', '54']
    : cat === 'formal-shirts' ? ['S', 'M', 'L', 'XL', 'XXL']
    : cat === 'trousers' ? ['30', '32', '34', '36', '38']
    : cat === 'shoes' ? ['40', '41', '42', '43', '44', '45']
    : ['One Size'];
  return set.map((label, i) => ({ label, stock: soldOut || missing.includes(label) ? 0 : 3 + ((i * 2) % 5) }));
};
const specsFor = (cat: string) =>
  cat === 'suits' ? [{ label: 'Fit', value: 'Tailored' }, { label: 'Fabric', value: 'Wool blend' }, { label: 'Lining', value: 'Full, satin' }, { label: 'Care', value: 'Dry clean only' }]
  : cat === 'shoes' ? [{ label: 'Upper', value: 'Leather' }, { label: 'Sole', value: 'Leather' }, { label: 'Care', value: 'Wipe with a soft cloth' }]
  : [{ label: 'Fabric', value: 'Premium blend' }, { label: 'Care', value: 'See care label' }];

// id, name, category, price, sale, colourHex, colourNames, desc, flags
const defs: P[] = [
  ['ex-burgundy-2pc', 'Burgundy Executive Two-Piece', 'suits', 3200, null, BURG, ['Burgundy'], 'A tailored two-piece in a rich burgundy wool blend, cut for a confident, modern silhouette.', ['feat', 'best', 'new']],
  ['ex-midnight-3pc', 'Midnight Navy Three-Piece', 'suits', 3900, 3300, NAVY, ['Navy'], 'A complete three-piece with matching waistcoat, finished with fine pick-stitching.', ['feat', 'best']],
  ['ex-charcoal-2pc', 'Charcoal Boardroom Suit', 'suits', 2900, null, CHAR, ['Charcoal'], 'The boardroom essential in a refined charcoal. Timeless and sharp.', ['best']],
  ['ex-stone-linen', 'Stone Linen Summer Suit', 'suits', 2700, 2200, STONE, ['Stone'], 'Breathable linen blend for warm days and destination weddings.', ['new']],
  ['bl-black-peak', 'Black Peak-Lapel Blazer', 'blazers', 1650, null, INK, ['Black'], 'A statement blazer with sharp peak lapels and a structured shoulder.', ['feat', 'new']],
  ['bl-camel', 'Camel Soft-Shoulder Blazer', 'blazers', 1500, 1200, TAN, ['Camel'], 'Relaxed tailoring in warm camel, made to be worn with everything.', []],
  ['sh-white-poplin', 'White Poplin Dress Shirt', 'formal-shirts', 480, null, '#ffffff', ['White'], 'Crisp cotton poplin with a spread collar. The foundation of every look.', ['best']],
  ['sh-sky', 'Sky Blue Oxford Shirt', 'formal-shirts', 520, 390, '#a9c4e0', ['Sky Blue'], 'Soft oxford weave in classic sky blue.', []],
  ['tr-navy-pleat', 'Navy Pleated Trousers', 'trousers', 780, null, NAVY, ['Navy'], 'High-rise pleated trousers with a clean taper.', ['new']],
  ['tr-charcoal', 'Charcoal Flat-Front Trousers', 'trousers', 720, 540, CHAR, ['Charcoal'], 'Sharp flat-front trousers with a slim, comfortable leg.', []],
  ['wc-burgundy', 'Burgundy Waistcoat', 'waistcoats', 650, null, BURG, ['Burgundy'], 'A five-button waistcoat with an adjustable back strap.', ['feat']],
  ['sho-oxford-black', 'Black Leather Oxford', 'shoes', 1250, null, INK, ['Black'], 'Hand-finished leather oxfords on a leather sole.', ['best']],
  ['sho-loafer-brown', 'Brown Leather Loafer', 'shoes', 1100, 880, '#5b3a29', ['Brown'], 'A polished penny loafer in rich brown leather.', []],
  ['ti-burgundy-silk', 'Burgundy Silk Tie', 'ties', 220, null, BURG, ['Burgundy'], 'Pure silk tie with a subtle texture.', ['new']],
  ['ti-black-bow', 'Black Satin Bow Tie', 'ties', 180, null, INK, ['Black'], 'Pre-tied adjustable satin bow tie for black-tie occasions.', []],
  ['ps-gold-paisley', 'Gold Paisley Pocket Square', 'pocket-squares', 120, null, GOLD, ['Gold'], 'Hand-rolled edges with a champagne paisley print.', []],
  ['be-black-leather', 'Black Leather Dress Belt', 'belts', 350, 280, INK, ['Black'], 'Full-grain leather belt with a brushed-gold buckle.', []],
  ['ac-cufflinks', 'Gold Cufflink Set', 'accessories', 260, null, GOLD, ['Gold'], 'Polished gold-tone cufflinks in a presentation box.', ['feat']],
];

const products: Product[] = defs.map(([id, name, cat, price, sale, hex, colours, description, flags], i) => {
  const glyph = ({ 'formal-shirts': 'shirts', 'ties-bow-ties': 'ties' } as Record<string, string>)[cat] ?? cat;
  const gk = cat === 'ties' ? 'ties' : glyph;
  return {
    id, slug: id, name, description, categoryId: cat === 'ties' ? 'ties-bow-ties' : cat,
    price, salePrice: sale, status: 'published', createdAt: Date.now() - i * 86400000,
    imageIds: [
      addMedia(`${id}-1`, productShot(gk, hex, name), `${name} — front`, 'products'),
      addMedia(`${id}-2`, editorialShot(gk, hex, name), `${name} — editorial`, 'products'),
      addMedia(`${id}-3`, productShot(gk, hex, `${name} detail`), `${name} — detail`, 'products'),
    ],
    sizes: sizesFor(cat === 'ties' ? 'accessories' : cat, id === 'ps-gold-paisley', id === 'sh-white-poplin' ? ['S'] : []),
    colours: colours.map((n) => ({ name: n, hex })),
    specs: specsFor(cat),
    featured: flags.includes('feat'), bestSeller: flags.includes('best'), isNew: flags.includes('new'),
  };
});

const hero1 = addMedia('hero-1', editorialShot('suits', BURG, 'Hero · The Executive Edit', 1200, 1500), 'The Executive Edit', 'banners');
const hero2 = addMedia('hero-2', editorialShot('blazers', GOLD, 'Hero · Seasonal Offers', 1200, 1500), 'Seasonal offers', 'banners');
const ed1 = addMedia('ed-1', editorialShot('suits', BURG, 'Editorial · Suits', 1000, 1250), 'Suits editorial', 'editorial');
const ed2 = addMedia('ed-2', editorialShot('shoes', STONE, 'Editorial · Shoes', 1000, 1250), 'Shoes editorial', 'editorial');
const ed3 = addMedia('ed-3', editorialShot('ties', BURG, 'Editorial · Ties', 1000, 1250), 'Ties editorial', 'editorial');
const ed4 = addMedia('ed-4', editorialShot('belts', GOLD, 'Editorial · Accessories', 1000, 1250), 'Accessories editorial', 'editorial');
const wide = addMedia('wide-1', wideShot(BURG, 'Brand story'), 'Brand story', 'editorial');
const promo = addMedia('promo-1', wideShot('#3b1620', 'Promotion banner'), 'Promotion banner', 'banners');

const sec = (id: string, type: HomepageSection['type'], order: number, config: Record<string, any>): HomepageSection =>
  ({ id, type, order, visible: true, status: 'published', config });

const sections: HomepageSection[] = [
  sec('s1', 'hero_split', 0, { panels: [
    { mediaId: hero1, caption: 'The Executive Edit\nTailored suits in burgundy, navy and charcoal', ctaLabel: 'Shop suits', ctaHref: '/collections/suits' },
    { mediaId: hero2, caption: 'Seasonal Offers\nSelected pieces at special prices', ctaLabel: 'View offers', ctaHref: '/collections/promotions' },
  ] }),
  sec('s2', 'product_row', 1, { title: 'New Arrivals', source: 'new', limit: 4, ctaLabel: 'All new arrivals', ctaHref: '/collections/new-arrivals' }),
  sec('s3', 'category_tiles', 2, { title: 'Collections', categoryIds: ['suits', 'blazers', 'formal-shirts', 'shoes', 'ties-bow-ties', 'accessories'] }),
  sec('s4', 'product_row', 3, { title: 'Best Sellers', source: 'bestseller', limit: 4, ctaLabel: 'Shop all', ctaHref: '/shop' }),
  sec('s5', 'editorial_tiles', 4, { tiles: [
    { mediaId: ed1, caption: 'The Suit\nBuilt around you', ctaLabel: 'Shop', ctaHref: '/collections/suits' },
    { mediaId: ed2, caption: 'The Finishing\nShoes & leather', ctaLabel: 'Shop', ctaHref: '/collections/shoes' },
    { mediaId: ed3, caption: 'The Details\nTies & pocket squares', ctaLabel: 'Shop', ctaHref: '/collections/ties-bow-ties' },
    { mediaId: ed4, caption: 'The Extras\nBelts & accessories', ctaLabel: 'Shop', ctaHref: '/collections/belts' },
  ] }),
  sec('s6', 'promo_banner', 5, { mediaId: promo, heading: 'Promotions & Sale', text: 'Selected suits, shirts and accessories at reduced prices for a limited time.', ctaLabel: 'Shop the sale', ctaHref: '/collections/promotions' }),
  sec('s7', 'product_row', 6, { title: 'Featured', source: 'featured', limit: 4, ctaLabel: 'Shop all', ctaHref: '/shop' }),
  sec('s8', 'brand_intro', 7, { eyebrow: 'Klick Executive Collection', heading: 'Dressed with intent.', body: 'Klick Executive Collection is a menswear house for the man who treats presentation as part of his work. Premium suits, formalwear and accessories — tailored with precision and finished with care.', mediaId: wide }),
  sec('s9', 'newsletter', 8, { heading: 'Join the list', text: 'New arrivals, private offers and styling notes — straight to your inbox.' }),
];

export const demoState: ContentState = {
  ready: true,
  settings: {
    brandName: 'Klick Executive Collection',
    tagline: 'Premium menswear',
    announcement: ['Free delivery in Accra on orders over GH₵ 1,500', 'New arrivals every week', 'WhatsApp us for styling advice'],
    contact: { email: 'hello@example.com', phone: '+233 00 000 0000', whatsapp: '233000000000', address: 'Accra, Ghana', hours: 'Mon–Sat, 9am–6pm' },
    social: { instagram: 'https://instagram.com/', facebook: 'https://facebook.com/', tiktok: 'https://tiktok.com/' },
    navigation: [
      { label: 'New Arrivals', href: '/collections/new-arrivals' },
      { label: 'Shop', href: '/shop' },
      { label: 'Collections', href: '/shop', dropdown: 'collections' },
      { label: 'Sale', href: '/collections/promotions' },
      { label: 'About', href: '/about' },
    ],
    currency: 'GHS',
    freeDeliveryThreshold: 1500,
  },
  categories, products, sections, media,
  pages: [
    { id: 'about', slug: 'about', title: 'About Us', status: 'published', body: 'Klick Executive Collection is a premium menswear brand.\n\nReplace this text from the Admin CMS → Pages & Content.' },
    { id: 'faq', slug: 'faq', title: 'Frequently Asked Questions', status: 'published', body: 'Edit your FAQs from the Admin CMS → Pages & Content.' },
    { id: 'privacy-policy', slug: 'privacy-policy', title: 'Privacy Policy', status: 'published', body: 'Placeholder. Replace with your reviewed privacy policy from the Admin CMS.' },
    { id: 'terms', slug: 'terms', title: 'Terms & Conditions', status: 'published', body: 'Placeholder. Replace with your reviewed terms from the Admin CMS.' },
    { id: 'shipping-returns', slug: 'shipping-returns', title: 'Shipping & Returns', status: 'published', body: 'Placeholder. Replace with your shipping and returns policy from the Admin CMS.' },
  ],
};

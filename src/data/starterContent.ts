import { demoState } from './demoSeed';
import { defaultSettings } from './defaultSettings';

const productMedia = new Set(demoState.products.flatMap((product) => product.imageIds));
const editorialMedia = Object.fromEntries(Object.entries(demoState.media).filter(([id]) => !productMedia.has(id)));

export const starterHomepage = {
  sections: demoState.sections.filter((section) => ['hero_split', 'category_tiles', 'editorial_tiles', 'brand_intro'].includes(section.type)),
  categories: demoState.categories,
  media: editorialMedia,
};

export function starterDocuments() {
  const { settings, categories, products, sections, media, pages } = demoState;
  return [
    {
      path: 'site_settings/main',
      data: { ...settings, contact: defaultSettings.contact, social: {}, status: 'published' },
    },
    ...categories.map(({ rule, ...category }) => ({
      path: `categories/${category.id}`,
      data: { ...category, ...(rule ? { rule } : {}), status: 'published' },
    })),
    ...sections.map((section) => ({ path: `homepage_sections/${section.id}`, data: section })),
    ...Object.values(media).map((item) => ({
      path: `media/${item.id}`,
      data: { ...item, status: productMedia.has(item.id) ? 'draft' : 'published' },
    })),
    ...products.map((product) => ({ path: `products/${product.id}`, data: { ...product, status: 'draft' } })),
    ...pages.map((page) => ({
      path: `pages/${page.id}`,
      data: page.slug === 'about'
        ? { ...page, body: page.body.split('\n\n')[0], status: 'published' }
        : { ...page, status: 'draft' },
    })),
  ];
}

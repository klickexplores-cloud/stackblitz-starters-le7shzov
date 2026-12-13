import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false } });
after(() => server.close());
const { canRenderHomepageSection, homepageReferences, readHomepageSection, safeHomepageLink } = await server.ssrLoadModule('/src/lib/homepageContent.ts');
const section = (type, config) => ({ id: 'fixture-1', type, config, status: 'published', visible: true, order: 0 });

test('all existing homepage seed section shapes normalize and validate for publication', async () => {
  const { demoState } = await server.ssrLoadModule('/src/data/demoSeed.ts');
  const types = new Set(demoState.sections.map((item) => readHomepageSection(item, true).type));
  assert.equal(types.size, 7);
});

test('homepage schemas strip unknown internal fields and preserve manually selected product order', () => {
  const read = readHomepageSection({ ...section('product_row', {
    title: 'Selected', source: 'manual', productIds: ['p2', 'p1'], limit: 4, ctaHref: '/shop', notes: 'internal',
  }), modifiedBy: 'internal' }, true);
  assert.deepEqual(Object.keys(read).sort(), ['config', 'id', 'order', 'status', 'type', 'visible']);
  assert.equal(read.config.notes, undefined);
  assert.deepEqual(read.config.productIds, ['p2', 'p1']);
  assert.deepEqual(homepageReferences(read), { products: ['p2', 'p1'] });
  const hero = readHomepageSection(section('hero_split', { panels: [{ caption: 'Headline', mediaId: 'hero-1', stockNote: 'private', cropDesktop: 'top' }] }), true);
  assert.equal(hero.config.panels[0].stockNote, undefined);
  assert.equal(hero.config.panels[0].cropDesktop, 'top');
});

test('unsafe links, malformed panel values and unordered data are handled safely', () => {
  for (const href of ['javascript:alert(1)', '//outside.test', 'data:text/html,unsafe', 'http://outside.test', '/\\outside.test', 'https:///outside.test', 'https://user:pass@outside.test']) {
    assert.equal(safeHomepageLink(href), undefined);
  }
  assert.equal(safeHomepageLink('/collections/suits'), '/collections/suits');
  assert.equal(safeHomepageLink('https://example.test/about'), 'https://example.test/about');
  assert.deepEqual(readHomepageSection(section('editorial_tiles', { tiles: { bad: true } })).config.tiles, []);
  assert.throws(() => readHomepageSection(section('brand_intro', { mediaId: '../../secrets' }), true), /published record/);
  assert.throws(() => readHomepageSection(section('category_tiles', { categoryIds: ['same', 'same'] }), true), /unique/);
  const mixed = readHomepageSection(section('hero_split', { panels: [null] }));
  assert.equal(mixed.config.panels[0].mediaId, '');
  assert.equal(mixed.config.panels[0].caption, '');
});


test('legacy Firestore IDs survive normalization unchanged', () => {
  for (const id of ['legacy.newsletter', 'March Campaign 2026', 'collections:summer', 'éditions']) {
    const normalized = readHomepageSection({ ...section('newsletter', { heading: 'Newsletter' }), id }, true);
    assert.equal(normalized.id, id);
  }
  for (const id of ['', '.', '..', 'folder/section', '__reserved__', 'é'.repeat(751)]) {
    assert.equal(readHomepageSection({ ...section('newsletter', { heading: 'Newsletter' }), id }), undefined);
  }
});

test('visible conditional rows require matching public catalogue content', () => {
  const featured = section('product_row', { source: 'featured', title: 'Featured Products' });
  const category = { id: 'suits', slug: 'suits', name: 'Suits', visible: true };
  const article = { id: 'featured', slug: 'featured', name: 'Featured suit', price: 3200, categoryId: 'suits', featured: true, status: 'published', sizes: [], imageIds: [] };
  const check = (row, products = [], categories = []) => canRenderHomepageSection(row, products, categories, () => false);
  assert.equal(check(featured), false);
  assert.equal(check(featured, [{ ...article, featured: false }]), false);
  for (const status of ['draft', 'archived']) assert.equal(check(featured, [{ ...article, status }]), false);
  assert.equal(check(featured, [article]), true);
  assert.equal(check(section('product_row', { source: 'category', categoryId: category.id }), [article]), false);
  assert.equal(check(section('category_tiles', { categoryIds: [category.id] }), [], [{ ...category, visible: false }]), false);
  assert.equal(check(section('category_tiles', { categoryIds: [category.id] }), [], [category]), true);
  assert.equal(check(section('newsletter', { heading: '   ' })), false);
});

test('homepage publication permits HTTPS and only exact bundled starter art under its original ID', async () => {
  const { canUseHomepageMedia } = await server.ssrLoadModule('/src/lib/homepageMedia.ts');
  const { starterHomepage } = await server.ssrLoadModule('/src/data/starterContent.ts');
  const { mediaSrc } = await server.ssrLoadModule('/src/lib/media.ts');
  const approved = starterHomepage.media['hero-1'].url;
  for (const url of ['/logo-color.png', '//assets.example.test/file.jpg', 'http://example.test/file.jpg', 'javascript:alert(1)',
    'data:image/svg+xml,invalid', 'https:///example.test/photo.jpg', 'https://user:secret@example.test/image', 42, undefined]) {
    assert.equal(canUseHomepageMedia('hero-1', url), false);
  }
  assert.equal(canUseHomepageMedia('hero-1', approved), true);
  assert.equal(canUseHomepageMedia('different-record', approved), false);
  const cloudinary = 'https://res.cloudinary.com/example/image/upload/photo.jpg';
  assert.equal(canUseHomepageMedia('campaign', cloudinary), true);
  assert.equal(mediaSrc({ url: cloudinary, version: 1 }, 600),
    'https://res.cloudinary.com/example/image/upload/f_auto,q_auto,w_600,c_limit/photo.jpg?v=1');
});

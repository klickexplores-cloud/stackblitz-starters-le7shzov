import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, ws: false } });
after(() => server.close());
const { homepageReferences, readHomepageSection, safeHomepageLink } = await server.ssrLoadModule('/src/lib/homepageContent.ts');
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

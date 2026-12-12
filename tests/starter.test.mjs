import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

test('starter content preserves structure without publishing demo merchandise', async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null } });
  try {
    const { starterDocuments, starterHomepage } = await server.ssrLoadModule('/src/data/starterContent.ts');
    const documents = starterDocuments();
    const byPath = new Map(documents.map(({ path, data }) => [path, data]));
    assert.equal(documents.length, 119);
    assert.equal(byPath.size, documents.length);
    assert.doesNotMatch(JSON.stringify(byPath.get('site_settings/main')), /example\.com|233000000000/);
    assert.deepEqual(documents.filter(({ path }) => path.startsWith('homepage_sections/')).map(({ data }) => data.order),
      [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    for (const { path, data } of documents) {
      assert.deepEqual(data, JSON.parse(JSON.stringify(data)), path);
      if (path.startsWith('products/')) {
        assert.equal(data.status, 'draft');
        assert.equal(byPath.get('categories/' + data.categoryId).status, 'published');
        assert.ok(data.imageIds.every((id) => byPath.get('media/' + id).status === 'draft'));
      }
      if (path === 'pages/about') {
        assert.equal(data.status, 'published');
        assert.doesNotMatch(data.body, /Replace this text/);
      } else if (path.startsWith('pages/')) {
        assert.equal(data.status, 'draft');
      }
    }
    assert.equal(Object.keys(starterHomepage.media).length, 20);
    assert.ok(starterHomepage.sections.every(({ type }) => type !== 'product_row'));
    for (const id of Object.keys(starterHomepage.media)) assert.equal(byPath.get('media/' + id).status, 'published');
  } finally {
    await server.close();
  }
});

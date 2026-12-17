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

test('staging rehearsal matches the synthetic manifest and excludes all operational collections', async () => {
  const {readFileSync} = await import('node:fs');
  const {expectedCounts, sampleDraft} = JSON.parse(readFileSync('config/staging-fixture.json','utf8'));
  const server = await createServer({ configFile: false, server: { middlewareMode: true, watch: null } });
  try {
    const { starterDocuments } = await server.ssrLoadModule('/src/data/starterContent.ts');
    const documents = starterDocuments();
    const counts = {};
    for (const {path, data} of documents) {
      const [collection, id, ...extra] = path.split('/');
      assert.ok(id && !extra.length);
      const key = collection + '/' + data.status;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    assert.deepEqual(counts,expectedCounts);
    const sample = documents.find(({path}) => path === sampleDraft.path).data;
    assert.equal(sample.status,'draft');
    assert.equal(sample.categoryId,sampleDraft.categoryId);
    assert.equal(sample.price,sampleDraft.price);
  } finally {
    await server.close();
  }
});

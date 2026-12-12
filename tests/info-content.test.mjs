import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  findPublishedPage, legacyPageBlocks, pagePlainText, sanitizeBlocks, sanitizeHref, sanitizeRichText, validatePage,
} from '../src/lib/infoContent.ts';

test('only safe HTTP, HTTPS and same-site paths become links', () => {
  for (const value of [
    'javascript:alert(1)', ' java\nscript:alert(1)', 'data:text/html,hi', '//other.example',
    '/\\other.example', 'https://user:secret@other.example', '#fragment', 123,
  ]) assert.equal(sanitizeHref(value), undefined);
  assert.equal(sanitizeHref('/collections/suits?sort=price'), '/collections/suits?sort=price');
  assert.equal(sanitizeHref('https://example.test/help'), 'https://example.test/help');
});

test('rich text sanitation keeps only known elements, marks, alignment and safe links', () => {
  const safe = sanitizeRichText({ type: 'doc', content: [
    { type: 'script', content: [{ type: 'text', text: 'discard me' }] },
    { type: 'heading', attrs: { level: 9, textAlign: 'center', style: 'color: red', onclick: 'x' }, content: [
      { type: 'text', text: '<img onerror=alert(1)>', marks: [
        { type: 'bold' }, { type: 'unknown' }, { type: 'link', attrs: { href: 'javascript:alert(1)' } },
      ] },
    ] },
    { type: 'orderedList', attrs: { start: 4 }, content: [
      { type: 'listItem', content: [{ type: 'paragraph', content: [
        { type: 'text', text: 'Valid link', marks: [{ type: 'link', attrs: { href: '/about', onclick: 'x' } }] },
      ] }] },
    ] },
  ] });
  assert.equal(safe.content.length, 2);
  assert.deepEqual(safe.content[0], {
    type: 'heading', attrs: { textAlign: 'center', level: 2 },
    content: [{ type: 'text', text: '<img onerror=alert(1)>', marks: [{ type: 'bold' }] }],
  });
  assert.deepEqual(safe.content[1].attrs, { start: 4 });
  assert.deepEqual(safe.content[1].content[0].content[0].content[0].marks, [{ type: 'link', attrs: { href: '/about' } }]);
  assert.deepEqual(sanitizeBlocks([{ id: 'img-1', type: 'image', mediaId: 'media/other', url: 'javascript:alert(1)', caption: '', align: 'evil' }]), [
    { id: 'img-1', type: 'image', mediaId: '', caption: '', align: 'left' },
  ]);
});

test('legacy paragraphs round-trip and aliases resolve to published pages only', () => {
  const body = 'First paragraph.\n\nSecond paragraph.';
  assert.equal(pagePlainText(legacyPageBlocks(body)), body);
  const pages = [
    { slug: 'about', status: 'draft' },
    { slug: 'our-story', aliases: ['about'], status: 'published' },
  ];
  assert.equal(findPublishedPage(pages, 'about'), pages[1]);
  assert.equal(findPublishedPage([pages[0]], 'about'), undefined);
  assert.throws(() => validatePage({ title: 'Catalog', slug: 'shop', blocks: [] }), /reserved/);
  assert.throws(() => validatePage({ title: 'Bad', slug: '//example.test', blocks: [] }), /slug/);
  assert.throws(() => validatePage({ title: 'Large', slug: 'large', blocks: legacyPageBlocks('x'.repeat(200_001)) }), /too large/);
});

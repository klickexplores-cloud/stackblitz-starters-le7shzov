import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } });
after(() => server.close());
const {
  applySiteTheme, brandingImage, brandPalettes, editableSettings, isPublishedDestination, paletteErrors, settingsEmail,
  settingsHref, settingsPhone, settingsSocial, siteSettings, validateSettings,
} = await server.ssrLoadModule('/src/lib/siteSettings.ts');

test('all supported presets preserve contrast and low-contrast colours fall back at render time', () => {
  for (const palette of Object.values(brandPalettes)) assert.deepEqual(paletteErrors(palette), []);
  const styles = new Map();
  const element = { style: { setProperty: (key, value) => styles.set(key, value) }, dataset: {} };
  applySiteTheme(element, { burgundy: '#EEEEEE', heading: 'classic', body: 'system', buttons: 'soft' });
  assert.equal(styles.get('--c-burgundy'), '84 31 43');
  assert.equal(styles.get('--font-heading'), 'Georgia, serif');
  assert.equal(styles.get('--font-body'), 'system-ui, sans-serif');
  assert.equal(element.dataset.buttons, 'soft');
  applySiteTheme(element);
  assert.equal(element.dataset.buttons, 'signature');
  assert.match(styles.get('--font-heading'), /Cormorant Garamond/);
  assert.throws(() => validateSettings({ ...siteSettings({}), theme: { burgundy: '#EEEEEE' } }), /4.5:1/);
  const unsupported = siteSettings({ theme: { heading: 'url(https://example.test/font)', body: 'unknown', buttons: 'raw-css' } });
  assert.deepEqual(unsupported.theme, {});
});

test('branding images and social profiles accept only approved HTTPS destinations', () => {
  const url = 'https://res.cloudinary.com/klick/image/upload/v1/brand.png?version=2';
  assert.equal(brandingImage(url), url);
  for (const invalid of [42, null, 'http://example.test/logo.png', '//example.test/logo.png', '/logo-color.png',
    'https:///example.test/logo.png', 'https://person@example.test/logo.png', 'https://example.test/logo.svg', 'javascript:alert(1)']) {
    assert.equal(brandingImage(invalid), undefined, String(invalid));
  }
  assert.equal(settingsSocial('instagram', 'https://www.instagram.com/klick'), 'https://www.instagram.com/klick');
  assert.equal(settingsSocial('instagram', 'https://instagram.com.example.test/klick'), undefined);
  assert.equal(settingsSocial('facebook', 'https://www.facebook.com:444/profile'), undefined);
});

test('contact validation normalizes Ghanaian and international WhatsApp formats', () => {
  assert.equal(settingsPhone('024 123 4567'), '233241234567');
  assert.equal(settingsPhone('+233 (24) 123-4567'), '233241234567');
  assert.equal(settingsPhone('0044 20 7946 0958'), '442079460958');
  assert.equal(settingsPhone('233000000000'), undefined);
  assert.equal(settingsPhone('call 0241234567'), undefined);
  assert.equal(settingsEmail('sales@example.test?redirect=value'), undefined);
  assert.equal(settingsEmail('sales+shop@example.test'), 'sales+shop@example.test');
  const draft = editableSettings({ contact: { whatsapp: '024' }, social: { instagram: 'unvalidated' }, brandName: '' });
  assert.equal(draft.contact.whatsapp, '024');
  assert.equal(siteSettings(draft).contact.whatsapp, '');
  const incomplete = editableSettings({ navigation: [{ label: '', href: '/shop' }] });
  assert.deepEqual(incomplete.navigation, [{ label: '', href: '/shop' }]);
  assert.throws(() => validateSettings(incomplete), /needs a label/);
});

test('settings links resolve only supported routes and public content', () => {
  const pages = [
    { slug: 'shipping', aliases: ['shipping-returns'], status: 'published' },
    { slug: 'privacy-policy', status: 'draft' },
  ];
  const categories = [{ slug: 'suits', visible: true }, { slug: 'hidden', visible: false }];
  for (const url of ['/cart', '/shipping-returns', '/collections/suits']) assert.ok(isPublishedDestination(url, pages, categories), url);
  for (const url of ['/privacy-policy', '/collections/hidden', '/collections/missing', '/admin', '/checkout', '//evil.test',
    '/%2fexample.test', '/collections/../admin', '/shop?other=true', 'https://example.test', 'data:text/html,test']) {
    assert.equal(isPublishedDestination(url, pages, categories), false, url);
  }
  assert.equal(settingsHref('/custom_Page'), '/custom_Page');
});

test('published settings project only approved fields and retain fixed Ghana cedis', () => {
  const result = validateSettings({
    ...siteSettings({}),
    currency: 'USD',
    adminOnly: 'private',
    contact: { ...siteSettings({}).contact, primaryApiKey: 'private' },
    navigation: [{ href: '/shop', label: 'Shop', mobile: false, editorialNote: 'private' }],
    footer: { helpLinks: [{ href: '/contact', label: 'Write', hidden: true, editorialNote: 'private' }] },
  });
  assert.equal(result.currency, 'GHS');
  assert.equal(result.adminOnly, undefined);
  assert.equal(result.contact.primaryApiKey, undefined);
  assert.deepEqual(result.navigation, [{ href: '/shop', label: 'Shop', mobile: false }]);
  assert.deepEqual(result.footer.helpLinks, [{ href: '/contact', label: 'Write', hidden: true }]);
});

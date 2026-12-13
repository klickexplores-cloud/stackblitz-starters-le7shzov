import { defaultSettings } from '../data/defaultSettings';
import type { Category, FooterGroup, InfoPage, NavItem, SettingsLink, SiteSettings } from '../types';
import { findPublishedPage } from './infoContent';
import { httpsMediaUrl } from './media';
import { validLegacyProductSlug } from './productContent';

export const footerGroups: FooterGroup[] = ['shop', 'help', 'contact'];
export const footerHeadings = { shop: 'Shop', help: 'Help', contact: 'Visit & contact' };
export const storefrontRoutes = [{ label: 'Homepage', href: '/' }, { label: 'Shop all', href: '/shop' },
  { label: 'Contact us', href: '/contact' }, { label: 'Shopping bag', href: '/cart' }];
export const brandPalettes = {
  Signature: { burgundy: '#541F2B', cream: '#E9DDC9', gold: '#C6A15B' },
  Merlot: { burgundy: '#64243A', cream: '#EFE4D3', gold: '#D8A965' },
  Espresso: { burgundy: '#50342F', cream: '#F1E5D7', gold: '#D1A25F' },
};
export const whatsappMessages = { enquiry: 'General enquiry', styling: 'Styling advice', order: 'Order enquiry' };
export const socialHosts = {
  instagram: ['instagram.com', 'www.instagram.com'],
  facebook: ['facebook.com', 'www.facebook.com', 'fb.com', 'www.fb.com'],
  tiktok: ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com'],
};
export const policyLinks = [
  { href: '/faq', label: 'FAQ' }, { href: '/shipping-returns', label: 'Shipping & returns' },
  { href: '/privacy-policy', label: 'Privacy policy' }, { href: '/terms', label: 'Terms & conditions' },
];
export const navLimit = 6;
export const footerLinkLimit = 6;
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const entries = (value: unknown, max: number) => Array.isArray(value) ? value.slice(0, max) : [];
const choice = <T extends string>(value: unknown, options: readonly T[]) => options.find((item) => item === value);
const cleanHex = (value: unknown) => {
  const hex = typeof value === 'string' && /^#?[0-9a-f]{6}$/i.test(value) ? value.replace('#', '') : '';
  return hex ? '#' + hex.toUpperCase() : undefined;
};

export function settingsHref(value: unknown) {
  return typeof value === 'string' && (value === '/' || /^\/(?:collections\/)?[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(value))
    && !/^\/(?:admin|checkout)$/i.test(value) ? value : undefined;
}

export function isPublishedDestination(href: string, pages: InfoPage[], categories: Category[]) {
  if (!settingsHref(href)) return false;
  if (storefrontRoutes.some((route) => route.href === href)) return true;
  return href.startsWith('/collections/')
    ? categories.some((category) => category.visible === true && category.slug === href.slice(13))
    : Boolean(findPublishedPage(pages, href.slice(1)));
}

function navigationPath(href: string) {
  const path = href.split(/[?#]/, 1)[0].replace(/\/$/, '') || '/';
  try {
    const segments = path.split('/').map(decodeURIComponent);
    return segments.some((part) => /[/\\\s\u0000-\u001f\u007f]/.test(part)) ? '' : segments.join('/');
  } catch {
    return '';
  }
}
const legacyProductPath = (path: string) => path.startsWith('/products/') && validLegacyProductSlug(path.slice(10));

// Existing public links can be more expressive than the destinations offered by the editor.
function existingNavigationHref(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || /[\s\u0000-\u001f\u007f\\]/.test(value)) return;
  if (httpsMediaUrl(value)) return value;
  if (!value.startsWith('/') || value.startsWith('//')) return;
  const path = navigationPath(value);
  if (settingsHref(path) || legacyProductPath(path) || path === '/checkout') return value;
}

export function isPublishedNavigationDestination(href: string, pages: InfoPage[], categories: Category[], origin?: string) {
  if (!existingNavigationHref(href)) return false;
  const remote = httpsMediaUrl(href);
  if (remote && remote.origin !== origin) return true;
  const path = navigationPath(remote?.pathname ?? href);
  return path === '/checkout' || legacyProductPath(path) || isPublishedDestination(path, pages, categories);
}

export function needsNavigationReview(navigation: NavItem[]) {
  return navigation.length > navLimit || navigation.some(({ href, label }) => !settingsHref(href) || label.length > 48);
}

export function settingsPhone(value: unknown) {
  const number = typeof value === 'string' ? value.trim() : '';
  if (!/^\+?[0-9 ()-]{7,26}$/.test(number)) return;
  let digits = number.replace(/\D/g, '');
  if (digits.startsWith('00') && !number.startsWith('+')) digits = digits.slice(2);
  else if (/^0[0-9]{9}$/.test(digits) && !number.startsWith('+')) digits = '233' + digits.slice(1);
  if (!/^[1-9][0-9]{7,14}$/.test(digits) || digits.startsWith('233') && !/^233[1-9][0-9]{8}$/.test(digits)) return;
  return digits;
}

export function settingsEmail(value: unknown) {
  return typeof value === 'string' && value.length <= 254 && /^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(value)
    ? value : undefined;
}

export function settingsSocial(network: keyof typeof socialHosts, value: unknown) {
  const url = httpsMediaUrl(value);
  return url && !url.port && socialHosts[network].includes(url.hostname) && typeof value === 'string' ? value : undefined;
}

export function settingsMediaId(value: unknown) {
  return typeof value === 'string' && /^[A-Za-z0-9_.~:@+ -]{1,150}$/.test(value) && !['.', '..'].includes(value) ? value : undefined;
}

export function brandingImage(value: unknown) {
  const url = httpsMediaUrl(value);
  return url && typeof value === 'string' && value.length <= 1200 && /\.(?:png|jpe?g|webp|avif|gif|ico)$/i.test(url.pathname)
    ? value : undefined;
}

function luminance(hex: string) {
  const bytes = hex.slice(1).match(/../g)!.map((byte) => parseInt(byte, 16) / 255);
  const [r, g, b] = bytes.map((n) => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

export function contrastRatio(first: string, second: string) {
  const [a, b] = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (a + 0.05) / (b + 0.05);
}

export function paletteErrors(theme?: SiteSettings['theme']) {
  const base = brandPalettes.Signature;
  const burgundy = cleanHex(theme?.burgundy) ?? base.burgundy;
  const cream = cleanHex(theme?.cream) ?? base.cream;
  const gold = cleanHex(theme?.gold) ?? base.gold;
  return [
    [burgundy, '#FFFFFF', 'Burgundy and white'], [burgundy, cream, 'Burgundy and cream'],
    [cream, '#171717', 'Cream and charcoal'], [gold, '#171717', 'Gold and charcoal'],
  ].filter(([a, b]) => contrastRatio(a, b) < 4.5).map(([, , label]) => label);
}

function readLinks(value: unknown, { draft = false, navigation = false } = {}): NavItem[] {
  return entries(value, navigation ? Infinity : footerLinkLimit).flatMap((item) => {
    const raw = record(item);
    const labelLimit = navigation ? Infinity : 48;
    const label = draft && typeof raw.label === 'string' ? raw.label.slice(0, labelLimit) : text(raw.label, labelLimit);
    const href = navigation ? existingNavigationHref(raw.href) : settingsHref(raw.href);
    if ((!draft && !label) || !href) return [];
    return [{
      label, href,
      ...(raw.hidden === true ? { hidden: true } : {}),
      ...(raw.dropdown === 'collections' ? { dropdown: 'collections' as const } : {}),
      ...(raw.mobile === false ? { mobile: false } : {}),
      ...(raw.desktop === false ? { desktop: false } : {}),
    }];
  });
}

export function siteSettings(value: unknown): SiteSettings {
  const data = record(value);
  const contact = record(data.contact);
  const social = record(data.social);
  const brand = record(data.brandMedia);
  const footer = record(data.footer);
  const headings = record(footer.headings);
  const order = Array.isArray(footer.order) ? footer.order.filter((group): group is FooterGroup => footerGroups.includes(group)) : [];
  const theme = record(data.theme);
  const whatsapp = record(data.whatsapp);
  const amount = data.freeDeliveryThreshold;
  const legacyLogo = typeof data.logoUrl === 'string' && (data.logoUrl === '/logo-color.png' || httpsMediaUrl(data.logoUrl))
    ? data.logoUrl : undefined;
  return {
    brandName: text(data.brandName, 100) || defaultSettings.brandName,
    tagline: typeof data.tagline === 'string' ? text(data.tagline, 200) : defaultSettings.tagline,
    announcement: entries(data.announcement, 4).map((item) => text(item, 150)).filter(Boolean),
    contact: {
      email: settingsEmail(contact.email) ?? '', phone: settingsPhone(contact.phone) ? text(contact.phone, 26) : '',
      whatsapp: settingsPhone(contact.whatsapp) ?? '',
      address: text(contact.address, 300), hours: text(contact.hours, 150),
    },
    social: Object.fromEntries(Object.keys(socialHosts).flatMap((key) => {
      const network = key as keyof typeof socialHosts;
      const url = settingsSocial(network, social[network]);
      return url ? [[network, url]] : [];
    })),
    navigation: Array.isArray(data.navigation) ? readLinks(data.navigation, { navigation: true }) : defaultSettings.navigation,
    currency: 'GHS',
    ...(legacyLogo ? { logoUrl: legacyLogo } : {}),
    ...(typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && amount <= 1_000_000 ? { freeDeliveryThreshold: amount } : {}),
    ...(data.brandMedia ? { brandMedia: Object.fromEntries(['primary', 'reversed', 'favicon'].flatMap((key) => {
      const id = settingsMediaId(brand[key]);
      return id ? [[key, id]] : [];
    })) } : {}),
    ...(data.mobileCollections === false ? { mobileCollections: false } : {}),
    ...(data.footer ? { footer: {
      ...(order.length === 3 && new Set(order).size === 3 ? { order } : {}),
      headings: Object.fromEntries(footerGroups.flatMap((group) => text(headings[group], 60) ? [[group, text(headings[group], 60)]] : [])),
      ...(Array.isArray(footer.shopLinks) ? { shopLinks: readLinks(footer.shopLinks).map(footerLink) } : {}),
      ...(Array.isArray(footer.helpLinks) ? { helpLinks: readLinks(footer.helpLinks).map(footerLink) } : {}),
      copyright: text(footer.copyright, 150), newsletter: footer.newsletter === true,
    } } : {}),
    ...(data.whatsapp ? { whatsapp: { visible: whatsapp.visible !== false,
      message: choice(whatsapp.message, ['enquiry', 'styling', 'order']) ?? 'enquiry' } } : {}),
    ...(data.theme ? { theme: Object.fromEntries(Object.entries({
      burgundy: cleanHex(theme.burgundy), cream: cleanHex(theme.cream), gold: cleanHex(theme.gold),
      heading: choice(theme.heading, ['signature', 'classic']), body: choice(theme.body, ['signature', 'system']),
      buttons: choice(theme.buttons, ['signature', 'soft', 'square']),
    }).filter(([, field]) => field !== undefined)) } : {}),
  };
}

function footerLink({ label, href, hidden }: SettingsLink): SettingsLink {
  return { label, href, ...(hidden ? { hidden } : {}) };
}

export function validateSettings(value: SiteSettings) {
  const checked = siteSettings(value);
  if (value.navigation.length > navLimit || [value.footer?.shopLinks, value.footer?.helpLinks].some((items) => items && items.length > footerLinkLimit)) {
    throw new Error('Review the navigation and footer links before publishing. Use up to six links in each group.');
  }
  if (!value.brandName.trim()) throw new Error('Enter a brand name.');
  const problems = paletteErrors(value.theme);
  if (problems.length) throw new Error('Choose colours with at least 4.5:1 contrast for ' + problems.join(', ') + '.');
  for (const key of ['burgundy', 'cream', 'gold'] as const) {
    if (value.theme?.[key] && !cleanHex(value.theme[key])) throw new Error('Enter valid six-digit colour values.');
  }
  if (value.contact.email.trim() && !checked.contact.email) throw new Error('Enter a valid business email address.');
  if (value.contact.phone.trim() && !checked.contact.phone || value.contact.whatsapp.trim() && !checked.contact.whatsapp) {
    throw new Error('Enter a valid Ghanaian number or an international number with its country code.');
  }
  if (Object.values(value.brandMedia ?? {}).some((id) => id && !settingsMediaId(id))) throw new Error('Review the brand image selections.');
  for (const key of Object.keys(socialHosts) as (keyof typeof socialHosts)[]) {
    if (value.social[key]?.trim() && !checked.social[key]) throw new Error('Enter an approved HTTPS profile URL for ' + key + '.');
  }
  for (const list of [value.navigation, value.footer?.shopLinks, value.footer?.helpLinks]) {
    if (list?.some((link) => !link.label.trim() || link.label.trim().length > 48 || !settingsHref(link.href))) {
      throw new Error('Review legacy links before publishing. Every link needs a label of up to 48 characters and an approved destination.');
    }
  }
  if (value.freeDeliveryThreshold !== undefined && checked.freeDeliveryThreshold === undefined) {
    throw new Error('Enter a delivery threshold between GH₵0 and GH₵1,000,000.');
  }
  const phone = settingsPhone(value.contact.phone);
  checked.contact.phone = phone ? '+' + phone : '';
  return checked;
}

const rgbChannels = (hex: string) => hex.slice(1).match(/../g)!.map((byte) => parseInt(byte, 16));
const footerBackground = '#171717';

// Keep the intended muted tone when it passes. Otherwise increase its opacity until
// the composited colour meets normal-text AA contrast against the footer surface.
export function footerTextColor(cream: string, minimumOpacity: number) {
  const foreground = rgbChannels(cream);
  const background = rgbChannels(footerBackground);
  for (let opacity = minimumOpacity; opacity <= 100; opacity += 1) {
    const blended = '#' + foreground.map((value, index) =>
      Math.round((value * opacity + background[index] * (100 - opacity)) / 100).toString(16).padStart(2, '0')).join('');
    if (contrastRatio(blended, footerBackground) >= 4.5) return blended;
  }
  return brandPalettes.Signature.cream;
}

export function applySiteTheme(element: HTMLElement, theme?: SiteSettings['theme']) {
  // Older or directly edited records with insufficient contrast use the established palette.
  const palette = paletteErrors(theme).length ? brandPalettes.Signature : { ...brandPalettes.Signature, ...theme };
  for (const name of ['burgundy', 'cream', 'gold'] as const) {
    const hex = cleanHex(palette[name]) ?? brandPalettes.Signature[name];
    element.style.setProperty('--c-' + name, rgbChannels(hex).join(' '));
  }
  const cream = cleanHex(palette.cream) ?? brandPalettes.Signature.cream;
  for (const [name, opacity] of [['muted', 50], ['intro', 70], ['contact', 75]] as const) {
    element.style.setProperty('--c-footer-' + name, rgbChannels(footerTextColor(cream, opacity)).join(' '));
  }
  element.style.setProperty('--font-heading', theme?.heading === 'classic' ? 'Georgia, serif' : '"Cormorant Garamond", Georgia, serif');
  element.style.setProperty('--font-body', theme?.body === 'system'
    ? 'system-ui, sans-serif' : 'Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif');
  element.dataset.buttons = theme?.buttons === 'soft' || theme?.buttons === 'square' ? theme.buttons : 'signature';
}

export function editableSettings(value: unknown) {
  const settings = siteSettings(value);
  const raw = record(value);
  const contact = record(raw.contact);
  const social = record(raw.social);
  const theme = record(raw.theme);
  for (const key of ['phone', 'whatsapp', 'email'] as const) {
    if (typeof contact[key] === 'string') settings.contact[key] = contact[key];
  }
  for (const key of Object.keys(socialHosts) as (keyof typeof socialHosts)[]) {
    if (typeof social[key] === 'string') settings.social[key] = social[key];
  }
  for (const key of ['burgundy', 'cream', 'gold'] as const) {
    if (typeof theme[key] === 'string') settings.theme = { ...settings.theme, [key]: theme[key] };
  }
  if (typeof raw.brandName === 'string') settings.brandName = raw.brandName;
  if (Array.isArray(raw.navigation)) settings.navigation = readLinks(raw.navigation, { navigation: true, draft: true });
  const footer = record(raw.footer);
  for (const key of ['shopLinks', 'helpLinks'] as const) {
    if (Array.isArray(footer[key])) settings.footer = { ...settings.footer, [key]: readLinks(footer[key], { draft: true }).map(footerLink) };
  }
  return settings;
}

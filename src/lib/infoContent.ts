export type Alignment = 'left' | 'center' | 'right';
export type RichMark = { type: 'bold' | 'italic' | 'underline' | 'strike' | 'link'; attrs?: { href: string } };
export type RichNode = {
  type: 'doc' | 'paragraph' | 'heading' | 'bulletList' | 'orderedList' | 'listItem' | 'text' | 'hardBreak';
  text?: string;
  marks?: RichMark[];
  attrs?: { level?: number; textAlign?: Alignment; start?: number };
  content?: RichNode[];
};

export type InfoBlock =
  | { id: string; type: 'text'; content: RichNode }
  | { id: string; type: 'image'; mediaId: string; caption: string; align: Alignment };

export interface PageFields {
  title: string;
  slug: string;
  blocks: InfoBlock[];
}

export const informationPages = [
  ['about', 'About Us'],
  ['faq', 'Frequently Asked Questions'],
  ['shipping-returns', 'Shipping and Returns'],
  ['privacy-policy', 'Privacy Policy'],
  ['terms', 'Terms and Conditions'],
] as const;

export const maxBlocks = 50;
export const maxPageBytes = 200_000;
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const reservedSlugs = new Set(['admin', 'shop', 'collections', 'products', 'cart', 'checkout', 'contact']);

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
}

export function sanitizeHref(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const href = value.trim();
  if (!href || href.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(href)) return undefined;
  if (href.startsWith('/') && !href.startsWith('//')) return href;
  if (!/^https?:\/\//i.test(href)) return undefined;
  try {
    const url = new URL(href);
    return url.hostname && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function alignment(value: unknown): Alignment {
  return value === 'center' || value === 'right' ? value : 'left';
}

function sanitizeMarks(value: unknown): RichMark[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const marks = new Map<RichMark['type'], RichMark>();
  for (const item of value.slice(0, 10)) {
    const { type, attrs } = object(item);
    if (type === 'bold' || type === 'italic' || type === 'underline' || type === 'strike') marks.set(type, { type });
    if (type === 'link') {
      const href = sanitizeHref(object(attrs).href);
      if (href) marks.set(type, { type, attrs: { href } });
    }
  }
  return marks.size ? [...marks.values()] : undefined;
}

const blockNodes: RichNode['type'][] = ['paragraph', 'heading', 'bulletList', 'orderedList'];
const inlineNodes: RichNode['type'][] = ['text', 'hardBreak'];

export function sanitizeRichText(input: unknown): RichNode {
  let remaining = 12_000;

  function children(value: unknown, types: RichNode['type'][], depth: number): RichNode[] {
    if (depth > 24 || !Array.isArray(value)) return [];
    const result: RichNode[] = [];
    for (const candidate of value) {
      if (--remaining < 0) break;
      const node = object(candidate);
      const type = node.type as RichNode['type'];
      if (!types.includes(type)) continue;
      const attr = object(node.attrs);
      switch (type) {
        case 'text': {
          if (typeof node.text === 'string' && node.text) {
            const marks = sanitizeMarks(node.marks);
            result.push({ type, text: node.text, ...(marks ? { marks } : {}) });
          }
          break;
        }
        case 'hardBreak':
          result.push({ type });
          break;
        case 'paragraph':
        case 'heading': {
          const attrs: RichNode['attrs'] = { textAlign: alignment(attr.textAlign) };
          if (type === 'heading') attrs.level = attr.level === 3 || attr.level === 4 ? attr.level : 2;
          result.push({ type, attrs, content: children(node.content, inlineNodes, depth + 1) });
          break;
        }
        case 'listItem': {
          const content = children(node.content, ['paragraph', 'bulletList', 'orderedList'], depth + 1);
          if (content[0]?.type !== 'paragraph') content.unshift({ type: 'paragraph' });
          result.push({ type, content });
          break;
        }
        case 'bulletList':
        case 'orderedList': {
          const content = children(node.content, ['listItem'], depth + 1);
          if (!content.length) break;
          const start = typeof attr.start === 'number' && Number.isInteger(attr.start) && attr.start > 0 && attr.start <= 9999
            ? attr.start : 1;
          result.push(type === 'orderedList' ? { type, content, attrs: { start } } : { type, content });
          break;
        }
      }
    }
    return result;
  }

  const content = children(object(input).content, blockNodes, 0);
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}

export function sanitizeBlocks(value: unknown): InfoBlock[] {
  if (!Array.isArray(value)) return [];
  const result: InfoBlock[] = [];
  const seen = new Set<string>();
  for (const item of value.slice(0, maxBlocks)) {
    const block = object(item);
    if (typeof block.id !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(block.id) || seen.has(block.id)) continue;
    if (block.type === 'text') result.push({ id: block.id, type: 'text', content: sanitizeRichText(block.content) });
    if (block.type === 'image') {
      result.push({
        id: block.id, type: 'image', align: alignment(block.align),
        mediaId: typeof block.mediaId === 'string' && !block.mediaId.includes('/') ? block.mediaId.slice(0, 1500) : '',
        caption: typeof block.caption === 'string' ? block.caption.slice(0, 500) : '',
      });
    }
    seen.add(block.id);
  }
  return result;
}

export function readPageBlocks(value: unknown): InfoBlock[] | undefined {
  if (typeof value === 'string') {
    if (value.length > maxPageBytes) return undefined;
    try { value = JSON.parse(value); } catch { return undefined; }
  }
  return Array.isArray(value) ? sanitizeBlocks(value) : undefined;
}

export function legacyPageBlocks(body: unknown): InfoBlock[] {
  if (typeof body !== 'string' || !body) return [];
  return [{
    id: 'legacy-text', type: 'text', content: {
      type: 'doc',
      content: body.split(/\n{2,}/).map((paragraph) => ({
        type: 'paragraph',
        content: paragraph ? [{ type: 'text', text: paragraph }] : [],
      })),
    },
  }];
}

function nodeText(node: RichNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const separator = node.type === 'paragraph' || node.type === 'heading' ? '' : '\n\n';
  return node.content?.map(nodeText).join(separator) ?? '';
}

export function pagePlainText(blocks: InfoBlock[]) {
  return blocks.map((block) => block.type === 'text' ? nodeText(block.content) : block.caption).filter(Boolean).join('\n\n');
}

export function validatePage(fields: PageFields): PageFields {
  const title = fields.title.trim();
  const slug = fields.slug.trim();
  if (!title || title.length > 150) throw new Error('Enter a page title of up to 150 characters.');
  if (slug.length > 80 || !slugPattern.test(slug)) throw new Error('Use a URL slug of up to 80 lowercase letters, numbers and hyphens.');
  if (reservedSlugs.has(slug)) throw new Error('This URL is reserved for the storefront.');
  if (fields.blocks.length > maxBlocks || new TextEncoder().encode(JSON.stringify(fields.blocks)).length > maxPageBytes) {
    throw new Error('This page is too large. Shorten its content or use fewer blocks.');
  }
  return { title, slug, blocks: sanitizeBlocks(fields.blocks) };
}

export function findPublishedPage<T extends { slug: string; aliases?: string[]; status: string }>(pages: T[], slug: string | undefined) {
  if (!slug) return undefined;
  return pages.find((page) => page.status === 'published' && page.slug === slug)
    ?? pages.find((page) => page.status === 'published' && Array.isArray(page.aliases) && page.aliases.includes(slug));
}

import { sanitize } from './format';

/** Builds a wa.me link. The number comes from CMS settings — never hardcoded in components. */
export function waLink(number: string, message?: string): string | null {
  const n = number.replace(/\D/g, '');
  if (n.length < 8) return null;
  return `https://wa.me/${n}${message ? `?text=${encodeURIComponent(sanitize(message))}` : ''}`;
}

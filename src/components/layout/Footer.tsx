import { Link } from 'react-router-dom';
import { useContent } from '../../context/ContentContext';
import { waLink } from '../../lib/whatsapp';
import Logo from './Logo';
import { findPublishedPage } from '../../lib/infoContent';

const col = 'text-[12px] uppercase tracking-[0.12em] hover:text-gold transition-colors';

const helpPages = [
  ['faq', 'FAQ'],
  ['shipping-returns', 'Shipping & returns'],
  ['privacy-policy', 'Privacy policy'],
  ['terms', 'Terms & conditions'],
];

export default function Footer() {
  const { settings, categories, pages, reads } = useContent();
  const { contact, social } = settings;
  const wa = waLink(contact.whatsapp);
  const cats = categories.filter((c) => c.visible && !c.rule).slice(0, 6);
  const socials = [['Instagram', social.instagram], ['Facebook', social.facebook], ['TikTok', social.tiktok]].filter(([, u]) => u) as [string, string][];

  return (
    <footer className="mt-24 bg-ink text-cream">
      <div className="container-x grid gap-12 py-16 md:grid-cols-12">
        <div className="md:col-span-4">
          <Logo reversed />
          <p className="mt-5 max-w-xs text-sm leading-relaxed text-cream/70">{settings.tagline}. Tailored suits, formalwear and accessories for the modern professional.</p>
        </div>
        <div className="md:col-span-2">
          <p className="mb-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-gold">Shop</p>
          <ul className="space-y-3">
            <li><Link className={col} to="/shop">Shop all</Link></li>
            {cats.map((c) => <li key={c.id}><Link className={col} to={`/collections/${c.slug}`}>{c.name}</Link></li>)}
          </ul>
        </div>
        <div className="md:col-span-3">
          <p className="mb-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-gold">Help</p>
          <ul className="space-y-3">
            <li><Link className={col} to="/contact">Contact us</Link></li>
            {reads.pages === 'success' && helpPages
              .filter(([slug]) => findPublishedPage(pages, slug))
              .map(([slug, title]) => <li key={slug}><Link className={col} to={`/${slug}`}>{title}</Link></li>)}
          </ul>
        </div>
        <div className="md:col-span-3">
          <p className="mb-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-gold">Visit &amp; contact</p>
          <ul className="space-y-2 text-sm text-cream/75">
            {contact.address && <li>{contact.address}</li>}
            {contact.hours && <li>{contact.hours}</li>}
            {contact.phone && <li><a className="hover:text-gold" href={`tel:${contact.phone.replace(/\s/g, '')}`}>{contact.phone}</a></li>}
            {contact.email && <li><a className="hover:text-gold" href={`mailto:${contact.email}`}>{contact.email}</a></li>}
            {wa && <li><a className="hover:text-gold" href={wa} target="_blank" rel="noopener noreferrer">WhatsApp us</a></li>}
          </ul>
          {socials.length > 0 && (
            <ul className="mt-5 flex gap-5">
              {socials.map(([n, u]) => <li key={n}><a className={col} href={u} target="_blank" rel="noopener noreferrer">{n}</a></li>)}
            </ul>
          )}
        </div>
      </div>
      <div className="border-t border-cream/15">
        <div className="container-x flex flex-col gap-2 py-5 text-[11px] uppercase tracking-[0.14em] text-cream/50 md:flex-row md:justify-between">
          <span>© {new Date().getFullYear()} {settings.brandName}</span>
          <span>All prices in Ghana cedis (GH₵)</span>
        </div>
      </div>
    </footer>
  );
}

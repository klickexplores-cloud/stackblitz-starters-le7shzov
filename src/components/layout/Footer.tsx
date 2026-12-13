import { useContent } from '../../context/ContentContext';
import { waLink } from '../../lib/whatsapp';
import Logo from './Logo';
import { footerGroups, footerHeadings, isPublishedDestination, policyLinks, settingsSocial } from '../../lib/siteSettings';
import PreviewLink, { ReadOnlyLinks } from '../common/PreviewLink';
import { Newsletter } from '../home/sections';
import { useContext } from 'react';

const col = 'text-[12px] uppercase tracking-[0.12em] hover:text-gold transition-colors';
const heading = 'mb-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-gold';

export default function Footer() {
  const { settings, categories, pages, reads } = useContent();
  const preview = useContext(ReadOnlyLinks);
  const { contact, social, footer } = settings;
  const wa = waLink(contact.whatsapp);
  const cats = categories.filter((category) => category.visible && !category.rule).slice(0, 6);
  const socials = (['instagram', 'facebook', 'tiktok'] as const).flatMap((network) => {
    const to = settingsSocial(network, social[network]);
    return to ? [{ network, to }] : [];
  });
  const shopLinks = footer?.shopLinks ?? [{ href: '/shop', label: 'Shop all' },
    ...cats.map((category) => ({ href: `/collections/${category.slug}`, label: category.name }))];
  const helpLinks = footer?.helpLinks ?? [{ href: '/contact', label: 'Contact us' }, ...policyLinks];
  const viewLinks = (links: { href: string; label: string; hidden?: boolean }[]) => links
    .filter((link) => !link.hidden && isPublishedDestination(link.href, reads.pages === 'success' ? pages : [], categories))
    .map(({ label, href }, index) => <li key={index}><PreviewLink className={col} to={href}>{label}</PreviewLink></li>);

  return (
    <>
      {(footer?.newsletter ?? false) && <div className="pb-8"><Newsletter c={{ heading: 'Newsletter', text: 'Sign up for new arrivals and updates.' }} preview={preview} /></div>}
      <footer className="mt-24 bg-ink text-cream">
        <div className="container-x grid gap-12 py-16 md:grid-cols-12">
          <div className="md:col-span-4">
            <Logo reversed />
            <p className="mt-5 max-w-xs text-sm leading-relaxed text-[rgb(var(--c-footer-intro))]">{settings.tagline}. Tailored suits, formalwear and accessories for the modern professional.</p>
          </div>
          {(footer?.order ?? footerGroups).map((group) => (
            <div key={group} className={group === 'shop' ? 'md:col-span-2' : 'md:col-span-3'}>
              <p className={heading}>{footer?.headings?.[group] || footerHeadings[group]}</p>
              {group !== 'contact' ? <ul className="space-y-3">{viewLinks(group === 'shop' ? shopLinks : helpLinks)}</ul> : <>
                <ul className="space-y-2 text-sm text-[rgb(var(--c-footer-contact))]">
                  {contact.address && <li>{contact.address}</li>}
                  {contact.hours && <li>{contact.hours}</li>}
                  {contact.phone && <li>{preview ? contact.phone : <a className="hover:text-gold" href={`tel:${contact.phone.replace(/[\s()-]/g, '')}`}>{contact.phone}</a>}</li>}
                  {contact.email && <li>{preview ? contact.email : <a className="hover:text-gold" href={`mailto:${contact.email}`}>{contact.email}</a>}</li>}
                  {wa && <li><PreviewLink className="hover:text-gold" to={wa} external>WhatsApp us</PreviewLink></li>}
                </ul>
                {socials.length > 0 && (
                  <ul className="mt-5 flex gap-5">
                    {socials.map(({ network, to }) => <li key={network}><PreviewLink className={col} to={to} external>
                      {network === 'tiktok' ? 'TikTok' : network[0].toUpperCase() + network.slice(1)}
                    </PreviewLink></li>)}
                  </ul>
                )}
              </>}
            </div>
          ))}
        </div>
        <div className="border-t border-cream/15">
          <div className="container-x flex flex-col gap-2 py-5 text-[11px] uppercase tracking-[0.14em] text-[rgb(var(--c-footer-muted))] md:flex-row md:justify-between">
            <span>{footer?.copyright || `© ${new Date().getFullYear()} ${settings.brandName}`}</span>
            <span>All prices in Ghana cedis (GH₵)</span>
          </div>
        </div>
      </footer>
    </>
  );
}

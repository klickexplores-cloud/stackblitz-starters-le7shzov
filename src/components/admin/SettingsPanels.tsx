import type { Category, InfoPage, Media, NavItem, SettingsLink, SiteSettings } from '../../types';
import {
  brandingImage, brandPalettes, footerGroups, footerHeadings, footerLinkLimit, isPublishedDestination, navLimit,
  paletteErrors, policyLinks, socialHosts, storefrontRoutes, whatsappMessages,
} from '../../lib/siteSettings';
import { adminButton } from './AdminShell';
import { SettingsField as Field, SettingsSelect as Select, SettingsToggle as Toggle } from './SettingsField';

export const settingsTabs = ['Brand identity', 'Navigation', 'Footer', 'Business details'] as const;
export type SettingsTab = typeof settingsTabs[number];

function move<T>(list: T[], index: number, delta: number) {
  const next = [...list];
  const target = index + delta;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function LinkEditor<T extends SettingsLink>({
  title, links, change, destinations, max, navigation,
}: {
  title: string; links: T[]; change: (links: T[]) => void; destinations: SettingsLink[]; max: number; navigation?: boolean;
}) {
  const patch = (index: number, value: Partial<NavItem>) =>
    change(links.map((item, position) => index === position ? { ...item, ...value } : item));
  return <fieldset className="space-y-3">
    <legend className="mb-3 text-lg font-semibold">{title}</legend>
    {links.map((item: T & Partial<NavItem>, index) => <div className="rounded-lg border border-ink/10 bg-white p-4" key={index}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={title + ' link ' + (index + 1) + ' label'} value={item.label} limit={48} change={(label) => patch(index, { label })} />
        <Select label={title + ' link ' + (index + 1) + ' destination'} value={item.href} change={(href) => patch(index, { href })}>
          {!destinations.some(({ href }) => href === item.href) && <option value={item.href}>{item.href} (currently unavailable)</option>}
          {destinations.map(({ href, label }) => <option key={href} value={href}>{label} · {href}</option>)}
        </Select>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Toggle label="Visible" checked={!item.hidden} change={(visible) => {
          if (visible) change(links.map((entry, position) => {
            if (position !== index) return entry;
            const next = { ...entry };
            delete next.hidden;
            return next;
          }));
          else patch(index, { hidden: true });
        }} />
        {navigation && <>
          <Toggle label="Desktop" checked={item.desktop !== false} change={(desktop) => patch(index, { desktop })} />
          <Toggle label="Mobile" checked={item.mobile !== false} change={(mobile) => patch(index, { mobile })} />
          <Toggle label="Collections menu (desktop)" checked={!!item.dropdown} change={(dropdown) => {
            if (dropdown) change(links.map((entry, position) => {
              const next = { ...entry } as T & Partial<NavItem>;
              if (position === index) next.dropdown = 'collections';
              else delete next.dropdown;
              return next;
            }));
            else change(links.map((entry, position) => {
              if (position !== index) return entry;
              const next = { ...entry } as T & Partial<NavItem>;
              delete next.dropdown;
              return next;
            }));
          }} />
        </>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={adminButton} disabled={!index} aria-label={'Move ' + item.label + ' up'} onClick={() => change(move(links, index, -1))}>↑</button>
          <button type="button" className={adminButton} disabled={index === links.length - 1} aria-label={'Move ' + item.label + ' down'} onClick={() => change(move(links, index, 1))}>↓</button>
          <button type="button" className={adminButton} onClick={() => change(links.filter((_, second) => index !== second))}>Remove link</button>
        </div>
      </div>
    </div>)}
    <button type="button" className={adminButton} disabled={links.length >= max}
      onClick={() => change([...links, { label: 'Shop', href: '/shop' } as T])}>Add link</button>
  </fieldset>;
}

const assets = [['primary', 'Primary logo'], ['reversed', 'Reversed logo'], ['favicon', 'Favicon']] as const;

export default function SettingsPanels({ tab, value, onChange, media, categories, pages }: {
  tab: SettingsTab; value: SiteSettings; onChange: (next: SiteSettings) => void;
  media: Record<string, Media>; categories: Category[]; pages: InfoPage[];
}) {
  const set = (patch: Partial<SiteSettings>) => onChange({ ...value, ...patch });
  const setTheme = (patch: SiteSettings['theme']) => set({ theme: { ...value.theme, ...patch } });
  const setFooter = (patch: SiteSettings['footer']) => set({ footer: { ...value.footer, ...patch } });
  const setContact = (key: keyof SiteSettings['contact'], text: string) => set({ contact: { ...value.contact, [key]: text } });
  const destinations = [...new Map([
    ...storefrontRoutes,
    ...categories.filter((category) => category.visible).map(({ name, slug }) => ({ label: name, href: '/collections/' + slug })),
    ...pages.filter((page) => page.status === 'published').map(({ title, slug }) => ({ label: title, href: '/' + slug })),
  ].filter(({ href }) => isPublishedDestination(href, pages, categories)).map((link) => [link.href, link])).values()];
  const defaults = {
    shopLinks: [{ label: 'Shop all', href: '/shop' }, ...categories.filter((category) => category.visible && !category.rule)
      .slice(0, footerLinkLimit - 1).map(({ name, slug }) => ({ label: name, href: '/collections/' + slug }))],
    helpLinks: [{ label: 'Contact us', href: '/contact' }, ...policyLinks.filter(({ href }) => isPublishedDestination(href, pages, categories))],
  };
  const panel = 'space-y-5 rounded-xl border border-ink/10 bg-white p-4 sm:p-6';
  if (tab === 'Brand identity') {
    const images = Object.values(media).filter(({ url, selectable }) => selectable !== false && brandingImage(url)).sort((a, b) =>
      (typeof a.name === 'string' ? a.name : a.id).localeCompare(typeof b.name === 'string' ? b.name : b.id));
    const errors = paletteErrors(value.theme);
    return <div className={panel}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Brand name" value={value.brandName} change={(brandName) => set({ brandName })} limit={100} />
        <Field label="Tagline" value={value.tagline} change={(tagline) => set({ tagline })} limit={200} />
      </div>
      <h2 className="text-2xl font-semibold">Brand artwork</h2>
      <p className="text-sm text-ink/65">Choose published image assets. The bundled Klick artwork is used when a selection is unavailable.</p>
      <div className="grid gap-4 sm:grid-cols-3">
        {assets.map(([key, label]) => {
          const id = value.brandMedia?.[key] ?? '';
          return <div key={key}>
            <Select label={label} value={id} change={(newId) => {
              const next = { ...value, brandMedia: { ...value.brandMedia } };
              if (newId) next.brandMedia[key] = newId;
              else delete next.brandMedia[key];
              if (key === 'primary') delete next.logoUrl;
              onChange(next);
            }}>
              <option value="">{key === 'primary' && value.logoUrl ? 'Existing logo URL' : 'Bundled Klick artwork'}</option>
              {id && !images.some((image) => image.id === id) && <option value={id}>Unavailable selection</option>}
              {images.map((image) => <option value={image.id} key={image.id}>{typeof image.name === 'string' ? image.name : image.id}</option>)}
            </Select>
            {id && brandingImage(media[id]?.url) && <img src={media[id].url} alt={'Selected ' + label.toLowerCase()} className="mt-2 h-12 w-16 object-contain" />}
          </div>;
        })}
      </div>
      <h2 className="text-2xl font-semibold">Brand palette</h2>
      <div className="flex flex-wrap gap-2">{Object.entries(brandPalettes).map(([name, palette]) => <button type="button"
        key={name} className={adminButton} onClick={() => setTheme(palette)}>
        <span className="h-4 w-4 rounded-full" style={{ backgroundColor: palette.burgundy }} aria-hidden="true" /> {name}
      </button>)}</div>
      <div className="grid gap-4 sm:grid-cols-3">
        {(['burgundy', 'cream', 'gold'] as const).map((key) => <Field key={key} label={key[0].toUpperCase() + key.slice(1)}
          value={value.theme?.[key] ?? brandPalettes.Signature[key]} change={(colour) => setTheme({ [key]: colour })} limit={7} />)}
      </div>
      {errors.length > 0 && <p role="status" className="text-sm text-burgundy">Choose colours with 4.5:1 contrast for {errors.join(', ')}. The preview uses the signature palette until these pass.</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <Select label="Heading typography" value={value.theme?.heading ?? 'signature'}
          change={(heading) => setTheme({ heading: heading === 'classic' ? 'classic' : 'signature' })}>
          <option value="signature">Cormorant Garamond</option><option value="classic">Georgia</option>
        </Select>
        <Select label="Body typography" value={value.theme?.body ?? 'signature'}
          change={(body) => setTheme({ body: body === 'system' ? 'system' : 'signature' })}>
          <option value="signature">Inter</option><option value="system">System sans-serif</option>
        </Select>
        <Select label="Global button shape" value={value.theme?.buttons ?? 'signature'}
          change={(buttons) => setTheme({ buttons: buttons === 'soft' || buttons === 'square' ? buttons : 'signature' })}>
          <option value="signature">Signature</option><option value="soft">Soft corners</option><option value="square">Square</option>
        </Select>
      </div>
    </div>;
  }
  if (tab === 'Navigation') return <div className={panel}>
    <Toggle label="Show collections in the mobile menu" checked={value.mobileCollections !== false} change={(mobileCollections) => set({ mobileCollections })} />
    <LinkEditor title="Navigation" links={value.navigation} change={(navigation) => set({ navigation })} destinations={destinations} max={navLimit} navigation />
  </div>;
  if (tab === 'Footer') {
    const order = value.footer?.order ?? footerGroups;
    return <div className={panel}>
      {order.map((group, index) => <section key={group} className="space-y-3 border-b border-ink/10 pb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={footerHeadings[group] + ' heading'} value={value.footer?.headings?.[group] ?? footerHeadings[group]}
            limit={60} change={(label) => setFooter({ headings: { ...value.footer?.headings, [group]: label } })} />
          <button type="button" className={adminButton} disabled={!index} aria-label={'Move ' + group + ' group up'}
            onClick={() => setFooter({ order: move(order, index, -1) })}>↑</button>
          <button type="button" className={adminButton} disabled={index >= order.length - 1} aria-label={'Move ' + group + ' group down'}
            onClick={() => setFooter({ order: move(order, index, 1) })}>↓</button>
        </div>
        {group !== 'contact' && (() => {
          const key = group === 'shop' ? 'shopLinks' : 'helpLinks';
          const links = value.footer?.[key];
          return links ? <>
            <LinkEditor title={footerHeadings[group] + ' links'} links={links} change={(list) => setFooter({ [key]: list })}
              destinations={destinations} max={footerLinkLimit} />
            <button type="button" className={adminButton} onClick={() => {
              const footer = { ...value.footer };
              delete footer[key];
              set({ footer });
            }}>Use automatic {group} links</button>
          </> : <button type="button" className={adminButton} onClick={() => setFooter({ [key]: defaults[key] })}>
            Customize {group} links
          </button>;
        })()}
      </section>)}
      <Field label="Copyright text" value={value.footer?.copyright ?? ''} limit={150} change={(copyright) => setFooter({ copyright })} />
      <Toggle label="Show newsletter signup above the footer" checked={value.footer?.newsletter === true} change={(newsletter) => setFooter({ newsletter })} />
    </div>;
  }
  return <div className={panel}>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Business email" type="email" value={value.contact.email} limit={254} change={(email) => setContact('email', email)} />
      <Field label="Business phone" type="tel" value={value.contact.phone} limit={26} change={(phone) => setContact('phone', phone)} />
      <Field label="WhatsApp Business number" type="tel" value={value.contact.whatsapp} limit={26} change={(whatsapp) => setContact('whatsapp', whatsapp)} />
      <Field label="Business address" value={value.contact.address} limit={300} change={(address) => setContact('address', address)} />
      <Field label="Opening hours" value={value.contact.hours ?? ''} limit={150} change={(hours) => setContact('hours', hours)} />
      <Field label="Free delivery threshold (GH₵)" type="number" value={String(value.freeDeliveryThreshold ?? '')}
        change={(amount) => {
          const next = { ...value };
          if (amount === '') delete next.freeDeliveryThreshold;
          else next.freeDeliveryThreshold = Number(amount);
          onChange(next);
        }} />
    </div>
    <Toggle label="Show floating WhatsApp button" checked={value.whatsapp?.visible !== false}
      change={(visible) => set({ whatsapp: { ...value.whatsapp, visible } })} />
    <Select label="WhatsApp preset message" value={value.whatsapp?.message ?? 'enquiry'}
      change={(message) => set({ whatsapp: { ...value.whatsapp, message: message as keyof typeof whatsappMessages } })}>
      {Object.entries(whatsappMessages).map(([id, title]) => <option value={id} key={id}>{title}</option>)}
    </Select>
    <h2 className="text-2xl font-semibold">Social profiles</h2>
    <div className="grid gap-4 sm:grid-cols-3">
      {(Object.keys(socialHosts) as (keyof typeof socialHosts)[]).map((key) => <Field key={key}
        label={key === 'tiktok' ? 'TikTok' : key[0].toUpperCase() + key.slice(1)} value={value.social[key] ?? ''} limit={1200}
        change={(profile) => set({ social: { ...value.social, [key]: profile } })} />)}
    </div>
    <h2 className="text-2xl font-semibold">Customer notices</h2>
    <div className="grid gap-4 sm:grid-cols-2">
      {[0, 1, 2, 3].map((index) => <Field key={index} label={'Announcement ' + (index + 1)}
        value={value.announcement[index] ?? ''} limit={150} change={(notice) => {
          const announcement = Array.from({ length: 4 }, (_, position) => position === index ? notice : value.announcement[position] ?? '');
          set({ announcement });
        }} />)}
    </div>
  </div>;
}

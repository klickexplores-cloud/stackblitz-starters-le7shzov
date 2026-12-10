import { useContent } from '../context/ContentContext';
import { useSeo } from '../hooks/useSeo';
import { waLink } from '../lib/whatsapp';

export default function ContactPage() {
  const { settings } = useContent();
  const { contact } = settings;
  const wa = waLink(contact.whatsapp, `Hello ${settings.brandName}, I have a question.`);
  useSeo({ title: 'Contact us', description: `Get in touch with ${settings.brandName}.` });
  const rows: [string, React.ReactNode][] = [
    ['Visit', contact.address], ['Hours', contact.hours],
    ['Phone', contact.phone && <a className="underline underline-offset-4" href={`tel:${contact.phone.replace(/\s/g, '')}`}>{contact.phone}</a>],
    ['Email', contact.email && <a className="underline underline-offset-4" href={`mailto:${contact.email}`}>{contact.email}</a>],
  ];
  return (
    <div className="container-x max-w-3xl py-12 md:py-20 page-enter">
      <h1 className="text-5xl md:text-6xl">Contact us</h1>
      <p className="mt-5 max-w-lg text-ink/70">Questions about sizing, orders or styling? We're glad to help.</p>
      <dl className="mt-10 divide-y divide-ink/10 border-y border-ink/10">
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="grid grid-cols-[110px_1fr] py-4 text-sm"><dt className="eyebrow">{k}</dt><dd>{v}</dd></div>))}
      </dl>
      {wa ? <a href={wa} target="_blank" rel="noopener noreferrer" className="btn-solid mt-8 max-w-xs">Chat on WhatsApp</a>
          : <p className="mt-8 text-sm text-ink/50">Contact details haven't been added yet.</p>}
    </div>
  );
}

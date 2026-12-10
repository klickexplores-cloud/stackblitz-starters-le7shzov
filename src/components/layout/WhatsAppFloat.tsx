import { useContent } from '../../context/ContentContext';
import { waLink } from '../../lib/whatsapp';
import { Icon } from '../common/ui';

/** Floating WhatsApp button. Number is read from CMS settings; renders nothing until one is set. */
export default function WhatsAppFloat() {
  const { settings } = useContent();
  const href = waLink(settings.contact.whatsapp, `Hello ${settings.brandName}, I'd like to make an enquiry.`);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp"
       className="fixed bottom-5 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg transition-transform hover:scale-105">
      {Icon.whatsapp}
    </a>
  );
}

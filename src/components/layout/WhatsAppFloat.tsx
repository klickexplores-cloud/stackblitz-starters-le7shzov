import { useContent } from '../../context/ContentContext';
import { waLink } from '../../lib/whatsapp';
import { Icon } from '../common/ui';
import PreviewLink from '../common/PreviewLink';

/** Floating WhatsApp button. Number is read from CMS settings; renders nothing until one is set. */
export default function WhatsAppFloat() {
  const { settings } = useContent();
  const message = settings.whatsapp?.message === 'styling' ? "I'd like advice on styling."
    : settings.whatsapp?.message === 'order' ? 'I have a question about my order.' : "I'd like to make an enquiry.";
  const href = settings.whatsapp?.visible === false ? null
    : waLink(settings.contact.whatsapp, `Hello ${settings.brandName}, ${message}`);
  if (!href) return null;
  return (
    <PreviewLink to={href} external aria-label="Chat with us on WhatsApp"
       className="fixed bottom-5 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg transition-transform hover:scale-105">
      {Icon.whatsapp}
    </PreviewLink>
  );
}

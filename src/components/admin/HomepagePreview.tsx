import { renderSection } from '../home/sections';
import type { HomepageSection } from '../../types';
import StorefrontPreview from './StorefrontPreview';

export default function HomepagePreview({ sections, mobile }: { sections: HomepageSection[]; mobile: boolean }) {
  const title = mobile ? 'Mobile homepage preview' : 'Desktop homepage preview';
  const visible = sections.filter((section) => section.visible && section.status === 'published');
  return <StorefrontPreview mobile={mobile} title={title}>
    {visible.length ? visible.map((section) => renderSection(section, true))
      : <p className="container-x py-16 text-center">There are no visible sections in this draft.</p>}
  </StorefrontPreview>;
}

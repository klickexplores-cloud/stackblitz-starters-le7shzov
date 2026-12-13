import { StarterHomepageContent, useContent } from '../context/ContentContext';
import { starterHomepage } from '../data/starterContent';
import { useSeo } from '../hooks/useSeo';
import { renderSection } from '../components/home/sections';
import ContentStatus from '../components/common/ContentStatus';
import { Empty } from '../components/common/ui';

export default function Home() {
  const { sections, settings } = useContent();
  useSeo({ description: `${settings.brandName} — premium men's suits, formalwear and accessories.` });
  const live = sections.filter((section) => section.visible).sort((a, b) => a.order - b.order);
  return (
    <ContentStatus
      keys={['settings', 'sections', 'categories', 'products', 'media']}
      loading={<div className="h-[70vh] bg-soft" role="status" aria-label="Loading homepage"><div className="skeleton h-full w-full" /></div>}
    >
      {!sections.length ? (
        <StarterHomepageContent>
          <p className="bg-gold/20 px-4 py-2 text-center text-sm">Storefront preview. The homepage hasn’t been published yet.</p>
          <div className="page-enter">{starterHomepage.sections.map((section) => renderSection(section))}</div>
        </StarterHomepageContent>
      ) : live.length ? <div className="page-enter">{live.map((section) => renderSection(section))}</div>
        : <Empty title="Welcome" text="This store's homepage hasn't been published yet." />}
    </ContentStatus>
  );
}

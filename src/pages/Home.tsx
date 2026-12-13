import { StarterHomepageContent, useContent } from '../context/ContentContext';
import { starterHomepage } from '../data/starterContent';
import { useSeo } from '../hooks/useSeo';
import { renderSection } from '../components/home/sections';
import ContentStatus from '../components/common/ContentStatus';
import { canRenderHomepageSection } from '../lib/homepageContent';
import { canUseHomepageMedia } from '../lib/homepageMedia';
import { PillLink } from '../components/common/ui';

export default function Home() {
  const { sections, settings, products, categories, media } = useContent();
  useSeo({ description: `${settings.brandName} — premium men's suits, formalwear and accessories.` });
  const live = sections.filter((section) => section.visible).sort((a, b) => a.order - b.order);
  const renderable = live.some((section) => canRenderHomepageSection(section, products, categories, (id) => canUseHomepageMedia(id, media[id]?.url)));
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
      ) : renderable ? <div className="page-enter">{live.map((section) => renderSection(section))}</div>
        : <section className="bg-cream/60 py-20 text-center md:py-28" aria-labelledby="homepage-welcome">
          <div className="container-x">
            <p className="eyebrow text-burgundy">{settings.tagline}</p>
            <h1 id="homepage-welcome" className="mx-auto mt-4 max-w-2xl text-5xl md:text-7xl">{settings.brandName}</h1>
            <div className="mt-8"><PillLink to="/shop">Explore the shop</PillLink></div>
          </div>
        </section>}
    </ContentStatus>
  );
}

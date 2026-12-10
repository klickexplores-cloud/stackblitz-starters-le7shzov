import { useContent } from '../context/ContentContext';
import { useSeo } from '../hooks/useSeo';
import { renderSection } from '../components/home/sections';
import { Empty } from '../components/common/ui';

export default function Home() {
  const { sections, ready, settings } = useContent();
  useSeo({ description: `${settings.brandName} — premium men's suits, formalwear and accessories.` });
  const live = sections.filter((s) => s.visible).sort((a, b) => a.order - b.order);
  if (!ready) return <div className="h-[70vh] bg-soft"><div className="skeleton h-full w-full" /></div>;
  if (!live.length) return <Empty title="Welcome" text="This store's homepage hasn't been published yet." />;
  return <div className="page-enter">{live.map(renderSection)}</div>;
}

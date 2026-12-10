import { useParams } from 'react-router-dom';
import { useContent } from '../context/ContentContext';
import { useSeo } from '../hooks/useSeo';
import { Empty, GridSkeleton } from '../components/common/ui';
import ShopView from './ShopView';

export default function CollectionPage() {
  const { slug } = useParams();
  const { categories, ready, img } = useContent();
  const cat = categories.find((c) => c.slug === slug);
  useSeo({ title: cat?.name, description: cat?.description, image: img(cat?.imageId, 1200) });
  if (!ready) return <div className="container-x py-12"><GridSkeleton /></div>;
  if (!cat || !cat.visible) return <Empty title="Collection not found" />;
  return <ShopView key={cat.id} category={cat} title={cat.name} />;
}

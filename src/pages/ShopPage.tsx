import { useSeo } from '../hooks/useSeo';
import ShopView from './ShopView';

export default function ShopPage() {
  useSeo({ title: 'Shop all', description: 'Browse the full Klick Executive Collection.' });
  return <ShopView title="Shop All" />;
}

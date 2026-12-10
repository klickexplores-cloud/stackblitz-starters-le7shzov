import type { Product } from '../../types';
import ProductCard from './ProductCard';

export default function ProductGrid({ products }: { products: Product[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-10 md:grid-cols-3 md:gap-x-5 lg:grid-cols-4">
      {products.map((p, i) => <ProductCard key={p.id} p={p} eager={i < 4} />)}
    </div>
  );
}

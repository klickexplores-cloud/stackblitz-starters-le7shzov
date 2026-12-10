import { Link } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { useContent } from '../context/ContentContext';
import { useSeo } from '../hooks/useSeo';
import { money } from '../lib/format';
import Img from '../components/common/Img';
import { Empty } from '../components/common/ui';

export default function CartPage() {
  const { lines, subtotal, setQty, remove } = useCart();
  const { settings } = useContent();
  useSeo({ title: 'Your cart' });
  const threshold = settings.freeDeliveryThreshold;

  if (!lines.length) return <Empty title="Your cart is empty" text="Add a piece to begin." action={<Link className="btn-pill" to="/shop">Continue shopping</Link>} />;
  return (
    <div className="container-x py-10 md:py-16">
      <h1 className="mb-10 text-4xl md:text-5xl">Your cart</h1>
      <div className="grid gap-12 lg:grid-cols-[1fr_380px]">
        <ul className="divide-y divide-ink/10 border-y border-ink/10">
          {lines.map((l) => (
            <li key={l.key} className="grid grid-cols-[88px_1fr] gap-4 py-5 sm:grid-cols-[110px_1fr_auto]">
              <Link to={`/products/${l.product.slug}`} className="aspect-[4/5] overflow-hidden bg-soft"><Img mediaId={l.product.imageIds[0]} width={300} className="h-full w-full object-cover" /></Link>
              <div>
                <Link to={`/products/${l.product.slug}`} className="text-[13px] font-medium uppercase tracking-[0.1em] hover:text-burgundy">{l.product.name}</Link>
                <p className="mt-1 text-xs text-ink/55">Size {l.size}{l.colour ? ` · ${l.colour}` : ''}</p>
                <p className="mt-2 text-sm">{money(l.unit)}</p>
                <div className="mt-3 flex items-center gap-5">
                  <div className="flex items-center border border-ink/25">
                    <button className="h-8 w-8" onClick={() => setQty(l.key, l.qty - 1)} aria-label="Decrease quantity">−</button>
                    <span className="w-8 text-center text-sm">{l.qty}</span>
                    <button className="h-8 w-8 disabled:opacity-30" disabled={l.qty >= l.maxQty} onClick={() => setQty(l.key, l.qty + 1)} aria-label="Increase quantity">+</button>
                  </div>
                  <button onClick={() => remove(l.key)} className="text-xs uppercase tracking-[0.14em] underline underline-offset-4 hover:text-burgundy">Remove</button>
                </div>
                {l.qty >= l.maxQty && <p className="mt-2 text-xs text-burgundy">Maximum available quantity.</p>}
              </div>
              <p className="col-span-2 text-sm font-medium sm:col-span-1 sm:text-right">{money(l.unit * l.qty)}</p>
            </li>))}
        </ul>

        <aside className="h-fit bg-soft p-6" aria-label="Order summary">
          <h2 className="text-2xl">Order summary</h2>
          <dl className="mt-5 space-y-3 text-sm">
            <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
            <div className="flex justify-between text-ink/60"><dt>Delivery</dt><dd>Calculated at checkout</dd></div>
            {threshold ? <p className="text-xs text-ink/60">{subtotal >= threshold ? 'You qualify for free delivery in Accra.' : `Add ${money(threshold - subtotal)} more for free delivery in Accra.`}</p> : null}
            <div className="flex justify-between border-t border-ink/15 pt-4 text-base font-medium"><dt>Total</dt><dd>{money(subtotal)}</dd></div>
          </dl>
          <Link to="/checkout" className="btn-solid mt-6">Proceed to checkout</Link>
          <Link to="/shop" className="mt-3 block text-center text-xs uppercase tracking-[0.14em] underline underline-offset-4">Continue shopping</Link>
        </aside>
      </div>
    </div>
  );
}

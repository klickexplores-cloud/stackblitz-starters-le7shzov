import { Link } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { useContent } from '../context/ContentContext';
import { useSeo } from '../hooks/useSeo';
import { money } from '../lib/format';
import Img from '../components/common/Img';
import { Empty } from '../components/common/ui';
import { checkoutUrl } from '../services/checkout';

export default function CartPage() {
  const { lines, subtotal, setQty, setColour, remove } = useCart();
  const { settings, reads, retry } = useContent();
  useSeo({ title: 'Your cart' });
  const blocked = lines.some(({ issue }) => issue);
  const threshold = settings.freeDeliveryThreshold;

  if (!lines.length) return <Empty title="Your cart is empty" text="Add a piece to begin." action={<Link className="btn-pill" to="/shop">Continue shopping</Link>} />;
  return (
    <div className="container-x py-10 md:py-16">
      <h1 className="mb-10 text-4xl md:text-5xl">Your cart</h1>
      {reads.products !== 'success' && <p role="status" className="mb-6 text-sm text-burgundy">
        Your cart is saved while we check availability. {reads.products === 'error' && <button type="button" onClick={retry} className="underline">Try again</button>}
      </p>}
      <div className="grid gap-12 lg:grid-cols-[1fr_380px]">
        <ul className="divide-y divide-ink/10 border-y border-ink/10">
          {lines.map((l) => (
            <li key={l.key} className="grid grid-cols-[88px_1fr] gap-4 py-5 sm:grid-cols-[110px_1fr_auto]">
              <div className="aspect-[4/5] overflow-hidden bg-soft">
                {l.product ? <Link to={`/products/${l.product.slug}`}><Img mediaId={l.product.imageIds[0]} width={300} className="h-full w-full object-cover" /></Link> : <Img className="h-full w-full object-cover" />}
              </div>
              <div>
                <div className="text-[13px] font-medium uppercase tracking-[0.1em]">
                  {l.product ? <Link className="hover:text-burgundy" to={`/products/${l.product.slug}`}>{l.product.name}</Link> : l.name ?? 'Saved product'}
                </div>
                <p className="mt-1 text-xs text-ink/55">Size {l.size}{l.colour ? ` · ${l.colour}` : ''}</p>
                <p className="mt-2 text-sm">{l.product ? money(l.unit) : '—'}</p>
                <div className="mt-3 flex items-center gap-5">
                  <div className="flex items-center border border-ink/25">
                    <button className="h-8 w-8" onClick={() => setQty(l.key, l.qty - 1)} aria-label="Decrease quantity">−</button>
                    <span className="w-8 text-center text-sm">{l.qty}</span>
                    <button className="h-8 w-8 disabled:opacity-30" disabled={!!l.issue || l.qty >= l.maxQty} onClick={() => setQty(l.key, l.qty + 1)} aria-label="Increase quantity">+</button>
                  </div>
                  <button onClick={() => remove(l.key)} className="text-xs uppercase tracking-[0.14em] underline underline-offset-4 hover:text-burgundy">Remove</button>
                </div>
                {l.issue && <p role="status" className="mt-2 text-xs text-burgundy">{l.issue}</p>}
                {!!l.colourChoices.length && <label className="mt-2 block text-xs">
                  Change colour
                  <select className="field mt-1" value={l.colourChoices.some(({ name }) => name === l.colour) ? l.colour : ''}
                    onChange={(event) => setColour(l.key, event.target.value)}>
                    <option value="" disabled>Choose a colour</option>
                    {l.colourChoices.map(({ name, available }) => <option key={name} value={name} disabled={available < l.qty}>
                      {name} · {available} available
                    </option>)}
                  </select>
                  {!l.colourChoices.some(({ available }) => available >= l.qty) && <span className="mt-1 block text-ink/65">
                    Reduce the quantity here or on another line to free up stock.
                  </span>}
                </label>}
                {!l.issue && l.qty >= l.maxQty && <p className="mt-2 text-xs text-burgundy">Maximum available quantity.</p>}
              </div>
              <p className="col-span-2 text-sm font-medium sm:col-span-1 sm:text-right">{l.issue ? '—' : money(l.unit * l.qty)}</p>
            </li>))}
        </ul>

        <aside className="h-fit bg-soft p-6" aria-label="Order summary">
          <h2 className="text-2xl">Order summary</h2>
          <dl className="mt-5 space-y-3 text-sm">
            <div className="flex justify-between"><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
            <div className="flex justify-between text-ink/60"><dt>Delivery</dt><dd>Calculated at checkout</dd></div>
            {!checkoutUrl && threshold ? <p className="text-xs text-ink/60">{subtotal >= threshold ? 'You qualify for free delivery in Accra.' : `Add ${money(threshold - subtotal)} more for free delivery in Accra.`}</p> : null}
            <div className="flex justify-between border-t border-ink/15 pt-4 text-base font-medium"><dt>Total</dt><dd>{money(subtotal)}</dd></div>
          </dl>
          {blocked
            ? <p className="mt-6 text-sm text-burgundy">Review the unavailable items before checkout.</p>
            : <Link to="/checkout" className="btn-solid mt-6">Proceed to checkout</Link>}
          <Link to="/shop" className="mt-3 block text-center text-xs uppercase tracking-[0.14em] underline underline-offset-4">Continue shopping</Link>
        </aside>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useContent } from '../context/ContentContext';
import { useCart } from '../context/CartContext';
import { useSeo } from '../hooks/useSeo';
import { discountPct, effectivePrice, inStock, isOnSale, money } from '../lib/format';
import { remainingFor, stockFor } from '../lib/productStock';
import { waLink } from '../lib/whatsapp';
import { Empty, Icon } from '../components/common/ui';
import Gallery from '../components/product/Gallery';
import ProductGrid from '../components/product/ProductGrid';

export default function ProductDetail() {
  const { slug } = useParams();
  const { products, categories, settings, img } = useContent();
  const { add, lines } = useCart();
  const nav = useNavigate();
  const p = products.find((x) => x.slug === slug);
  const [size, setSize] = useState('');
  const [colour, setColour] = useState('');
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [err, setErr] = useState('');
  const [openSpec, setOpenSpec] = useState(true);

  useEffect(() => { setSize(''); setColour(p?.colours[0]?.name ?? ''); setQty(1); setAdded(false); setErr(''); }, [p?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cat = categories.find((c) => c.id === p?.categoryId);
  const related = useMemo(() => (p ? products.filter((x) => x.id !== p.id && x.categoryId === p.categoryId).slice(0, 4) : []), [products, p]);

  useSeo({
    title: p?.seo?.title || p?.name,
    description: p?.seo?.description || p?.description.slice(0, 155),
    image: img(p?.seo?.ogImageId || p?.imageIds[0], 1200),
    type: 'product',
  });

  // Product structured data (JSON-LD) for search engines.
  useEffect(() => {
    if (!p) return;
    const s = document.createElement('script');
    s.type = 'application/ld+json';
    s.text = JSON.stringify({
      '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: p.description,
      image: p.imageIds.map((id) => img(id, 1200)).filter((u) => u && !u.startsWith('data:')),
      offers: { '@type': 'Offer', priceCurrency: 'GHS', price: effectivePrice(p), availability: inStock(p) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', url: window.location.href },
    });
    document.head.appendChild(s);
    return () => { s.remove(); };
  }, [p, img]);

  if (!p) return <Empty title="Product not found" text="It may have been unpublished or moved." action={<Link className="btn-pill" to="/shop">Back to shop</Link>} />;

  const selectedStock = size ? stockFor(p, size, colour) : 0;
  const sold = !inStock(p);
  const wa = waLink(settings.contact.whatsapp, `Hello, I'm interested in "${p.name}"${size ? ` (size ${size})` : ''}. ${window.location.href}`);

  const submit = (buyNow: boolean) => {
    if (!size) { setErr('Please choose a size.'); return; }
    if (!selectedStock) { setErr('That size and colour are currently unavailable.'); return; }
    if (qty > remainingFor(lines, p, size, colour)) {
      setErr('The requested quantity exceeds available stock, including items already in your cart.');
      return;
    }
    setErr('');
    add(p, size, colour, qty);
    if (buyNow) nav('/cart'); else setAdded(true);
  };

  return (
    <div className="container-x pt-6 md:pt-10">
      <nav className="mb-6 text-[11px] uppercase tracking-[0.16em] text-ink/50" aria-label="Breadcrumb">
        <Link to="/" className="hover:text-ink">Home</Link> / <Link to="/shop" className="hover:text-ink">Shop</Link>
        {cat && (<> / <Link to={`/collections/${cat.slug}`} className="hover:text-ink">{cat.name}</Link></>)}
      </nav>

      <div className="grid gap-10 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
        <Gallery ids={p.imageIds} name={p.name} />

        <div className="lg:sticky lg:top-32 lg:self-start">
          <h1 className="text-4xl leading-tight md:text-5xl">{p.name}</h1>
          <p className="mt-4 text-lg">
            {isOnSale(p) && <span className="mr-3 text-ink/40 line-through">{money(p.price)}</span>}
            <span className={isOnSale(p) ? 'text-burgundy' : ''}>{money(effectivePrice(p))}</span>
            {isOnSale(p) && <span className="ml-3 border border-burgundy px-2 py-0.5 text-[11px] uppercase tracking-widest text-burgundy">Save {discountPct(p)}%</span>}
          </p>
          <p className="mt-2 text-xs uppercase tracking-[0.16em]">
            {sold ? <span className="text-ink/50">Sold out</span> : <span className="text-[#2d6a3e]">In stock</span>}
          </p>
          <p className="mt-6 max-w-prose text-[15px] leading-relaxed text-ink/75">{p.description}</p>

          {p.colours.length > 0 && (
            <div className="mt-8">
              <p className="eyebrow mb-3">Colour — <span className="text-ink">{colour}</span></p>
              <div className="flex gap-2.5">
                {p.colours.map((c) => (
                  <button key={c.name} onClick={() => { setColour(c.name); setAdded(false); setErr(''); setQty(1); }} aria-label={c.name} aria-pressed={colour === c.name}
                    className={`h-9 w-9 rounded-full border p-0.5 ${colour === c.name ? 'border-burgundy' : 'border-ink/20'}`}>
                    <span className="block h-full w-full rounded-full border border-ink/10" style={{ background: c.hex }} />
                  </button>))}
              </div>
            </div>)}

          <div className="mt-8">
            <p className="eyebrow mb-3">Size</p>
            <div className="flex flex-wrap gap-2">
              {p.sizes.map((s) => (
                <button key={s.label} disabled={stockFor(p, s.label, colour) <= 0} onClick={() => { setSize(s.label); setErr(''); setAdded(false); setQty((q) => Math.min(q, stockFor(p, s.label, colour))); }} aria-pressed={size === s.label}
                  className={`min-w-12 border px-3 py-2.5 text-sm transition-colors ${size === s.label ? 'border-burgundy bg-burgundy text-white' : 'border-ink/25 hover:border-ink'} disabled:cursor-not-allowed disabled:border-ink/10 disabled:text-ink/25 disabled:line-through`}>
                  {s.label}
                </button>))}
            </div>
            {size && selectedStock === 0 && <p className="mt-2 text-xs text-burgundy">This size and colour are currently unavailable.</p>}
            {selectedStock > 0 && selectedStock <= 3 && <p className="mt-2 text-xs text-burgundy">Only {selectedStock} left in this size</p>}
          </div>

          <div className="mt-8 flex items-center gap-4">
            <p className="eyebrow">Quantity</p>
            <div className="flex items-center border border-ink/25">
              <button className="h-10 w-10 text-lg disabled:opacity-30" disabled={qty <= 1} onClick={() => setQty((q) => q - 1)} aria-label="Decrease quantity">−</button>
              <span className="w-10 text-center text-sm" aria-live="polite">{qty}</span>
              <button className="h-10 w-10 text-lg disabled:opacity-30" disabled={!!size && qty >= selectedStock} onClick={() => setQty((q) => q + 1)} aria-label="Increase quantity">+</button>
            </div>
          </div>

          {err && <p role="alert" className="mt-4 text-sm text-burgundy">{err}</p>}
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <button className="btn-outline" disabled={sold} onClick={() => submit(false)}>Add to cart</button>
            <button className="btn-solid" disabled={sold} onClick={() => submit(true)}>Buy now</button>
          </div>
          {added && <p className="mt-3 text-sm" role="status">Added to your cart. <Link to="/cart" className="underline underline-offset-4">View cart</Link></p>}

          {wa && (
            <a href={wa} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex items-center gap-2 text-[13px] uppercase tracking-[0.12em] hover:text-burgundy">
              <span className="text-[#25D366]">{Icon.whatsapp}</span> Enquire about this on WhatsApp
            </a>)}

          {p.specs.length > 0 && (
            <div className="mt-10 border-t border-ink/15">
              <button className="flex w-full items-center justify-between py-4 text-left text-[12px] font-medium uppercase tracking-[0.16em]" aria-expanded={openSpec} onClick={() => setOpenSpec((o) => !o)}>
                Specifications <span>{openSpec ? '−' : '+'}</span>
              </button>
              {openSpec && (
                <dl className="grid grid-cols-[120px_1fr] gap-y-2 pb-5 text-sm">
                  {p.specs.map((s) => (<div key={s.label} className="contents"><dt className="text-ink/50">{s.label}</dt><dd>{s.value}</dd></div>))}
                </dl>)}
              <div className="border-t border-ink/15" />
            </div>)}
        </div>
      </div>

      {related.length > 0 && (
        <section className="mt-24" aria-labelledby="rel">
          <h2 id="rel" className="mb-8 text-center text-3xl md:text-4xl">You may also like</h2>
          <ProductGrid products={related} />
        </section>)}
    </div>
  );
}

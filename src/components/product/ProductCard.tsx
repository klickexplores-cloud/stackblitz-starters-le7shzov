import PreviewLink from '../common/PreviewLink';
import type { Product } from '../../types';
import { discountPct, effectivePrice, inStock, isOnSale, money } from '../../lib/format';
import Img from '../common/Img';

/** Consistent 4:5 card. Hovering swaps to the second gallery image (editorial/model shot). */
export default function ProductCard({ p, eager }: { p: Product; eager?: boolean }) {
  const sold = !inStock(p);
  const sale = isOnSale(p);
  return (
    <PreviewLink to={`/products/${p.slug}`} className="group block" aria-label={p.name}>
      <div className="relative aspect-[4/5] overflow-hidden bg-soft">
        <Img mediaId={p.imageIds[0]} width={700} eager={eager} sizes="(min-width:1024px) 25vw, 50vw"
             className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${p.imageIds[1] ? 'group-hover:opacity-0' : ''} ${sold ? 'opacity-60' : ''}`} />
        {p.imageIds[1] && (
          <Img mediaId={p.imageIds[1]} width={700} sizes="(min-width:1024px) 25vw, 50vw"
               className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
        )}
        {sale && !sold && (
          <span className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full border border-burgundy bg-white text-[11px] font-semibold text-burgundy" aria-label={`${discountPct(p)}% off`}>%</span>
        )}
        {sold && <span className="absolute inset-x-0 bottom-3 text-center text-[11px] font-semibold uppercase tracking-[0.2em]">Sold out</span>}
      </div>
      <div className="px-1 pt-3.5 text-center">
        <h3 className="font-sans text-[11px] font-medium uppercase tracking-[0.12em] md:text-xs">{p.name}</h3>
        <div className="mt-2 flex flex-wrap justify-center gap-x-2 text-[10px] tracking-wide">
          {p.sizes.slice(0, 7).map((s) => (
            <span key={s.label} className={s.stock > 0 ? 'text-ink' : 'text-ink/25'}>{s.label}</span>
          ))}
        </div>
        <p className="mt-2 flex flex-wrap items-baseline justify-center gap-x-2 text-[13px]">
          {sale && <span className="text-ink/40 line-through">{money(p.price)}</span>}
          <span className={sale ? 'text-burgundy' : ''}>{money(effectivePrice(p))}</span>
          {sale && <span className="text-[11px] text-ink/45">-{discountPct(p)}%</span>}
        </p>
      </div>
    </PreviewLink>
  );
}

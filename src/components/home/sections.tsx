import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useContent } from '../../context/ContentContext';
import { newsletterConfigured, subscribeToNewsletter, turnstileSiteKey } from '../../services/newsletter';
import TurnstileChallenge from './TurnstileChallenge';
import type { HomepageSection, Product } from '../../types';
import Img from '../common/Img';
import { PillLink } from '../common/ui';
import ProductGrid from '../product/ProductGrid';

type Cfg = Record<string, any>;
const lines = (s?: string) => (s ?? '').split('\n');

/** Two full-bleed panels, like the reference's split hero. All text/images/links come from the CMS. */
function HeroSplit({ c }: { c: Cfg }) {
  const panels: Cfg[] = c.panels ?? [];
  return (
    <section aria-label="Featured campaigns" className={`grid ${panels.length > 1 ? 'md:grid-cols-2' : ''} gap-px bg-white`}>
      {panels.map((p, i) => {
        const [h, ...rest] = lines(p.caption);
        return (
          <div key={i} className="relative h-[68vh] min-h-[420px] overflow-hidden bg-ink md:h-[calc(100vh-110px)] md:max-h-[860px]">
            <Img mediaId={p.mediaId} width={1400} eager={i === 0} className="absolute inset-0 h-full w-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-ink/70 via-transparent to-transparent" />
            <div className={`absolute inset-x-0 bottom-0 flex flex-col items-start gap-5 p-6 text-white md:flex-row md:items-end md:justify-between md:p-10 ${i === panels.length - 1 ? 'md:pr-24' : ''}`}>
              {p.ctaLabel && <PillLink to={p.ctaHref || '/shop'} light>{p.ctaLabel}</PillLink>}
              <p className="max-w-[260px] text-[13px] font-medium uppercase leading-snug tracking-[0.1em] md:text-right">
                {h}{rest.map((r, k) => <span key={k} className="block font-normal normal-case tracking-normal text-white/85">{r}</span>)}
              </p>
            </div>
          </div>);
      })}
    </section>
  );
}

function ProductRow({ c }: { c: Cfg }) {
  const { products, reads } = useContent();
  const src = c.source as string;
  const pick = (p: Product) => src === 'new' ? p.isNew : src === 'bestseller' ? p.bestSeller : src === 'featured' ? p.featured : src === 'sale' ? p.salePrice != null : true;
  const list = products.filter(pick).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, c.limit ?? 4);
  if (reads.products === 'success' && !list.length) return null;
  return (
    <section className="container-x pt-16 md:pt-24" aria-label={c.title}>
      <h2 className="mb-8 text-center text-3xl md:text-5xl">{c.title}</h2>
      <ProductGrid products={list} />
      {c.ctaLabel && <div className="mt-12 flex justify-center"><PillLink to={c.ctaHref || '/shop'}>{c.ctaLabel}</PillLink></div>}
    </section>
  );
}

/** Edge-to-edge editorial tiles, two per row, with the signature pill button. */
function EditorialTiles({ c }: { c: Cfg }) {
  const tiles: Cfg[] = c.tiles ?? [];
  return (
    <section className="mt-16 grid grid-cols-1 gap-px bg-white sm:grid-cols-2 md:mt-24" aria-label="Editorial">
      {tiles.map((t, i) => {
        const [h, ...rest] = lines(t.caption);
        return (
          <Link key={i} to={t.ctaHref || '/shop'} className="group relative block aspect-[4/5] overflow-hidden bg-ink sm:aspect-[5/6]">
            <Img mediaId={t.mediaId} width={1100} className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]" />
            <div className="absolute inset-0 bg-gradient-to-t from-ink/65 via-transparent to-transparent" />
            <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-6 text-white md:p-8">
              <span className="btn-pill group-hover:bg-white group-hover:text-ink">{t.ctaLabel || 'Shop'}</span>
              <p className="text-right text-[12px] font-medium uppercase leading-snug tracking-[0.1em]">{h}{rest.map((r, k) => <span key={k} className="block font-normal normal-case tracking-normal text-white/85">{r}</span>)}</p>
            </div>
          </Link>);
      })}
    </section>
  );
}

function CategoryTiles({ c }: { c: Cfg }) {
  const { categories } = useContent();
  const list = ((c.categoryIds as string[]) ?? []).map((id) => categories.find((x) => x.id === id)).filter((x) => x && x.visible);
  if (!list.length) return null;
  return (
    <section className="container-x pt-16 md:pt-24" aria-label={c.title}>
      <h2 className="mb-8 text-center text-3xl md:text-5xl">{c.title}</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5">
        {list.map((cat) => cat && (
          <Link key={cat.id} to={`/collections/${cat.slug}`} className="group block">
            <div className="aspect-[4/5] overflow-hidden rounded-[2px] bg-ink">
              <Img mediaId={cat.imageId} width={800} className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
            </div>
            <p className="mt-3 text-[13px] font-medium uppercase tracking-[0.14em] group-hover:text-burgundy">{cat.name}</p>
          </Link>))}
      </div>
    </section>
  );
}

function PromoBanner({ c }: { c: Cfg }) {
  return (
    <section className="mt-16 md:mt-24" aria-label={c.heading}>
      <div className="relative flex min-h-[340px] items-center overflow-hidden bg-ink">
        <Img mediaId={c.mediaId} width={1800} className="absolute inset-0 h-full w-full object-cover opacity-80" />
        <div className="container-x relative z-10 py-14 text-white">
          <p className="mb-3 text-[11px] font-medium uppercase tracking-[0.24em] text-gold">Limited time</p>
          <h2 className="max-w-xl text-4xl md:text-6xl">{c.heading}</h2>
          <p className="mt-4 max-w-md text-white/80">{c.text}</p>
          {c.ctaLabel && <div className="mt-7"><PillLink to={c.ctaHref || '/shop'} light>{c.ctaLabel}</PillLink></div>}
        </div>
      </div>
    </section>
  );
}

function BrandIntro({ c }: { c: Cfg }) {
  return (
    <section className="mt-16 bg-cream/60 md:mt-24" aria-label="About the brand">
      <div className="container-x grid items-center gap-10 py-16 md:grid-cols-2 md:py-24">
        <div>
          <p className="eyebrow">{c.eyebrow}</p>
          <h2 className="mt-4 text-5xl leading-[1.05] md:text-7xl">{c.heading}</h2>
          <p className="mt-6 max-w-lg text-[15px] leading-relaxed text-ink/75">{c.body}</p>
          <div className="mt-8"><PillLink to="/about">Our story</PillLink></div>
        </div>
        <div className="aspect-[16/11] overflow-hidden bg-ink"><Img mediaId={c.mediaId} width={1200} className="h-full w-full object-cover" /></div>
      </div>
    </section>
  );
}

function Newsletter({ c }: { c: Cfg }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [err, setErr] = useState('');
  const [token, setToken] = useState('');
  const [challenge, setChallenge] = useState(0);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || state === 'busy') return;
    setState('busy');
    setErr('');
    try {
      await subscribeToNewsletter(email, token);
      setState('done');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Something went wrong.');
      setState('idle');
      setToken('');
      setChallenge((value) => value + 1);
    }
  };
  return (
    <section className="container-x pt-16 md:pt-24" aria-label="Newsletter">
      <div className="grid gap-8 border-t border-ink pt-12 md:grid-cols-2 md:gap-16">
        <div><h2 className="text-4xl uppercase leading-none md:text-6xl">{c.heading}</h2><p className="mt-4 max-w-sm text-sm text-ink/65">{c.text}</p></div>
        {state === 'done' ? <p className="self-end font-serif text-2xl" role="status">Thank you — we’ve received your request.</p> : (
          <form onSubmit={submit} className="self-end" noValidate>
            <div className="flex items-end gap-4">
              <label className="flex-1"><span className="text-[11px] font-semibold uppercase tracking-[0.18em]">Email</span>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className="field mt-1" placeholder="you@example.com" /></label>
              <button disabled={state === 'busy' || !token} className="border-b border-ink pb-2 text-[12px] font-semibold uppercase tracking-[0.18em] hover:text-burgundy disabled:opacity-40">{state === 'busy' ? '…' : 'Subscribe'}</button>
            </div>
            {newsletterConfigured && turnstileSiteKey
              ? <TurnstileChallenge key={challenge} siteKey={turnstileSiteKey} onToken={setToken} />
              : <p className="mt-3 text-xs text-ink/65">Newsletter sign-up is currently unavailable.</p>}
          </form>)}
      </div>
      {err && <p role="alert" className="mt-3 text-right text-sm text-burgundy">{err}</p>}
    </section>
  );
}

export function renderSection(s: HomepageSection) {
  switch (s.type) {
    case 'hero_split': return <HeroSplit key={s.id} c={s.config} />;
    case 'product_row': return <ProductRow key={s.id} c={s.config} />;
    case 'editorial_tiles': return <EditorialTiles key={s.id} c={s.config} />;
    case 'category_tiles': return <CategoryTiles key={s.id} c={s.config} />;
    case 'promo_banner': return <PromoBanner key={s.id} c={s.config} />;
    case 'brand_intro': return <BrandIntro key={s.id} c={s.config} />;
    case 'newsletter': return <Newsletter key={s.id} c={s.config} />;
    default: return null; // unknown section types from a newer CMS are skipped, never crash the page
  }
}

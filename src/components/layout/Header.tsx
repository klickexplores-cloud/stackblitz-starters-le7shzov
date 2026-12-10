import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useContent } from '../../context/ContentContext';
import { useCart } from '../../context/CartContext';
import { Icon } from '../common/ui';
import AnnouncementBar from './AnnouncementBar';
import Logo from './Logo';

const navCls = ({ isActive }: { isActive: boolean }) =>
  `relative py-1 text-[15px] font-medium uppercase tracking-[0.1em] transition-colors hover:text-burgundy lg:text-[17px] ${isActive ? 'text-burgundy' : ''}`;

export default function Header() {
  const { settings, categories } = useContent();
  const { count } = useCart();
  const nav = useNavigate();
  const loc = useLocation();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const [drop, setDrop] = useState(false);
  const [search, setSearch] = useState(false);
  const [q, setQ] = useState('');
  const dropRef = useRef<HTMLDivElement>(null);
  const cats = categories.filter((c) => c.visible);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 40);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => { setMenu(false); setDrop(false); setSearch(false); }, [loc.pathname]);
  useEffect(() => { document.body.style.overflow = menu ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [menu]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setDrop(false); setMenu(false); setSearch(false); } };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    if (term) nav(`/shop?q=${encodeURIComponent(term)}`);
  };

  return (
    <header className="sticky top-0 z-40 bg-white">
      <AnnouncementBar />
      <div className="flex h-14 border-b border-ink md:h-[68px]">
        {/* logo cell — collapses to the emblem on scroll */}
        <div className="flex items-center border-r border-ink px-4 md:px-6">
          <Logo compact={scrolled} />
        </div>

        {/* desktop nav */}
        <nav className="hidden flex-1 items-center justify-center gap-7 md:flex lg:gap-12" aria-label="Main">
          {settings.navigation.map((item) =>
            item.dropdown === 'collections' ? (
              <div
                key={item.label}
                ref={dropRef}
                className="relative"
                onMouseEnter={() => setDrop(true)}
                onMouseLeave={() => setDrop(false)}
                onBlur={(e) => { if (!dropRef.current?.contains(e.relatedTarget as Node)) setDrop(false); }}
              >
                <button className={navCls({ isActive: drop })} aria-expanded={drop} aria-haspopup="true" onClick={() => setDrop((d) => !d)}>
                  {item.label}
                </button>
                {drop && (
                  <div className="absolute left-1/2 top-full z-50 -translate-x-1/2 pt-[22px]">
                    <div className="grid min-w-[420px] grid-cols-2 gap-x-10 gap-y-3 border border-ink bg-white p-7 shadow-[0_18px_40px_-20px_rgba(0,0,0,.25)]">
                      {cats.map((c) => (
                        <Link key={c.id} to={`/collections/${c.slug}`} className="text-[13px] uppercase tracking-[0.08em] transition-colors hover:text-burgundy">
                          {c.name}
                        </Link>
                      ))}
                      {!cats.length && <span className="text-sm text-ink/50">No collections yet</span>}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <NavLink key={item.label} to={item.href} end className={navCls}>{item.label}</NavLink>
            ),
          )}
        </nav>
        <div className="flex-1 md:hidden" />

        {/* actions */}
        <div className="flex items-stretch border-l border-ink">
          <button onClick={() => setSearch((s) => !s)} aria-label="Search" aria-expanded={search} className="flex w-12 items-center justify-center hover:text-burgundy md:w-14">{Icon.search}</button>
          <Link to="/cart" aria-label={`Cart, ${count} item${count === 1 ? '' : 's'}`} className="relative flex w-12 items-center justify-center border-l border-ink hover:text-burgundy md:w-14">
            {Icon.bag}
            <span className="absolute bottom-2.5 text-[10px] font-semibold md:bottom-3.5">{count}</span>
          </Link>
          <button onClick={() => setMenu(true)} aria-label="Open menu" className="flex w-12 items-center justify-center border-l border-ink md:hidden">{Icon.menu}</button>
        </div>
      </div>

      {search && (
        <form onSubmit={submit} className="border-b border-ink bg-white" role="search">
          <div className="container-x flex items-center gap-4 py-3">
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search suits, shirts, shoes…" aria-label="Search products" className="field flex-1 border-b-0 text-base" />
            <button className="btn-pill text-ink hover:bg-ink hover:text-white">Search</button>
          </div>
        </form>
      )}

      {/* mobile menu */}
      {menu && (
        <div className="fixed inset-0 z-50 flex flex-col bg-white md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="flex h-14 items-center justify-between border-b border-ink px-4">
            <Logo compact />
            <button onClick={() => setMenu(false)} aria-label="Close menu">{Icon.close}</button>
          </div>
          <nav className="flex-1 overflow-y-auto px-5 py-6">
            {settings.navigation.filter((n) => !n.dropdown).map((item) => (
              <Link key={item.label} to={item.href} className="block border-b border-ink/10 py-4 font-serif text-3xl">{item.label}</Link>
            ))}
            <p className="eyebrow mb-3 mt-8">Collections</p>
            <div className="grid grid-cols-2 gap-y-3">
              {cats.map((c) => (
                <Link key={c.id} to={`/collections/${c.slug}`} className="text-[13px] uppercase tracking-[0.08em]">{c.name}</Link>
              ))}
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}

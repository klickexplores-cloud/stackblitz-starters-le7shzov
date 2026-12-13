import { useState } from 'react';
import { Link, NavLink, Outlet, useOutletContext, useLocation } from 'react-router-dom';
import {
  ArrowUpRight, BadgePercent, BookOpen, Files, Images, LayoutDashboard, LayoutTemplate,
  LogOut, Mail, Menu, Package, Paintbrush, PanelTop, Settings, ShoppingBag, Users, X,
} from 'lucide-react';
import type { Firestore } from 'firebase/firestore';
import Logo from '../layout/Logo';

const modules = [
  { label: 'Dashboard', icon: LayoutDashboard, path: '/admin' },
  { label: 'Pages', icon: Files, path: '/admin/pages' },
  { label: 'Products', icon: Package, path: '/admin/products' },
  { label: 'Collections and Categories', icon: BadgePercent },
  { label: 'Homepage Builder', icon: LayoutTemplate, path: '/admin/homepage' },
  { label: 'Media Library', icon: Images },
  { label: 'Navigation', icon: PanelTop },
  { label: 'Design and Branding', icon: Paintbrush },
  { label: 'Orders', icon: ShoppingBag },
  { label: 'Customers', icon: Users },
  { label: 'Newsletter Subscribers', icon: Mail },
  { label: 'Website Settings', icon: Settings },
];

interface AdminContext {
  database: Firestore;
  setEditorLocked: (value: boolean) => void;
}

export function useAdmin() {
  return useOutletContext<AdminContext>();
}

export const adminInput = 'mt-2 w-full rounded-lg border border-[#ded7d6] bg-white px-3 py-2.5 text-sm text-ink';
export const adminButton = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#ded7d6] bg-white px-3.5 py-2 text-sm font-medium text-ink transition hover:bg-[#f5f1f0] disabled:opacity-40';
export const adminPrimary = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-burgundy px-4 py-2 text-sm font-medium text-white transition hover:bg-burgundy-dark disabled:opacity-40';

export default function AdminShell({ database, busy, message, logout }: {
  database: Firestore; busy: boolean; message: string; logout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [editorLocked, setEditorLocked] = useState(false);
  const { pathname } = useLocation();
  const module = modules.find(({ path }) => path !== '/admin' && path && pathname.startsWith(path));

  return (
    <div className="min-h-screen bg-[#f7f5f4]">
      <a href="#admin-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[70] focus:bg-white focus:p-3">Skip to content</a>
      {open && <button type="button" className="fixed inset-0 z-30 bg-ink/50 md:hidden" aria-label="Close menu" onClick={() => setOpen(false)} />}
      <aside id="admin-sidebar" className={`fixed inset-y-0 left-0 z-40 w-72 flex-col overflow-y-auto bg-[#2c181e] text-[#f7eeee] md:flex md:w-60 ${open ? 'flex' : 'hidden'}`}>
        <div className="flex min-h-[84px] items-center justify-between border-b border-white/10 px-5">
          <Logo reversed className="[&_img]:h-8 [&_span]:block" />
          <button className="rounded p-2 md:hidden" type="button" aria-label="Close navigation" onClick={() => setOpen(false)}><X size={18} /></button>
        </div>
        <nav aria-label="Administration" className="flex-1 space-y-1 px-3 py-5">
          {modules.map(({ label, icon: Icon, path }) => path
            ? <NavLink key={label} to={path} end={path === '/admin'} onClick={() => setOpen(false)}
                className={({ isActive }) => `flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${isActive ? 'bg-[#60303f] text-white' : 'text-[#e4ced4] hover:bg-white/10'}`}>
                <Icon size={17} aria-hidden="true" />{label}
              </NavLink>
            : <div key={label} aria-disabled="true" className="flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-xs text-[#bba0a7]">
                <Icon size={16} aria-hidden="true" className="shrink-0" /><span className="flex-1">{label}</span>
                <span className="text-[10px] text-[#b49aa1]">Planned</span>
              </div>)}
        </nav>
        <div className="border-t border-white/10 p-3">
          <button type="button" onClick={() => {
            if (!editorLocked || window.confirm('Leave the editor and sign out? Unsaved changes will be lost.')) logout();
          }} disabled={busy} className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-sm hover:bg-white/10 disabled:opacity-50">
            <LogOut size={17} aria-hidden="true" /> Sign out
          </button>
        </div>
      </aside>
      <div className="min-w-0 md:ml-60">
        <header className="flex min-h-[70px] items-center justify-between gap-3 border-b border-[#e9e2e1] bg-white px-4 sm:px-7">
          <div className="flex items-center gap-3 text-sm">
            <button type="button" aria-label="Open navigation" aria-expanded={open} aria-controls="admin-sidebar"
              className="rounded-lg border border-[#e9e2e1] p-2 md:hidden" onClick={() => setOpen(true)}><Menu size={18} /></button>
            <span className="hidden text-ink/60 sm:inline">Administration</span><span className="hidden text-ink/30 sm:inline">/</span>
            <span className="font-semibold">{module?.label ?? 'Dashboard'}</span>
          </div>
          <Link className={`${adminButton} shrink-0`} to="/"><BookOpen size={15} aria-hidden="true" className="hidden sm:block" />
            View storefront <ArrowUpRight size={14} aria-hidden="true" /></Link>
        </header>
        <main id="admin-content" className="mx-auto max-w-[1500px] p-4 sm:p-7">
          {message && <p role="alert" className="mb-4 rounded-lg border border-burgundy/30 bg-white p-3 text-sm text-burgundy">{message}</p>}
          <Outlet context={{ database, setEditorLocked } satisfies AdminContext} />
        </main>
      </div>
    </div>
  );
}

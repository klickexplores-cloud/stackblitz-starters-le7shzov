import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';

export const Arrow = () => (
  <svg width="16" height="10" viewBox="0 0 16 10" fill="none" aria-hidden="true">
    <path d="M0 5h14M10 1l4 4-4 4" stroke="currentColor" strokeWidth="1.2" />
  </svg>
);

/** Pill CTA used across the storefront. Internal links use the router; external open safely. */
export function PillLink({ to, children, light, className = '' }: { to: string; children: ReactNode; light?: boolean; className?: string }) {
  const cls = `btn-pill group ${light ? 'text-white hover:bg-white hover:text-ink' : 'text-ink hover:bg-ink hover:text-white'} ${className}`;
  const inner = (<>
    <span className="-ml-1 w-0 overflow-hidden opacity-0 transition-all duration-200 group-hover:w-4 group-hover:opacity-100"><Arrow /></span>
    {children}
  </>);
  return /^https?:/.test(to)
    ? <a href={to} target="_blank" rel="noopener noreferrer" className={cls}>{inner}</a>
    : <Link to={to} className={cls}>{inner}</Link>;
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="mx-auto max-w-md py-24 text-center">
      <h2 className="font-serif text-3xl">{title}</h2>
      {text && <p className="mt-3 text-sm text-ink/60">{text}</p>}
      {action && <div className="mt-6 flex justify-center">{action}</div>}
    </div>
  );
}

export const GridSkeleton = ({ n = 8 }: { n?: number }) => (
  <div className="grid grid-cols-2 gap-x-3 gap-y-10 md:grid-cols-3 md:gap-x-5 lg:grid-cols-4">
    {Array.from({ length: n }).map((_, i) => (
      <div key={i}><div className="skeleton aspect-[4/5]" /><div className="skeleton mx-auto mt-4 h-3 w-2/3" /><div className="skeleton mx-auto mt-2 h-3 w-1/3" /></div>
    ))}
  </div>
);

export const Icon = {
  search: (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>),
  bag: (<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M5 8h14l-1 12H6L5 8z" /><path d="M9 8V6a3 3 0 016 0v2" /></svg>),
  menu: (<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 7h18M3 12h18M3 17h18" /></svg>),
  close: (<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 5l14 14M19 5L5 19" /></svg>),
  whatsapp: (<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M20.5 3.5A11 11 0 003.2 17.3L2 22l4.8-1.2A11 11 0 1020.5 3.5zM12 20a8.9 8.9 0 01-4.5-1.2l-.3-.2-2.8.7.8-2.7-.2-.3A8.9 8.9 0 1112 20zm4.9-6.6c-.3-.1-1.6-.8-1.8-.9s-.4-.1-.6.1-.7.9-.8 1-.3.2-.6.1a7.3 7.3 0 01-3.6-3.1c-.3-.5.3-.5.8-1.5a.5.5 0 000-.5c-.1-.1-.6-1.5-.9-2s-.5-.5-.6-.5h-.5a1 1 0 00-.7.3 3 3 0 00-.9 2.2 5.2 5.2 0 001.1 2.8 12 12 0 004.6 4c1.7.7 2.4.8 3.2.7a2.7 2.7 0 001.8-1.3 2.2 2.2 0 00.2-1.3c-.1-.1-.3-.2-.6-.3z" /></svg>),
};

import { createContext, useContext, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';

export const ReadOnlyLinks = createContext(false);

export default function PreviewLink({ to, children, className, external, activeClass, 'aria-label': label }: {
  to: string; children: ReactNode; className?: string; external?: boolean; activeClass?: (state: { isActive: boolean }) => string; 'aria-label'?: string;
}) {
  const readOnly = useContext(ReadOnlyLinks);
  if (readOnly) return <div className={className ?? activeClass?.({ isActive: false })}>{children}</div>;
  if (activeClass && !external) return <NavLink to={to} end className={activeClass} aria-label={label}>{children}</NavLink>;
  return external
    ? <a href={to} target="_blank" rel="noopener noreferrer" className={className ?? activeClass?.({ isActive: false })} aria-label={label}>{children}</a>
    : <Link to={to} className={className} aria-label={label}>{children}</Link>;
}

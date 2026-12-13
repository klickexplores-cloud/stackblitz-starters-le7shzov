import { createContext, useContext, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

export const ReadOnlyLinks = createContext(false);

export default function PreviewLink({ to, children, className, external, 'aria-label': label }: {
  to: string; children: ReactNode; className?: string; external?: boolean; 'aria-label'?: string;
}) {
  const readOnly = useContext(ReadOnlyLinks);
  if (readOnly) return <div className={className}>{children}</div>;
  return external
    ? <a href={to} target="_blank" rel="noopener noreferrer" className={className} aria-label={label}>{children}</a>
    : <Link to={to} className={className} aria-label={label}>{children}</Link>;
}

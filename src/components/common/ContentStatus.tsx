import type { ReactNode } from 'react';
import { useContent } from '../../context/ContentContext';
import { firebaseConfigError } from '../../lib/firebase';
import type { ContentKey } from '../../services/contentSource';
import { Empty } from './ui';

export default function ContentStatus({ keys, loading, children }: {
  keys: ContentKey[];
  loading: ReactNode;
  children: ReactNode;
}) {
  const { reads, retry } = useContent();
  if (keys.some((key) => reads[key] === 'error')) {
    return <Empty
      title="We couldn’t load this page"
      text={firebaseConfigError ?? 'The store is temporarily unavailable. Please try again.'}
      action={!firebaseConfigError && <button className="btn-pill" onClick={retry}>Try again</button>}
    />;
  }
  if (keys.some((key) => reads[key] === 'loading')) return loading;
  return children;
}

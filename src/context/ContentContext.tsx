import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { contentMode, readStates, reconnectContent, subscribeToContent, type ReadStates } from '../services/contentSource';
import { starterHomepage } from '../data/starterContent';
import { defaultSettings } from '../data/defaultSettings';
import { applySiteTheme } from '../lib/siteSettings';
import { mediaSrc } from '../lib/media';
import type { ContentState } from '../types';

interface Ctx extends ContentState {
  mode: 'firestore' | 'demo';
  reads: ReadStates;
  retry: () => void;
  /** Resolves a media id to a delivery URL (right-sized, cache-busted). */
  img: (id: string | undefined, width?: number) => string | undefined;
  alt: (id: string | undefined) => string;
}

const empty: ContentState & { reads: ReadStates } = { reads: readStates('loading'), settings: defaultSettings, categories: [], products: [], sections: [], media: {}, pages: [] };
const ContentCtx = createContext<Ctx | null>(null);

export function ContentProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(empty);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setState((current) => ({ ...current, reads: readStates('loading') }));
    const restartListeners = () => setAttempt((value) => value + 1);
    // Restart the SDK transport as well as the listeners when the user retries.
    void reconnectContent().then(restartListeners, restartListeners);
  }, []);

  useEffect(() => subscribeToContent((key, status, patch) => {
    setState((current) => ({ ...current, ...patch, reads: { ...current.reads, [key]: status } }));
  }), [attempt]);

  useEffect(() => {
    applySiteTheme(document.documentElement, state.settings.theme);
  }, [state.settings.theme]);

  const value = useMemo<Ctx>(() => ({
    ...state,
    mode: contentMode,
    retry,
    img: (id, w) => (id ? mediaSrc(state.media[id], w) : undefined),
    alt: (id) => (id ? state.media[id]?.alt ?? '' : ''),
  }), [state, retry]);

  return <ContentCtx.Provider value={value}>{children}</ContentCtx.Provider>;
}

export function useContent() {
  const c = useContext(ContentCtx);
  if (!c) throw new Error('useContent must be used inside <ContentProvider>');
  return c;
}

export function StarterHomepageContent({ children }: { children: ReactNode }) {
  const content = useContent();
  const { categories, media } = starterHomepage;
  return (
    <ContentCtx.Provider value={{
      ...content,
      categories,
      media,
      img: (id, width) => id ? mediaSrc(media[id], width) : undefined,
      alt: (id) => id ? media[id]?.alt ?? '' : '',
    }}>
      {children}
    </ContentCtx.Provider>
  );
}

export function PreviewSettings({ settings, children }: { settings: ContentState['settings']; children: ReactNode }) {
  const content = useContent();
  return <ContentCtx.Provider value={{ ...content, settings }}>{children}</ContentCtx.Provider>;
}

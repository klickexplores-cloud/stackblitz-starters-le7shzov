import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { contentSource } from '../services/contentSource';
import { defaultSettings } from '../data/defaultSettings';
import { mediaSrc } from '../lib/media';
import type { ContentState } from '../types';

interface Ctx extends ContentState {
  mode: 'firestore' | 'demo';
  /** Resolves a media id to a delivery URL (right-sized, cache-busted). */
  img: (id: string | undefined, width?: number) => string | undefined;
  alt: (id: string | undefined) => string;
}

const empty: ContentState = { ready: false, settings: defaultSettings, categories: [], products: [], sections: [], media: {}, pages: [] };
const ContentCtx = createContext<Ctx | null>(null);

export function ContentProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ContentState>(empty);

  useEffect(() => contentSource.subscribe((patch) => setState((s) => ({ ...s, ...patch }))), []);

  // Apply CMS-controlled brand colours at runtime (Website Appearance module writes settings.theme).
  useEffect(() => {
    const t = state.settings.theme;
    if (!t) return;
    const rgb = (hex?: string) => {
      const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
      if (!m) return null;
      const n = parseInt(m[1], 16);
      return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
    };
    const set = (v: string, hex?: string) => { const r = rgb(hex); if (r) document.documentElement.style.setProperty(v, r); };
    set('--c-burgundy', t.burgundy); set('--c-cream', t.cream); set('--c-gold', t.gold);
  }, [state.settings.theme]);

  const value = useMemo<Ctx>(() => ({
    ...state,
    mode: contentSource.mode,
    img: (id, w) => (id ? mediaSrc(state.media[id], w) : undefined),
    alt: (id) => (id ? state.media[id]?.alt ?? '' : ''),
  }), [state]);

  return <ContentCtx.Provider value={value}>{children}</ContentCtx.Provider>;
}

export function useContent() {
  const c = useContext(ContentCtx);
  if (!c) throw new Error('useContent must be used inside <ContentProvider>');
  return c;
}

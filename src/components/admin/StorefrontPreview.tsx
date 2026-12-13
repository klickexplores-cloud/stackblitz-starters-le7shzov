import { useEffect, useState, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { ReadOnlyLinks } from '../common/PreviewLink';
import { useContent } from '../../context/ContentContext';
import { applySiteTheme } from '../../lib/siteSettings';
import type { SiteSettings } from '../../types';

export default function StorefrontPreview({ mobile, title, theme, children }: {
  mobile: boolean; title: string; theme?: SiteSettings['theme']; children: ReactNode;
}) {
  const { settings } = useContent();
  const [target, setTarget] = useState<HTMLElement>();
  function initialize(event: SyntheticEvent<HTMLIFrameElement>) {
    const document = event.currentTarget.contentDocument;
    if (!document) return;
    for (const stylesheet of window.document.querySelectorAll('style, link[rel="stylesheet"]')) {
      document.head.append(stylesheet.cloneNode(true));
    }
    setTarget(document.body);
  }
  const activeTheme = theme ?? settings.theme;
  useEffect(() => {
    if (target) applySiteTheme(target.ownerDocument.documentElement, activeTheme);
  }, [target, activeTheme]);

  return <div className="overflow-x-auto rounded-xl border border-ink/10 bg-[#efeae8] p-2 sm:p-4">
    <iframe title={title} onLoad={initialize} sandbox="allow-same-origin"
      srcDoc={'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Storefront preview</title></head><body></body></html>'}
      width={mobile ? 390 : 1440} height={mobile ? 760 : 850} className="mx-auto block box-content max-w-none border border-ink/10 bg-white" />
    {target && createPortal(<ReadOnlyLinks.Provider value={true}>
      <main className="h-screen overflow-y-auto pb-20 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-burgundy"
        tabIndex={0} aria-label={title + ' content'}>
        {children}
      </main>
    </ReadOnlyLinks.Provider>, target)}
  </div>;
}

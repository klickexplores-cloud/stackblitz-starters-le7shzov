import { useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { renderSection } from '../home/sections';
import type { HomepageSection } from '../../types';

export default function HomepagePreview({ sections, mobile }: { sections: HomepageSection[]; mobile: boolean }) {
  const [target, setTarget] = useState<HTMLElement>();
  function initialize(event: SyntheticEvent<HTMLIFrameElement>) {
    const document = event.currentTarget.contentDocument;
    if (!document) return;
    for (const stylesheet of window.document.querySelectorAll('style, link[rel="stylesheet"]')) {
      document.head.append(stylesheet.cloneNode(true));
    }
    const theme = getComputedStyle(window.document.documentElement);
    for (const name of ['--c-burgundy', '--c-gold', '--c-cream', '--c-ink', '--c-soft']) {
      const value = theme.getPropertyValue(name).trim();
      if (value) document.documentElement.style.setProperty(name, value);
    }
    setTarget(document.body);
  }
  const visible = sections.filter((section) => section.visible && section.status === 'published');
  return <div className="overflow-x-auto rounded-xl border border-ink/10 bg-[#efeae8] p-2 sm:p-4">
    <iframe title={mobile ? 'Mobile homepage preview' : 'Desktop homepage preview'} onLoad={initialize} sandbox="allow-same-origin"
      srcDoc={'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Homepage preview</title></head><body></body></html>'}
      width={mobile ? 390 : 1440} height={mobile ? 760 : 850} className="mx-auto block box-content max-w-none border border-ink/10 bg-white" />
    {target && createPortal(<main className="pb-20" inert aria-label="Homepage sections">
      {visible.length ? visible.map((section) => renderSection(section, true))
        : <p className="container-x py-16 text-center">There are no visible sections in this draft.</p>}
    </main>, target)}
  </div>;
}

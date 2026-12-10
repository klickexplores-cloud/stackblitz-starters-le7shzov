import { useEffect, useState } from 'react';
import Img from '../common/Img';
import { Icon } from '../common/ui';

/** Image gallery: thumbnails, hover-zoom on desktop, full-screen viewer (click / keyboard) everywhere. */
export default function Gallery({ ids, name }: { ids: string[]; name: string }) {
  const [i, setI] = useState(0);
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const [viewer, setViewer] = useState(false);
  const n = ids.length;
  const go = (d: number) => setI((v) => (v + d + n) % n);

  useEffect(() => { setI(0); }, [ids.join(',')]);
  useEffect(() => {
    if (!viewer) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setViewer(false); if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', k);
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [viewer, n]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!n) return <div className="aspect-[4/5] bg-soft" />;
  return (
    <div className="flex flex-col-reverse gap-3 md:flex-row">
      {n > 1 && (
        <div className="no-scrollbar flex gap-2 overflow-x-auto md:max-h-[640px] md:w-20 md:flex-col md:overflow-y-auto" role="tablist" aria-label="Product images">
          {ids.map((id, k) => (
            <button key={id} role="tab" aria-selected={k === i} aria-label={`Image ${k + 1}`} onClick={() => setI(k)}
              className={`aspect-[4/5] w-16 shrink-0 overflow-hidden border md:w-full ${k === i ? 'border-burgundy' : 'border-transparent opacity-70 hover:opacity-100'}`}>
              <Img mediaId={id} width={160} className="h-full w-full object-cover" />
            </button>))}
        </div>)}
      <div className="relative flex-1">
        <button
          className="relative block aspect-[4/5] w-full cursor-zoom-in overflow-hidden bg-soft"
          onClick={() => setViewer(true)}
          onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setZoom({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }); }}
          onMouseLeave={() => setZoom(null)}
          aria-label={`Enlarge image of ${name}`}>
          <Img mediaId={ids[i]} width={1200} eager className="h-full w-full object-cover transition-transform duration-150 ease-out"
               // Hover zoom is desktop-only; touch users get the full-screen viewer on tap.
               style={zoom ? { transform: 'scale(2)', transformOrigin: `${zoom.x}% ${zoom.y}%` } : undefined} />
        </button>
        {n > 1 && (<>
          <button onClick={() => go(-1)} aria-label="Previous image" className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 hover:bg-white md:hidden">‹</button>
          <button onClick={() => go(1)} aria-label="Next image" className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 hover:bg-white md:hidden">›</button>
        </>)}
      </div>

      {viewer && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/95" role="dialog" aria-modal="true" aria-label="Image viewer" onClick={() => setViewer(false)}>
          <button className="absolute right-4 top-4 text-white" onClick={() => setViewer(false)} aria-label="Close viewer">{Icon.close}</button>
          {n > 1 && <button className="absolute left-3 text-4xl text-white" onClick={(e) => { e.stopPropagation(); go(-1); }} aria-label="Previous image">‹</button>}
          <div className="max-h-[92vh] max-w-[92vw]" onClick={(e) => e.stopPropagation()}>
            <Img mediaId={ids[i]} width={1800} eager className="max-h-[92vh] w-auto max-w-[92vw] object-contain" />
          </div>
          {n > 1 && <button className="absolute right-3 text-4xl text-white" onClick={(e) => { e.stopPropagation(); go(1); }} aria-label="Next image">›</button>}
        </div>)}
    </div>
  );
}

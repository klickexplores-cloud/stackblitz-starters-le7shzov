import { useContent } from '../../context/ContentContext';

/** Scrolling promotional bar. Messages are editable in CMS → Website Appearance. */
export default function AnnouncementBar() {
  const { settings } = useContent();
  const msgs = settings.announcement.filter(Boolean);
  if (!msgs.length) return null;
  const row = [...msgs, ...msgs, ...msgs];
  return (
    <div className="overflow-hidden bg-burgundy py-1.5 text-cream" role="region" aria-label="Announcements">
      <div className="flex w-max animate-marquee whitespace-nowrap hover:[animation-play-state:paused]">
        {[0, 1].map((k) => (
          <div key={k} className="flex shrink-0" aria-hidden={k === 1}>
            {row.map((m, i) => (
              <span key={i} className="px-8 text-[11px] font-medium uppercase tracking-[0.18em]">{m}</span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

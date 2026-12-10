import { useParams } from 'react-router-dom';
import { useContent } from '../context/ContentContext';
import { useSeo } from '../hooks/useSeo';
import { Empty } from '../components/common/ui';

/** Renders CMS-managed pages (About, FAQ, policies). Body is plain text → paragraphs; never raw HTML. */
export default function InfoPage({ slug: fixed }: { slug?: string }) {
  const params = useParams();
  const slug = fixed ?? params.slug;
  const { pages, ready } = useContent();
  const page = pages.find((p) => p.slug === slug);
  useSeo({ title: page?.title });
  if (!ready) return <div className="container-x py-20"><div className="skeleton h-10 w-1/3" /></div>;
  if (!page) return <Empty title="Page not found" />;
  return (
    <article className="container-x max-w-3xl py-12 md:py-20 page-enter">
      <h1 className="text-5xl md:text-6xl">{page.title}</h1>
      <div className="mt-8 space-y-5 text-[15px] leading-relaxed text-ink/80">
        {page.body.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}
      </div>
    </article>
  );
}

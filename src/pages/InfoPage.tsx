import { Navigate, useParams } from 'react-router-dom';
import { useContent } from '../context/ContentContext';
import { useSeo } from '../hooks/useSeo';
import { Empty } from '../components/common/ui';
import InfoContent from '../components/common/InfoContent';
import { NotFound } from './Misc';
import { findPublishedPage, slugPattern } from '../lib/infoContent';

export default function InfoPage({ slug: fixed }: { slug?: string }) {
  const { slug: parameter } = useParams();
  const slug = fixed ?? parameter;
  const { pages } = useContent();
  const page = findPublishedPage(pages, slug);
  useSeo({ title: page?.title });
  if (!page) return fixed ? <Empty title="Page not found" /> : <NotFound />;
  if (page.slug !== slug && slugPattern.test(page.slug)) return <Navigate to={`/${page.slug}`} replace />;
  return (
    <article className="container-x max-w-3xl py-12 md:py-20 page-enter">
      <InfoContent title={page.title} body={page.body} blocks={page.blocks} />
    </article>
  );
}

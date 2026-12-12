import { createElement, Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { readPageBlocks, sanitizeHref, type InfoBlock, type RichNode } from '../../lib/infoContent';
import Img from './Img';

function richNode(node: RichNode, key: number): ReactNode {
  const children = node.content?.map(richNode);
  const style = { textAlign: node.attrs?.textAlign };
  switch (node.type) {
    case 'text': {
      let text: ReactNode = node.text;
      for (const mark of node.marks ?? []) {
        switch (mark.type) {
          case 'bold': text = <strong>{text}</strong>; break;
          case 'italic': text = <em>{text}</em>; break;
          case 'underline': text = <u>{text}</u>; break;
          case 'strike': text = <s>{text}</s>; break;
          case 'link': {
            const href = sanitizeHref(mark.attrs?.href);
            if (href) text = href.startsWith('/')
              ? <Link className="text-burgundy underline underline-offset-4" to={href}>{text}</Link>
              : <a className="text-burgundy underline underline-offset-4" href={href}>{text}</a>;
            break;
          }
        }
      }
      return <Fragment key={key}>{text}</Fragment>;
    }
    case 'hardBreak': return <br key={key} />;
    case 'paragraph': return <p key={key} style={style}>{children}</p>;
    case 'heading': {
      const tag = node.attrs?.level === 4 ? 'h4' : node.attrs?.level === 3 ? 'h3' : 'h2';
      const size = tag === 'h2' ? 'text-3xl' : tag === 'h3' ? 'text-2xl' : 'text-xl';
      return createElement(tag, { key, style, className: `font-serif leading-tight text-ink ${size}` }, children);
    }
    case 'bulletList': return <ul key={key} className="list-disc space-y-2 pl-6">{children}</ul>;
    case 'orderedList': return <ol key={key} className="list-decimal space-y-2 pl-6" start={node.attrs?.start}>{children}</ol>;
    case 'listItem': return <li key={key}>{children}</li>;
    case 'doc': return children;
  }
}

export function InfoBlockView({ block }: { block: InfoBlock }) {
  if (block.type === 'text') return <div className="space-y-5 break-words">{richNode(block.content, 0)}</div>;
  const placement = block.align === 'left' ? 'mr-auto ml-0' : block.align === 'right' ? 'ml-auto mr-0' : 'mx-auto';
  return (
    <figure className={`w-full max-w-xl ${placement}`} style={{ textAlign: block.align }}>
      <Img key={block.mediaId} mediaId={block.mediaId} width={800} className="h-auto w-full" />
      {block.caption && <figcaption className="mt-2 text-sm text-ink/60">{block.caption}</figcaption>}
    </figure>
  );
}

export default function InfoContent({ title, body, blocks }: { title: string; body?: string; blocks?: unknown }) {
  const content = readPageBlocks(blocks);
  return (
    <>
      <h1 className="break-words text-5xl md:text-6xl">{title}</h1>
      <div className="mt-8 space-y-5 text-[15px] leading-relaxed text-ink/80">
        {content
          ? content.map((block) => <InfoBlockView key={block.id} block={block} />)
          : (typeof body === 'string' ? body : '').split(/\n{2,}/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      </div>
    </>
  );
}

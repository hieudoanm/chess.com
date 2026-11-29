import type { FC } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeSlug from 'rehype-slug';
import remarkGfm from 'remark-gfm';

const Markdown: FC<{ content: string }> = ({ content }) => (
  <div className="prose mx-auto w-full max-w-3xl px-5 py-12 sm:px-8">
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeHighlight, rehypeSlug]}>
      {content}
    </ReactMarkdown>
  </div>
);

export default Markdown;

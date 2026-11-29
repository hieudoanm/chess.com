import type { Metadata } from 'next';
import Link from 'next/link';
import type { NextPage } from 'next';
import { getArticles } from '@/lib/articles';

export const metadata: Metadata = {
  title: 'Blog',
  description:
    'Chess statistics and mini-apps built on the public chess.com API, written up as markdown and shipped as runnable Mars notebooks.',
  alternates: { canonical: '/posts/' },
};

const KIND_LABEL: Record<string, string> = {
  notebook: 'mars notebook',
  article: 'article',
};

const formatDate = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const BlogPage: NextPage = () => {
  const articles = getArticles();
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-16">
      <header className="mb-10">
        <p className="text-primary text-sm font-semibold tracking-wider uppercase">
          Blog
        </p>
        <h1 className="mt-2 text-3xl font-bold">Chess mini-apps</h1>
        <p className="text-base-content/60 mt-3">
          Technical writeups for the interactive{' '}
          <Link href="/apps/" className="text-primary hover:underline">
            mini-apps
          </Link>{' '}
          — each post is the executable Mars notebook behind one, runnable
          top-to-bottom against the public chess.com API.
        </p>
      </header>
      <ul className="divide-base-300 divide-y">
        {articles.map((article) => {
          const kind = article.slug.endsWith('-notebook')
            ? 'notebook'
            : 'article';
          return (
            <li key={article.slug}>
              <Link
                href={`/posts/${article.slug}/`}
                className="group hover:bg-base-200/50 -mx-3 flex flex-col gap-1 rounded-xl px-3 py-5 transition-colors">
                <span className="flex flex-wrap items-baseline gap-x-3">
                  <span className="group-hover:text-primary text-lg font-bold">
                    {article.title}
                  </span>
                  {article.date && (
                    <time className="text-base-content/60 text-sm">
                      {formatDate(article.date)}
                    </time>
                  )}
                </span>
                {article.description && (
                  <span className="text-base-content/60 text-sm">
                    {article.description}
                  </span>
                )}
                <span className="mt-1 flex gap-2">
                  <span className="border-primary/40 text-primary rounded-md border px-1.5 py-0.5 text-xs">
                    {KIND_LABEL[kind]}
                  </span>
                  {article.tags.map((tag) => (
                    <span
                      key={tag}
                      className="border-base-300 text-base-content/60 rounded-md border px-1.5 py-0.5 text-xs">
                      {tag}
                    </span>
                  ))}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </main>
  );
};

export default BlogPage;

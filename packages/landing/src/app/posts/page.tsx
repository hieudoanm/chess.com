import type { Metadata } from 'next';
import Link from 'next/link';
import type { NextPage } from 'next';
import type { FC } from 'react';
import { getApp } from '@/app/apps/apps';
import {
  articleLang,
  getArticles,
  seriesKey,
  seriesTitle,
} from '@/lib/articles';
import type { Article } from '@/lib/articles';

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

const titleCase = (key: string): string =>
  key
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

const seriesLabel = (key: string): string => {
  const app = getApp(key);
  return app ? app.title.replace(/^chess\.com /, '') : titleCase(key);
};

interface Series {
  key: string;
  label: string;
  posts: Article[];
}

const groupSeries = (articles: Article[]): Series[] => {
  const groups = new Map<string, Article[]>();
  for (const article of articles) {
    const key = seriesKey(article);
    const list = groups.get(key) ?? [];
    list.push(article);
    groups.set(key, list);
  }
  return Array.from(groups.entries())
    .map(([key, posts]) => ({
      key,
      label: seriesLabel(key),
      posts: [...posts].sort(
        (a, b) => a.order - b.order || a.slug.localeCompare(b.slug)
      ),
    }))
    .sort(
      (a, b) =>
        Math.min(...a.posts.map((p) => p.order)) -
          Math.min(...b.posts.map((p) => p.order)) || a.key.localeCompare(b.key)
    );
};

const LangBadge: FC<{ lang: 'python' | 'rust' | null }> = ({ lang }) =>
  lang ? (
    <span className="border-base-300 text-base-content/60 rounded-md border px-1.5 py-0.5 text-xs">
      {lang}
    </span>
  ) : null;

const PostRow: FC<{ article: Article }> = ({ article }) => {
  const kind = article.slug.endsWith('-notebook') ? 'notebook' : 'article';
  const lang = articleLang(article);
  return (
    <Link
      href={`/posts/${article.slug}/`}
      className="group hover:bg-base-200/50 -mx-3 flex flex-col gap-1 rounded-xl px-3 py-4 transition-colors">
      <span className="flex flex-wrap items-baseline gap-x-3">
        <span className="group-hover:text-primary text-base font-bold">
          {seriesTitle(article)}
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
        <LangBadge lang={lang} />
        <span className="border-primary/40 text-primary rounded-md border px-1.5 py-0.5 text-xs">
          {KIND_LABEL[kind]}
        </span>
        {article.tags
          .filter((tag) => tag !== lang && tag !== 'python' && tag !== 'rust')
          .slice(0, 3)
          .map((tag) => (
            <span
              key={tag}
              className="border-base-300 text-base-content/60 rounded-md border px-1.5 py-0.5 text-xs">
              {tag}
            </span>
          ))}
      </span>
    </Link>
  );
};

const BlogPage: NextPage = () => {
  const series = groupSeries(getArticles());
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-16">
      <header className="mb-10">
        <p className="text-primary text-sm font-semibold tracking-wider uppercase">
          Blog
        </p>
        <h1 className="mt-2 text-3xl font-bold">Chess writeups</h1>
        <p className="text-base-content/60 mt-3">
          Technical writeups for the interactive{' '}
          <Link href="/apps/" className="text-primary hover:underline">
            mini-apps
          </Link>{' '}
          — each series ships as runnable Mars notebooks in both Python and
          Rust, executable top-to-bottom against the public chess.com API.
        </p>
      </header>
      <div className="flex flex-col gap-12">
        {series.map((s) => (
          <section key={s.key}>
            <div className="mb-3 flex items-baseline gap-3">
              <h2 className="text-xl font-bold">{s.label}</h2>
              <span className="text-base-content/50 text-sm">
                {s.posts.length} post{s.posts.length === 1 ? '' : 's'}
              </span>
            </div>
            <ul className="divide-base-300 divide-y">
              {s.posts.map((article) => (
                <li key={article.slug}>
                  <PostRow article={article} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
};

export default BlogPage;

import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { NextPage } from 'next';
import Markdown from '@/components/posts/Markdown';
import { getApp } from '@/app/apps/apps';
import { getArticle, getArticles } from '@/lib/articles';

interface PostPageProps {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams(): { slug: string }[] {
  return getArticles().map((article) => ({ slug: article.slug }));
}

export async function generateMetadata({
  params,
}: PostPageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = getArticle(slug);
  if (!article) return {};
  return {
    title: article.title,
    description: article.description,
    alternates: { canonical: `/posts/${article.slug}/` },
    openGraph: {
      title: `${article.title} — companion.chess.com`,
      description: article.description,
      type: 'article',
    },
  };
}

const formatDate = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const PostPage: NextPage<PostPageProps> = async ({ params }) => {
  const { slug } = await params;
  const article = getArticle(slug);
  if (!article) notFound();
  const app = getApp(slug);

  return (
    <>
      <div className="border-base-300 border-b">
        <div className="text-base-content/60 mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-5 pt-8 pb-4 text-sm sm:px-8">
          <Link href="/posts/" className="text-primary hover:underline">
            Blog
          </Link>
          <span aria-hidden="true">/</span>
          <span>{article.title}</span>
          {article.date && (
            <>
              <span aria-hidden="true">·</span>
              <time>{formatDate(article.date)}</time>
            </>
          )}
        </div>
        <header className="mx-auto w-full max-w-6xl px-5 pb-6 sm:px-8">
          <h1 className="text-2xl font-bold">{article.title}</h1>
          {article.description && (
            <p className="text-base-content/60 mt-2 max-w-3xl text-sm">
              {article.description}
            </p>
          )}
          {app && (
            <p className="mt-3 text-sm">
              <Link
                href={`/apps/${app.slug}/`}
                className="text-primary hover:underline">
                See the interactive app — {app.title} →
              </Link>
            </p>
          )}
        </header>
      </div>
      <Markdown content={article.content} />
    </>
  );
};

export default PostPage;

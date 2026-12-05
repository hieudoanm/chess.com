import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { NextPage } from 'next';
import { APPS, getApp } from '@/app/apps/apps';
import { getArticleByName } from '@/lib/articles';

interface AppPageProps {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams(): { slug: string }[] {
  return APPS.map((app) => ({ slug: app.slug }));
}

export async function generateMetadata({
  params,
}: AppPageProps): Promise<Metadata> {
  const { slug } = await params;
  const app = getApp(slug);
  if (!app) return {};
  return {
    title: app.title,
    description: app.description,
    alternates: { canonical: `/apps/${app.slug}/` },
    openGraph: {
      title: `${app.title} — companion.chess.com`,
      description: app.description,
      type: 'article',
    },
  };
}

const AppPage: NextPage<AppPageProps> = async ({ params }) => {
  const { slug } = await params;
  const app = getApp(slug);
  if (!app) notFound();
  const { Component } = app;
  const article = getArticleByName(slug);

  return (
    <>
      <div className="border-base-300 border-b">
        <div className="text-base-content/60 mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 px-5 pt-8 pb-4 text-sm sm:px-8">
          <Link href="/apps/" className="text-primary hover:underline">
            Apps
          </Link>
          <span aria-hidden="true">/</span>
          <span>{app.title}</span>
        </div>
        <header className="mx-auto w-full max-w-6xl px-5 pb-6 sm:px-8">
          <h1 className="text-2xl font-bold">{app.title}</h1>
          <p className="text-base-content/60 mt-2 max-w-3xl text-sm">
            {app.description}
          </p>
          {article && (
            <p className="mt-3 text-sm">
              <Link
                href={`/posts/${article.slug}/`}
                className="text-primary hover:underline">
                Read the writeup — {article.title} →
              </Link>
            </p>
          )}
        </header>
      </div>
      <Component />
    </>
  );
};

export default AppPage;

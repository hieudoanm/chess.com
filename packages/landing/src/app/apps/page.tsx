import type { Metadata } from 'next';
import Link from 'next/link';
import type { NextPage } from 'next';
import { APPS } from '@/app/apps/apps';

export const metadata: Metadata = {
  title: 'Apps',
  description:
    'Interactive chess statistics built on the public chess.com API — rivalries, records against titled players, and a full insights dashboard.',
  alternates: { canonical: '/apps/' },
};

const AppsPage: NextPage = () => (
  <main className="mx-auto w-full max-w-5xl px-5 py-16">
    <header className="mb-10">
      <p className="text-primary text-sm font-semibold tracking-wider uppercase">
        Apps
      </p>
      <h1 className="mt-2 text-3xl font-bold">Chess mini-apps</h1>
      <p className="text-base-content/60 mt-3 max-w-2xl">
        Interactive reports generated from public chess.com game archives — each
        one also ships as a runnable Mars notebook, written up in the{' '}
        <Link href="/posts/" className="text-primary hover:underline">
          blog
        </Link>
        .
      </p>
    </header>
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {APPS.map((app) => (
        <li key={app.slug}>
          <Link
            href={`/apps/${app.slug}/`}
            className="card border-base-300 hover:border-primary/60 bg-base-100 group flex h-full flex-col rounded-2xl border p-5 transition-colors">
            <div className="mb-3 flex items-center justify-between">
              <span className="bg-primary/10 text-primary flex h-10 w-10 items-center justify-center rounded-xl text-lg font-black">
                {app.title.replace(/^chess\.com /, '').charAt(0)}
              </span>
              <span className="text-primary text-sm font-semibold opacity-0 transition-opacity group-hover:opacity-100">
                Open →
              </span>
            </div>
            <h2 className="group-hover:text-primary text-lg font-bold">
              {app.title}
            </h2>
            <p className="text-base-content/60 mt-2 flex-1 text-sm">
              {app.description}
            </p>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {app.tags.map((tag) => (
                <span
                  key={tag}
                  className="border-base-300 text-base-content/60 rounded-md border px-1.5 py-0.5 text-xs">
                  {tag}
                </span>
              ))}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  </main>
);

export default AppsPage;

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
  <main className="mx-auto w-full max-w-3xl px-5 py-16">
    <header className="mb-10">
      <p className="text-primary text-sm font-semibold tracking-wider uppercase">
        Apps
      </p>
      <h1 className="mt-2 text-3xl font-bold">Chess mini-apps</h1>
      <p className="text-base-content/60 mt-3">
        Interactive reports generated from public chess.com game archives —
        each one also ships as a runnable Mars notebook, written up in the{' '}
        <Link href="/posts/" className="text-primary hover:underline">
          blog
        </Link>
        .
      </p>
    </header>
    <ul className="divide-base-300 divide-y">
      {APPS.map((app) => (
        <li key={app.slug}>
          <Link
            href={`/apps/${app.slug}/`}
            className="group hover:bg-base-200/50 -mx-3 flex flex-col gap-1 rounded-xl px-3 py-5 transition-colors">
            <span className="group-hover:text-primary text-lg font-bold">
              {app.title}
            </span>
            <span className="text-base-content/60 text-sm">
              {app.description}
            </span>
            <span className="mt-1 flex gap-2">
              {app.tags.map((tag) => (
                <span
                  key={tag}
                  className="border-base-300 text-base-content/60 rounded-md border px-1.5 py-0.5 text-xs">
                  {tag}
                </span>
              ))}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  </main>
);

export default AppsPage;

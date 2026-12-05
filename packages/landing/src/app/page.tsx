import type { Metadata, NextPage } from 'next';
import Link from 'next/link';
import type { FC } from 'react';
import CTA from '@/components/molecules/CTA';
import Hero from '@/components/molecules/Hero';
import SectionHead from '@/components/molecules/SectionHead';
import {
  PiArrowRight,
  PiChartLine,
  PiEye,
  PiMedal,
  PiPuzzlePiece,
  PiUsers,
} from 'react-icons/pi';
import insights from '@/components/apps/insights/insights.json';
import rivalries from '@/components/apps/rivalries/rivalries.json';
import stalkers from '@/components/apps/stalkers/stalkers.json';
import versus from '@/components/apps/versus-masters/versus-masters.json';

export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

const GITHUB = 'https://github.com/hieudoanm/companion.chess.com';
const PROFILE = 'https://www.chess.com/member/RedEyesDarknessMetalDrago';

const APPS = [
  {
    icon: PiUsers,
    title: 'Rivalries',
    href: '/apps/rivalries/',
    description:
      'Who you play the most on chess.com — most played, best score, worst matchups, and dead heats across every opponent.',
    stat: `${rivalries.opponents.toLocaleString('en-US')} opponents tracked`,
  },
  {
    icon: PiMedal,
    title: 'Versus Masters',
    href: '/apps/versus-masters/',
    description:
      'Your record against titled players — broken down by title, opening, time control, and game-by-game.',
    stat: `${versus.games.length} games vs masters · ${Math.round(versus.totals.score * 100)}% score`,
  },
  {
    icon: PiChartLine,
    title: 'Insights',
    href: '/apps/insights/',
    description:
      'A chess.com/lichess-style insights dashboard — strengths, weaknesses, accuracy, openings, time-of-day, style and country splits, rating history, form and streaks.',
    stat: `${insights.totals.games.toLocaleString('en-US')} games analysed · ${Object.keys(insights.ratings).length} ratings`,
  },
  {
    icon: PiEye,
    title: 'Stalkers',
    href: '/apps/stalkers/',
    description:
      'An opponent scouting report — opening repertoire, nemesis detection, time trouble, psychological profile and a predictability score.',
    stat: `${Math.round(stalkers.predictability.score)}/100 predictability score`,
  },
];

const STEPS = [
  {
    title: 'Play on chess.com',
    body: 'Every bullet, blitz, rapid and daily game feeds the public chess.com data this site is built on — no API keys, no accounts.',
    snippet: 'chess.com/member/RedEyesDarknessMetalDrago',
  },
  {
    title: 'Scrape the public data',
    body: 'Executable Mars notebooks pull stats, opponents, and games from chess.com’s public endpoints into plain JSON — the payloads are committed to the repo and prerendered into the apps.',
    snippet: 'versus-masters.mars → redeyesdarknessmetaldrago_stats.json',
  },
  {
    title: 'Ship it static',
    body: 'Next.js prerenders every page into static HTML. No server, no database — the whole site is files on GitHub Pages.',
    snippet: 'next build → out/ → Pages',
  },
];

const StepCard: FC<{ step: (typeof STEPS)[number]; index: number }> = ({
  step,
  index,
}) => (
  <article className="card border-base-300 bg-base-100 rounded-2xl border p-6">
    <span className="text-accent mb-2 block font-mono text-sm font-semibold">
      {String(index + 1).padStart(2, '0')}
    </span>
    <h3 className="text-base-content m-0 mb-2 text-lg font-bold">
      {step.title}
    </h3>
    <p className="text-base-content/60 text-sm">{step.body}</p>
    <code className="border-base-300 bg-base-200 text-base-content/60 mt-4 block overflow-x-auto rounded-lg border px-3 py-2 font-mono text-xs">
      {step.snippet}
    </code>
  </article>
);

const ProfileCard: FC = () => (
  <div className="border-base-300 bg-base-100 mx-auto w-full max-w-sm rounded-2xl border shadow-xl">
    <div className="border-base-300 flex items-center gap-4 border-b px-5 py-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- external avatar */}
      <img
        src={versus.player.avatar}
        alt=""
        width={56}
        height={56}
        className="h-14 w-14 rounded-full object-cover"
      />
      <div className="min-w-0">
        <p className="text-base-content m-0 truncate text-base font-bold">
          {versus.player.name}
        </p>
        <p className="text-base-content/50 m-0 truncate font-mono text-xs">
          {versus.username}
        </p>
      </div>
      <a
        href={PROFILE}
        target="_blank"
        rel="noreferrer"
        className="text-primary ml-auto shrink-0 text-xs font-semibold">
        chess.com ↗
      </a>
    </div>
    <div className="divide-base-300 grid grid-cols-3 divide-x text-center">
      <div className="px-4 py-3">
        <p className="text-base-content m-0 text-xl font-bold tabular-nums">
          {versus.totals.wins}
        </p>
        <p className="text-base-content/50 m-0 text-xs">wins</p>
      </div>
      <div className="px-4 py-3">
        <p className="text-base-content m-0 text-xl font-bold tabular-nums">
          {versus.totals.draws}
        </p>
        <p className="text-base-content/50 m-0 text-xs">draws</p>
      </div>
      <div className="px-4 py-3">
        <p className="text-base-content m-0 text-xl font-bold tabular-nums">
          {versus.totals.losses}
        </p>
        <p className="text-base-content/50 m-0 text-xs">losses</p>
      </div>
    </div>
    <div className="border-base-300 border-t px-5 py-3">
      <div className="bg-base-200 flex h-2.5 overflow-hidden rounded-full">
        <div
          className="bg-success h-full"
          style={{
            width: `${(versus.totals.wins / versus.totals.games) * 100}%`,
          }}
        />
        <div
          className="bg-base-300 h-full"
          style={{
            width: `${(versus.totals.draws / versus.totals.games) * 100}%`,
          }}
        />
      </div>
      <p className="text-base-content/50 mt-2 mb-0 text-xs">
        {versus.totals.games} games vs titled players ·{' '}
        {Math.round(versus.totals.score * 100)}% score
      </p>
    </div>
    <div className="border-base-300 border-t px-5 py-3">
      <p className="text-base-content/60 m-0 text-xs">
        Most played rival:{' '}
        <span className="text-base-content font-semibold">
          {rivalries.most_played.name ?? rivalries.most_played.opponent}
        </span>{' '}
        — {rivalries.most_played.games} games,{' '}
        {Math.round(rivalries.most_played.score * 100)}% score
      </p>
    </div>
  </div>
);

const AppCard: FC<{ app: (typeof APPS)[number] }> = ({ app }) => (
  <Link
    href={app.href}
    className="card border-base-300 bg-base-100 group rounded-2xl border p-6 transition-shadow hover:shadow-lg">
    <div className="mb-4 flex items-center justify-between">
      <div className="bg-accent/10 text-accent flex h-11 w-11 items-center justify-center rounded-lg">
        <app.icon className="h-6 w-6" />
      </div>
      <PiArrowRight className="text-base-content/30 group-hover:text-primary h-5 w-5 transition-colors" />
    </div>
    <h3 className="text-base-content m-0 mb-2 text-lg leading-tight font-bold">
      {app.title}
    </h3>
    <p className="text-base-content/60 text-sm">{app.description}</p>
    <p className="text-primary mt-4 mb-0 font-mono text-xs font-semibold">
      {app.stat}
    </p>
  </Link>
);

const HomePage: NextPage = () => (
  <main>
    <Hero
      title="My chess.com, quantified."
      description="A personal chess hub — live stats, bitter rivalries, and records against the world's best, all scraped from public chess.com data and served as a static site."
      primary={{ label: 'Browse the apps', href: '#apps' }}
      secondary={{ label: 'chess.com profile', href: PROFILE, external: true }}
      stats={[
        {
          value: rivalries.opponents.toLocaleString('en-US'),
          label: 'chess.com opponents',
        },
        {
          value: String(versus.games.length),
          label: 'games vs titled players',
        },
        {
          value: `${Math.round(versus.totals.score * 100)}%`,
          label: 'score against masters',
        },
      ]}>
      <ProfileCard />
    </Hero>

    <section id="apps" className="py-20">
      <div className="mx-auto w-full max-w-6xl px-5">
        <SectionHead
          title="Mini-apps"
          description="Interactive reports generated from my chess.com history — every number links back to real games."
        />
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          {APPS.map((app) => (
            <AppCard key={app.href} app={app} />
          ))}
        </div>
      </div>
    </section>

    <section id="how-it-works" className="bg-base-200 py-20">
      <div className="mx-auto w-full max-w-6xl px-5">
        <SectionHead
          title="How this site works"
          description="No backend, no database — chess.com data in, static pages out."
        />
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {STEPS.map((step, i) => (
            <StepCard key={step.title} step={step} index={i} />
          ))}
        </div>
      </div>
    </section>

    <section className="py-20">
      <div className="mx-auto w-full max-w-3xl px-5">
        <div className="card border-base-300 bg-base-100 rounded-2xl border p-6 text-center">
          <div className="bg-accent/10 text-accent mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg">
            <PiPuzzlePiece className="h-6 w-6" />
          </div>
          <h3 className="text-base-content m-0 mb-2 text-lg font-bold">
            Also in this repo: Chess Unlocked
          </h3>
          <p className="text-base-content/60 mx-auto mb-4 max-w-md text-sm">
            An open-source browser extension that replaces Chess.com premium
            features — game review, puzzles, opening explorer, insights — with
            free Lichess.org alternatives.
          </p>
          <a
            href={`${GITHUB}/tree/master/packages/extensions/browsers`}
            target="_blank"
            rel="noreferrer"
            className="btn btn-outline btn-sm">
            View the extension
          </a>
        </div>
      </div>
    </section>

    <CTA
      title="The games continue."
      description="New mini-apps land as the data grows — follow along on GitHub or challenge me on chess.com."
      primary={{ label: 'Challenge me', href: PROFILE, external: true }}
      secondary={{ label: 'View source', href: GITHUB, external: true }}
    />
  </main>
);

export default HomePage;

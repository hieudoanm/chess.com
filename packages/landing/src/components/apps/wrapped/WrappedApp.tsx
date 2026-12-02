'use client';

import { useMemo, useState } from 'react';
import type { FC, ReactNode } from 'react';
import { AppHeader } from '@/components/apps/shared/header';
import {
  OpponentName,
  StatCard,
  WdlBar,
  WdlCounts,
} from '@/components/apps/shared/bits';
import { SortableTable } from '@/components/apps/shared/table';
import type { Column } from '@/components/apps/shared/table';
import type {
  WrappedData,
  WrappedOpponent,
  WrappedYear,
} from '@/components/apps/shared/types';
import data from './wrapped.json';

const wrapped = data as WrappedData;

const SCRIPT_URLS = [
  {
    label: 'Python',
    href: 'https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/python/wrapped-2021.mars',
  },
  {
    label: 'Rust',
    href: 'https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/rust/wrapped-2021.mars',
  },
];

const SPEED_LABELS: Record<string, string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  daily: 'Daily',
  '-': 'Other',
};

const pct = (x: number | null | undefined, digits = 1): string =>
  x == null ? '—' : `${(x * 100).toFixed(digits)}%`;

const ratingDelta = (y: WrappedYear): number | null =>
  y.rating.start != null && y.rating.end != null
    ? y.rating.end - y.rating.start
    : null;

const OppCard: FC<{ label: string; o: WrappedOpponent | null }> = ({
  label,
  o,
}) => (
  <StatCard label={label}>
    {o ? (
      <>
        <div className="mt-1 mb-1">
          <OpponentName opponent={o.username} className="text-lg font-bold" />
        </div>
        <WdlCounts s={o} />
        <WdlBar s={o} />
        <div className="text-base-content/60 mt-1.5 text-xs">
          {o.games} games · score {pct(o.score)}
        </div>
      </>
    ) : (
      <div className="text-base-content/60 mt-1 text-sm">—</div>
    )}
  </StatCard>
);

const NumberCard: FC<{ label: string; value: ReactNode; sub?: string }> = ({
  label,
  value,
  sub,
}) => (
  <StatCard label={label}>
    <div className="mt-1 text-2xl font-bold">{value}</div>
    {sub && (
      <div className="text-base-content/60 mt-1.5 text-xs">{sub}</div>
    )}
  </StatCard>
);

const opponentColumns: Column<WrappedOpponent>[] = [
  {
    key: 'username',
    label: 'Opponent',
    value: (o) => o.username.toLowerCase(),
    render: (o) => <OpponentName opponent={o.username} />,
  },
  {
    key: 'games',
    label: 'Games',
    value: (o) => o.games,
    render: (o) => o.games,
    className: 'text-right',
  },
  {
    key: 'wins',
    label: 'W',
    value: (o) => o.wins,
    render: (o) => <span className="text-success">{o.wins}</span>,
    className: 'text-right',
  },
  {
    key: 'draws',
    label: 'D',
    value: (o) => o.draws,
    render: (o) => <span className="text-warning">{o.draws}</span>,
    className: 'text-right',
  },
  {
    key: 'losses',
    label: 'L',
    value: (o) => o.losses,
    render: (o) => <span className="text-error">{o.losses}</span>,
    className: 'text-right',
  },
  {
    key: 'score',
    label: 'Score',
    value: (o) => o.score,
    render: (o) => pct(o.score),
    className: 'text-right',
  },
];

const MonthChart: FC<{ months: WrappedYear['months'] }> = ({ months }) => {
  const max = Math.max(...months.map((m) => m.games), 1);
  return (
    <div className="flex h-40 items-end gap-1.5">
      {months.map((m) => (
        <div
          key={m.month}
          className="flex flex-1 flex-col items-center gap-1"
          title={`${m.month}: ${m.games} games (${m.wins}W/${m.draws}D/${m.losses}L)`}>
          <div className="text-base-content/60 text-[10px]">
            {m.games >= 1000 ? `${(m.games / 1000).toFixed(1)}k` : m.games}
          </div>
          <div
            className="bg-primary/80 hover:bg-primary w-full rounded-t transition-colors"
            style={{ height: `${Math.max((m.games / max) * 100, 2)}%` }}
          />
          <div className="text-base-content/60 text-[10px]">
            {m.month.slice(5)}
          </div>
        </div>
      ))}
    </div>
  );
};

const WrappedYearView: FC<{ y: WrappedYear }> = ({ y }) => {
  const delta = ratingDelta(y);
  const speedEntries = Object.entries(y.speeds.mix)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  const speedMax = Math.max(...speedEntries.map(([, n]) => n), 1);
  const monthMax = Math.max(...y.months.map((m) => m.games), 1);

  return (
    <div className="flex flex-col gap-8">
      {/* Hero */}
      <div className="card border-primary/30 bg-gradient-to-br from-primary/10 via-transparent to-transparent rounded-2xl border p-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-primary text-sm font-semibold tracking-wider uppercase">
              chess.com Wrapped
            </p>
            <p className="mt-1 text-4xl font-black">{y.year}</p>
            <p className="text-base-content/60 mt-1 text-sm">
              {y.totals.first_game} → {y.totals.last_game}
            </p>
          </div>
          <div className="text-right">
            <div className="text-5xl font-black">
              {y.totals.games.toLocaleString()}
            </div>
            <div className="text-base-content/60 text-sm">games played</div>
          </div>
        </div>
        <div className="mt-4">
          <WdlCounts s={y.totals} />
          <WdlBar s={y.totals} />
          <div className="text-base-content/60 mt-2 text-sm">
            Score {pct(y.totals.score)} · {y.totals.rated_games.toLocaleString()}{' '}
            rated · {y.totals.unique_opponents.toLocaleString()} unique
            opponents · {y.totals.white_games.toLocaleString()} as White
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-6 text-sm">
          <div>
            <span className="text-base-content/60">Rating </span>
            <span className="font-bold">
              {y.rating.start ?? '—'} → {y.rating.end ?? '—'}
            </span>
            {delta != null && (
              <span
                className={`ml-1 font-semibold ${delta >= 0 ? 'text-success' : 'text-error'}`}>
                ({delta >= 0 ? '+' : ''}
                {delta})
              </span>
            )}
            <span className="text-base-content/60 ml-1 text-xs">
              peak {y.rating.max ?? '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Numbers */}
      <section>
        <h2 className="mb-3 text-lg font-bold">The numbers</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <NumberCard
            label="Longest win streak"
            value={y.streaks.longest_win}
            sub="consecutive wins"
          />
          <NumberCard
            label="Longest loss streak"
            value={y.streaks.longest_loss}
            sub="consecutive losses"
          />
          <NumberCard
            label="Busiest day"
            value={y.calendar.busiest_day ?? '—'}
            sub={`${y.calendar.busiest_day_games} games`}
          />
          <NumberCard
            label="Favourite weekday"
            value={y.calendar.top_weekday ?? '—'}
          />
          <NumberCard label="Favourite month" value={y.calendar.top_month ?? '—'} />
          <NumberCard
            label="Favourite opening"
            value={y.openings.favorite?.name ?? '—'}
            sub={
              y.openings.favorite
                ? `${y.openings.favorite.games} games`
                : undefined
            }
          />
        </div>
      </section>

      {/* Opponents */}
      <section>
        <h2 className="mb-3 text-lg font-bold">Opponents</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <OppCard label="Most played" o={y.opponents.top_opponent} />
          <OppCard label="Nemesis" o={y.opponents.nemesis} />
          <OppCard label="Rival" o={y.opponents.rival} />
          <OppCard label="Best record" o={y.opponents.best_opponent} />
        </div>
        {y.opponents.top_opponents.length > 0 && (
          <div className="mt-4 overflow-x-auto">
            <SortableTable
              columns={opponentColumns}
              rows={y.opponents.top_opponents}
              initialSort={{ key: 'games', dir: -1 }}
              rowKey={(o) => o.username}
            />
          </div>
        )}
      </section>

      {/* Activity */}
      <section>
        <h2 className="mb-3 text-lg font-bold">Activity</h2>
        <StatCard label="Games per month">
          <div className="mt-3">
            <MonthChart months={y.months} />
          </div>
          <div className="mt-3 space-y-1.5">
            {y.months.map((m) => (
              <div key={m.month} className="flex items-center gap-2 text-xs">
                <span className="text-base-content/60 w-14 flex-none">
                  {m.month}
                </span>
                <div className="bg-base-300 h-3 flex-1 overflow-hidden rounded-full">
                  <div
                    className="bg-primary/70 h-full rounded-full"
                    style={{ width: `${(m.games / monthMax) * 100}%` }}
                  />
                </div>
                <span className="w-10 flex-none text-right">
                  {m.games.toLocaleString()}
                </span>
                <WdlCounts s={m} />
              </div>
            ))}
          </div>
        </StatCard>
      </section>

      {/* Style */}
      <section>
        <h2 className="mb-3 text-lg font-bold">Style</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <StatCard label="Time controls">
            <div className="mt-3 space-y-2">
              {speedEntries.map(([speed, n]) => (
                <div key={speed} className="flex items-center gap-2 text-sm">
                  <span className="w-14 flex-none">
                    {SPEED_LABELS[speed] ?? speed}
                  </span>
                  <div className="bg-base-300 h-3 flex-1 overflow-hidden rounded-full">
                    <div
                      className="bg-secondary/70 h-full rounded-full"
                      style={{ width: `${(n / speedMax) * 100}%` }}
                    />
                  </div>
                  <span className="text-base-content/60 w-14 flex-none text-right text-xs">
                    {n.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
            {y.speeds.favorite && (
              <p className="text-base-content/60 mt-3 text-xs">
                Favourite:{' '}
                <span className="text-base-content font-semibold">
                  {SPEED_LABELS[y.speeds.favorite.name] ?? y.speeds.favorite.name}
                </span>{' '}
                · {y.speeds.favorite.games.toLocaleString()} games
              </p>
            )}
          </StatCard>
          <StatCard label="Top openings">
            <ol className="mt-3 space-y-2">
              {y.openings.top.map((o, i) => (
                <li key={o.name} className="flex items-baseline gap-2 text-sm">
                  <span className="text-primary w-5 flex-none font-bold">
                    {i + 1}.
                  </span>
                  <span className="flex-1">{o.name}</span>
                  <span className="text-base-content/60 text-xs">
                    {o.games.toLocaleString()}
                  </span>
                </li>
              ))}
            </ol>
          </StatCard>
        </div>
      </section>
    </div>
  );
};

export const WrappedApp: FC = () => {
  const years = useMemo(() => wrapped.years, []);
  const [year, setYear] = useState(years[years.length - 1].year);
  const current = years.find((y) => y.year === year) ?? years[years.length - 1];

  return (
    <div className="px-5 py-6">
      <AppHeader
        player={wrapped.player}
        fallbackName={wrapped.username}
        subtitle={`Wrapped ${years[0].year}–${years[years.length - 1].year}`}
        generatedAt={wrapped.generated_at}
        scriptUrls={SCRIPT_URLS}
      />
      <div className="mx-auto w-full max-w-6xl">
        <div className="mb-6 flex flex-wrap gap-2">
          {years.map((y) => (
            <button
              key={y.year}
              type="button"
              onClick={() => setYear(y.year)}
              className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition-colors ${
                y.year === current.year
                  ? 'border-primary bg-primary text-primary-content'
                  : 'border-base-300 text-base-content/70 hover:border-primary/50'
              }`}>
              {y.year}
            </button>
          ))}
        </div>
        <WrappedYearView y={current} />
      </div>
    </div>
  );
};

export default WrappedApp;

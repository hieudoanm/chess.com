'use client';

import { useMemo } from 'react';
import type { FC, ReactNode } from 'react';
import { AppHeader } from '@/components/apps/shared/header';
import { memberUrl, ScoreStat, StatCard } from '@/components/apps/shared/bits';
import { SortableTable } from '@/components/apps/shared/table';
import type { Column } from '@/components/apps/shared/table';
import type {
  FormRow,
  InsightsData,
  InsightsProfileDimensions,
  InsightGame,
  OpeningStats,
  WdlStats,
} from '@/components/apps/shared/types';
import data from './insights.json';

const stats = data as InsightsData;

const SCRIPT_URLS = [
  {
    label: 'Python',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/python/insights.mars',
  },
  {
    label: 'Rust',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/rust/insights.mars',
  },
];

const CLASS_ORDER = ['bullet', 'blitz', 'rapid', 'daily'];
const CLASS_LABELS: Record<string, string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  daily: 'Daily',
};

const DAYPART_ORDER = ['night', 'morning', 'afternoon', 'evening'];
const DAYPART_LABELS: Record<string, string> = {
  night: 'Night',
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
};

const DIMENSION_KEYS = [
  'time_control',
  'colour',
  'opening',
  'time_of_day_utc',
  'style',
  'country',
] as const;
const DIMENSION_LABELS: Record<(typeof DIMENSION_KEYS)[number], string> = {
  time_control: 'Time control',
  colour: 'Colour',
  opening: 'Opening',
  time_of_day_utc: 'Time of day (UTC)',
  style: 'Style',
  country: 'Opponent country',
};

const outcomeClass = (o: string): string =>
  o === 'win' ? 'text-success' : o === 'draw' ? 'text-warning' : 'text-error';

const Card: FC<{ title: string; className?: string; children: ReactNode }> = ({
  title,
  className,
  children,
}) => (
  <div
    className={`card border-base-300 bg-base-100 rounded-2xl border p-5 ${className ?? ''}`}>
    <h2 className="text-base-content/60 mb-3 text-xs font-semibold tracking-wider uppercase">
      {title}
    </h2>
    {children}
  </div>
);

interface NamedWdl extends WdlStats {
  name: string;
}

const wdlColumns: Column<NamedWdl>[] = [
  {
    key: 'name',
    label: 'Name',
    value: (r) => r.name.toLowerCase(),
    render: (r) => r.name,
  },
  {
    key: 'games',
    label: 'Games',
    value: (r) => r.games,
    className: 'text-right',
    render: (r) => r.games,
  },
  {
    key: 'wins',
    label: 'W',
    value: (r) => r.wins,
    className: 'text-right text-success',
    render: (r) => r.wins,
  },
  {
    key: 'draws',
    label: 'D',
    value: (r) => r.draws,
    className: 'text-right text-warning',
    render: (r) => r.draws,
  },
  {
    key: 'losses',
    label: 'L',
    value: (r) => r.losses,
    className: 'text-right text-error',
    render: (r) => r.losses,
  },
  {
    key: 'score',
    label: 'Score',
    value: (r) => r.score,
    className: 'text-right font-semibold',
    render: (r) => `${(r.score * 100).toFixed(1)}%`,
  },
];

const classRows: NamedWdl[] = CLASS_ORDER.filter(
  (c) => stats.by_class[c]?.games > 0
).map((c) => ({
  name: CLASS_LABELS[c] ?? c,
  ...stats.by_class[c],
}));
const colorRows: NamedWdl[] = ['white', 'black']
  .filter((c) => stats.by_color[c]?.games > 0)
  .map((c) => ({
    name: c[0].toUpperCase() + c.slice(1),
    ...stats.by_color[c],
  }));
const daypartRows: NamedWdl[] = DAYPART_ORDER.filter(
  (p) => stats.by_time_of_day[p]?.games > 0
).map((p) => ({
  name: DAYPART_LABELS[p] ?? p,
  ...stats.by_time_of_day[p],
}));
const styleRows: NamedWdl[] = (['wild', 'solid'] as const)
  .filter((k) => stats.by_style[k]?.games > 0)
  .map((k) => ({
    name: k === 'wild' ? 'Wild games' : 'Solid games',
    ...stats.by_style[k],
  }));
const countryRows: NamedWdl[] = stats.by_country.map((c) => ({
  name: c.country,
  games: c.games,
  wins: c.wins,
  draws: c.draws,
  losses: c.losses,
  score: c.score,
}));

const openingColumns: Column<OpeningStats>[] = [
  {
    key: 'name',
    label: 'Opening',
    value: (o) => o.name.toLowerCase(),
    render: (o) => o.name,
  },
  {
    key: 'games',
    label: 'Games',
    value: (o) => o.games,
    className: 'text-right',
    render: (o) => o.games,
  },
  {
    key: 'wins',
    label: 'W',
    value: (o) => o.wins,
    className: 'text-right text-success',
    render: (o) => o.wins,
  },
  {
    key: 'draws',
    label: 'D',
    value: (o) => o.draws,
    className: 'text-right text-warning',
    render: (o) => o.draws,
  },
  {
    key: 'losses',
    label: 'L',
    value: (o) => o.losses,
    className: 'text-right text-error',
    render: (o) => o.losses,
  },
  {
    key: 'score',
    label: 'Score',
    value: (o) => o.score,
    className: 'text-right font-semibold',
    render: (o) => `${(o.score * 100).toFixed(1)}%`,
  },
];

const formColumns: Column<FormRow>[] = [
  {
    key: 'month',
    label: 'Month',
    value: (f) => f.month,
    render: (f) => f.month,
  },
  {
    key: 'games',
    label: 'Games',
    value: (f) => f.games,
    className: 'text-right',
    render: (f) => f.games,
  },
  {
    key: 'wins',
    label: 'W',
    value: (f) => f.wins,
    className: 'text-right text-success',
    render: (f) => f.wins,
  },
  {
    key: 'draws',
    label: 'D',
    value: (f) => f.draws,
    className: 'text-right text-warning',
    render: (f) => f.draws,
  },
  {
    key: 'losses',
    label: 'L',
    value: (f) => f.losses,
    className: 'text-right text-error',
    render: (f) => f.losses,
  },
  {
    key: 'score',
    label: 'Score',
    value: (f) => f.score,
    className: 'text-right font-semibold',
    render: (f) => `${(f.score * 100).toFixed(1)}%`,
  },
];

const gameColumns: Column<InsightGame>[] = [
  {
    key: 'date',
    label: 'Date',
    value: (g) => g.date,
    render: (g) => g.date,
  },
  {
    key: 'opponent',
    label: 'Opponent',
    value: (g) => g.opponent.toLowerCase(),
    render: (g) => (
      <a
        href={memberUrl(g.opponent)}
        target="_blank"
        rel="noopener noreferrer"
        className="text-base-content hover:text-primary hover:underline">
        {g.opponent}
      </a>
    ),
  },
  {
    key: 'color',
    label: 'Colour',
    value: (g) => g.color,
    render: (g) => g.color,
  },
  {
    key: 'outcome',
    label: 'Outcome',
    value: (g) => g.outcome,
    className: 'font-semibold',
    render: (g) => <span className={outcomeClass(g.outcome)}>{g.outcome}</span>,
  },
  {
    key: 'opening',
    label: 'Opening',
    value: (g) => g.opening.toLowerCase(),
    render: (g) => g.opening,
  },
  {
    key: 'time_class',
    label: 'Class',
    value: (g) => g.time_class,
    render: (g) => CLASS_LABELS[g.time_class] ?? g.time_class,
  },
  {
    key: 'accuracy',
    label: 'Acc',
    value: (g) => g.accuracy ?? -1,
    className: 'text-right',
    render: (g) =>
      g.accuracy != null ? g.accuracy.toFixed(0) : <span>—</span>,
  },
];

const Sparkline: FC<{ points: { month: string; rating: number }[] }> = ({
  points,
}) => {
  const path = useMemo(() => {
    if (points.length < 2) return '';
    const ratings = points.map((p) => p.rating);
    const lo = Math.min(...ratings);
    const hi = Math.max(...ratings);
    const span = hi - lo || 1;
    const step = 100 / (points.length - 1);
    return points
      .map(
        (p, i) =>
          `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(2)},${(28 - ((p.rating - lo) / span) * 24).toFixed(2)}`
      )
      .join(' ');
  }, [points]);
  if (!path) return null;
  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      className="h-10 w-full">
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
};

const ProfileCard: FC<{ title: string; dims: InsightsProfileDimensions }> = ({
  title,
  dims,
}) => (
  <Card title={title}>
    <dl className="space-y-2.5">
      {DIMENSION_KEYS.map((key) => {
        const pick = dims[key];
        return (
          <div key={key} className="flex items-baseline justify-between gap-4">
            <dt className="text-base-content/60 shrink-0 text-xs">
              {DIMENSION_LABELS[key]}
            </dt>
            <dd className="text-right text-sm">
              <span className="font-semibold">{pick?.name ?? '—'}</span>
              {pick != null && (
                <span className="text-base-content/60 ml-2 text-xs">
                  {(pick.score * 100).toFixed(1)}% · {pick.games} games
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  </Card>
);

const WhimsicalCard: FC = () => {
  const w = stats.insights_profile.whimsical;
  const picks = [
    ['Best time of day (UTC)', w.best_time_of_day],
    ['Worst time of day (UTC)', w.worst_time_of_day],
    ['Most active', w.most_active_time_of_day],
    ['Best country', w.best_country],
    ['Worst country', w.worst_country],
    ['Most played opening', w.most_played_opening],
  ] as const;
  return (
    <Card title="Whimsical stats" className="lg:col-span-2">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {picks.map(([label, pick]) => (
          <div key={label} className="border-base-300 rounded-xl border p-4">
            <div className="text-base-content/60 text-xs font-semibold tracking-wider uppercase">
              {label}
            </div>
            <div className="mt-1 text-lg leading-snug font-bold">
              {pick?.name ?? '—'}
            </div>
            {pick != null && (
              <div className="text-base-content/60 mt-1.5 text-xs">
                {(pick.score * 100).toFixed(1)}% · {pick.games} games
              </div>
            )}
          </div>
        ))}
        <div className="border-base-300 rounded-xl border p-4">
          <div className="text-base-content/60 text-xs font-semibold tracking-wider uppercase">
            Wild vs solid
          </div>
          <div className="mt-1 text-lg font-bold">
            {(w.wild_vs_solid.wild.score * 100).toFixed(1)}% /{' '}
            {(w.wild_vs_solid.solid.score * 100).toFixed(1)}%
          </div>
          <div className="text-base-content/60 mt-1.5 text-xs">
            wild / solid · wildness median {w.wildness_median}
          </div>
        </div>
      </div>
      <p className="text-base-content/60 mt-3 text-xs">
        Country stats cover {stats.country_coverage.opponents} opponents across{' '}
        {stats.country_coverage.games} games — frequent opponents only. Wildness
        is a capture/check density proxy from the PGN, not Chess.com&apos;s
        official classification.
      </p>
    </Card>
  );
};

const InsightsApp: FC = () => {
  const ratingEntries = Object.entries(stats.ratings).sort(
    ([a], [b]) => CLASS_ORDER.indexOf(a) - CLASS_ORDER.indexOf(b)
  );
  const acc = stats.accuracy;

  return (
    <>
      <AppHeader
        player={stats.player}
        fallbackName={stats.username}
        subtitle="Insights"
        generatedAt={stats.generated_at}
        scriptUrls={SCRIPT_URLS}
      />
      <main className="mx-auto w-full max-w-6xl px-5 py-10">
        <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <ScoreStat
            label="Overall"
            s={stats.totals}
            sub={`${stats.form.length} months`}
          />
          {CLASS_ORDER.filter((c) => stats.by_class[c]?.games > 0).map((c) => (
            <ScoreStat
              key={c}
              label={CLASS_LABELS[c] ?? c}
              s={stats.by_class[c]}
            />
          ))}
        </div>

        <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {ratingEntries.map(([cls, rating]) => (
            <StatCard key={cls} label={CLASS_LABELS[cls] ?? cls}>
              <div className="mt-1 text-2xl font-bold">{rating}</div>
              <div className="text-base-content/60 mt-1.5 text-xs">
                current rating
              </div>
            </StatCard>
          ))}
        </div>

        <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <ProfileCard
            title="Strengths"
            dims={stats.insights_profile.strengths}
          />
          <ProfileCard
            title="Weaknesses"
            dims={stats.insights_profile.weaknesses}
          />
          <WhimsicalCard />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card title="By time control">
            <SortableTable
              columns={wdlColumns}
              rows={classRows}
              initialSort={{ key: 'games', dir: -1 }}
            />
          </Card>
          <Card title="By colour">
            <SortableTable
              columns={wdlColumns}
              rows={colorRows}
              initialSort={{ key: 'games', dir: -1 }}
            />
          </Card>
          <Card title="By time of day (UTC)">
            <SortableTable
              columns={wdlColumns}
              rows={daypartRows}
              initialSort={{ key: 'games', dir: -1 }}
            />
          </Card>
          <Card title="By style">
            <SortableTable
              columns={wdlColumns}
              rows={styleRows}
              initialSort={{ key: 'games', dir: -1 }}
            />
          </Card>
          <Card title="Top openings" className="lg:col-span-2">
            <SortableTable
              columns={openingColumns}
              rows={stats.by_opening}
              initialSort={{ key: 'games', dir: -1 }}
              rowKey={(o) => o.name}
            />
          </Card>
          <Card title="By country" className="lg:col-span-2">
            <SortableTable
              columns={wdlColumns}
              rows={countryRows}
              initialSort={{ key: 'games', dir: -1 }}
            />
            <p className="text-base-content/60 mt-3 text-xs">
              Covers {stats.country_coverage.opponents} frequent opponents
              across {stats.country_coverage.games} games.
            </p>
          </Card>
          <Card title="Accuracy" className="lg:col-span-2">
            <div className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {(
                [
                  ['Mean accuracy', acc.mean, `${acc.games} reviewed games`],
                  ['Win', acc.by_outcome.win, 'avg accuracy'],
                  ['Draw', acc.by_outcome.draw, 'avg accuracy'],
                  ['Loss', acc.by_outcome.loss, 'avg accuracy'],
                ] as const
              ).map(([label, value, sub]) => (
                <div
                  key={label}
                  className="border-base-300 rounded-xl border p-4">
                  <div className="text-base-content/60 text-xs font-semibold tracking-wider uppercase">
                    {label}
                  </div>
                  <div className="mt-1 text-2xl font-bold">
                    {value != null ? value.toFixed(1) : '—'}
                  </div>
                  <div className="text-base-content/60 mt-1.5 text-xs">
                    {sub}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-base-content/60 mb-3 text-xs">
              {acc.sloppy} of {acc.games} reviewed games finished below 70%
              accuracy. chess.com only publishes accuracies for a minority of
              games.
            </p>
            <SortableTable
              columns={[
                {
                  key: 'date',
                  label: 'Date',
                  value: (g) => g.date,
                  render: (g) => g.date,
                },
                {
                  key: 'opponent',
                  label: 'Opponent',
                  value: (g) => g.opponent.toLowerCase(),
                  render: (g) => g.opponent,
                },
                {
                  key: 'outcome',
                  label: 'Outcome',
                  value: (g) => g.outcome,
                  render: (g) => (
                    <span className={outcomeClass(g.outcome)}>{g.outcome}</span>
                  ),
                },
                {
                  key: 'accuracy',
                  label: 'Accuracy',
                  value: (g) => g.accuracy ?? -1,
                  className: 'text-right font-semibold',
                  render: (g) =>
                    g.accuracy != null ? g.accuracy.toFixed(1) : '—',
                },
              ]}
              rows={acc.worst}
              initialSort={{ key: 'accuracy', dir: 1 }}
              rowKey={(g, i) => `${g.date}-${g.opponent}-${i}`}
            />
          </Card>
          <Card title="Rating history" className="lg:col-span-2">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Object.entries(stats.rating_monthly)
                .filter(([, pts]) => pts.length > 1)
                .map(([cls, pts]) => (
                  <div key={cls}>
                    <div className="text-base-content/60 mb-1 flex justify-between text-xs">
                      <span>{CLASS_LABELS[cls] ?? cls}</span>
                      <span>
                        {pts[0].rating} → {pts[pts.length - 1].rating}
                      </span>
                    </div>
                    <Sparkline points={pts} />
                  </div>
                ))}
            </div>
          </Card>
          <Card title="Streaks">
            <dl className="grid grid-cols-3 gap-4 text-center">
              {(
                [
                  ['Unbeaten', stats.streaks.unbeaten],
                  ['Wins between losses', stats.streaks.wins_between_defeats],
                  ['Worst skid', stats.streaks.worst_skid],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-base-content/60 text-xs tracking-wider uppercase">
                    {label}
                  </dt>
                  <dd className="mt-1 text-2xl font-bold">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card title="Monthly form">
            <SortableTable
              columns={formColumns}
              rows={[...stats.form].reverse()}
              initialSort={{ key: 'month', dir: -1 }}
              rowKey={(f) => f.month}
            />
          </Card>
          <Card
            title={`Recent games (${stats.recent.length})`}
            className="lg:col-span-2">
            <SortableTable
              columns={gameColumns}
              rows={stats.recent}
              initialSort={{ key: 'date', dir: -1 }}
              rowKey={(g, i) => `${g.date}-${g.opponent}-${i}`}
            />
          </Card>
        </div>
      </main>
    </>
  );
};

export default InsightsApp;

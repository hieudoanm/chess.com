'use client';

import type { FC, ReactNode } from 'react';
import { AppHeader } from '@/components/apps/shared/header';
import {
  memberUrl,
  OpponentName,
  ScoreStat,
  StatCard,
  WdlCounts,
} from '@/components/apps/shared/bits';
import { SortableTable } from '@/components/apps/shared/table';
import type { Column } from '@/components/apps/shared/table';
import type {
  NemesisStat,
  RatingBandStats,
  RatingDrop,
  StalkerOpening,
  StalkersData,
} from '@/components/apps/shared/types';
import data from './stalkers.json';

const stalkers = data as StalkersData;

const SCRIPT_URLS = [
  {
    label: 'Python',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/python/stalkers.mars',
  },
  {
    label: 'Rust',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/rust/stalkers.mars',
  },
];

const CLASS_ORDER = ['bullet', 'blitz', 'rapid', 'daily'];
const CLASS_LABELS: Record<string, string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  daily: 'Daily',
};

const pct = (x: number | null | undefined, digits = 1): string =>
  x == null ? '—' : `${(x * 100).toFixed(digits)}%`;

const LOSS_METHOD_LABELS: Record<string, string> = {
  timeout: 'Flagged (timeout)',
  resigned: 'Resignation',
  checkmated: 'Checkmate',
  abandoned: 'Abandoned',
  other: 'Other',
};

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

const openingColumns: Column<StalkerOpening>[] = [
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
    key: 'wdl',
    label: 'W-D-L',
    render: (o) => <WdlCounts s={o} />,
  },
  {
    key: 'score',
    label: 'Score',
    value: (o) => o.score,
    className: 'text-right font-semibold',
    render: (o) => pct(o.score, 0),
  },
  {
    key: 'share',
    label: 'Share',
    value: (o) => o.share,
    className: 'text-right',
    render: (o) => pct(o.share, 1),
  },
];

const nemesisColumns: Column<NemesisStat>[] = [
  {
    key: 'opponent',
    label: 'Opponent',
    value: (n) => n.opponent.toLowerCase(),
    render: (n) => <OpponentName opponent={n.opponent} />,
  },
  {
    key: 'games',
    label: 'Games',
    value: (n) => n.games,
    className: 'text-right',
    render: (n) => n.games,
  },
  {
    key: 'wdl',
    label: 'W-D-L',
    render: (n) => <WdlCounts s={n} />,
  },
  {
    key: 'score',
    label: 'Score',
    value: (n) => n.score,
    className: 'text-right font-semibold',
    render: (n) => pct(n.score, 1),
  },
  {
    key: 'avg_opp_rating',
    label: 'Avg rating',
    value: (n) => n.avg_opp_rating ?? -1,
    className: 'text-right',
    render: (n) => n.avg_opp_rating ?? '—',
  },
  {
    key: 'first_date',
    label: 'First',
    value: (n) => n.first_date,
    render: (n) => n.first_date,
  },
  {
    key: 'last_date',
    label: 'Last',
    value: (n) => n.last_date,
    render: (n) => n.last_date,
  },
];

const bandColumns: Column<RatingBandStats>[] = [
  {
    key: 'band',
    label: 'Opponent rating',
    value: (b) => b.band,
    render: (b) => b.band,
  },
  {
    key: 'games',
    label: 'Games',
    value: (b) => b.games,
    className: 'text-right',
    render: (b) => b.games,
  },
  {
    key: 'wdl',
    label: 'W-D-L',
    render: (b) => <WdlCounts s={b} />,
  },
  {
    key: 'score',
    label: 'Score',
    value: (b) => b.score,
    className: 'text-right font-semibold',
    render: (b) => pct(b.score, 1),
  },
];

const dropColumns: Column<RatingDrop>[] = [
  {
    key: 'date',
    label: 'Date',
    value: (d) => d.date,
    render: (d) => d.date,
  },
  {
    key: 'opponent',
    label: 'Opponent',
    value: (d) => d.opponent.toLowerCase(),
    render: (d) => (
      <a
        href={memberUrl(d.opponent)}
        target="_blank"
        rel="noopener noreferrer"
        className="text-base-content hover:text-primary hover:underline">
        {d.opponent}
      </a>
    ),
  },
  {
    key: 'speed',
    label: 'Speed',
    value: (d) => d.speed,
    render: (d) => CLASS_LABELS[d.speed] ?? d.speed,
  },
  {
    key: 'delta',
    label: 'Δ rating',
    value: (d) => d.delta,
    className: 'text-right font-semibold text-error',
    render: (d) => d.delta,
  },
  {
    key: 'rating',
    label: 'Rating',
    value: (d) => d.rating ?? -1,
    className: 'text-right',
    render: (d) => d.rating ?? '—',
  },
];

const sampleText = (s: {
  games: number;
  score: number | null;
  wins?: number;
  draws?: number;
  losses?: number;
}): string => {
  const wdl =
    s.wins != null ? ` · ${s.wins}W ${s.draws ?? 0}D ${s.losses ?? 0}L` : '';
  return `${s.games.toLocaleString()} games${wdl}`;
};

const StalkersApp: FC = () => {
  const p = stalkers.predictability;
  const nemesis = stalkers.nemesis[0];
  const ur = stalkers.upset_record;
  const acc = stalkers.accuracy;
  const psy = stalkers.psychology;
  const md = psy.mean_rating_delta;

  const classEntries = [
    ...CLASS_ORDER.filter((c) => stalkers.by_class[c]?.games > 0).map(
      (c) => [CLASS_LABELS[c], stalkers.by_class[c]] as const
    ),
    ...Object.entries(stalkers.by_class).filter(
      ([c]) => !CLASS_ORDER.includes(c) && stalkers.by_class[c].games > 0
    ),
  ];

  const lossTotal = Math.max(
    1,
    Object.values(stalkers.loss_methods).reduce((a, b) => a + b, 0)
  );

  return (
    <>
      <AppHeader
        player={stalkers.player}
        fallbackName={stalkers.username}
        subtitle="Stalkers"
        generatedAt={stalkers.generated_at}
        scriptUrls={SCRIPT_URLS}
      />
      <main className="mx-auto w-full max-w-6xl px-5 py-10">
        <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <ScoreStat
            label="Overall"
            s={stalkers.totals}
            sub={`${stalkers.games_count.toLocaleString()} games`}
          />
          {classEntries.map(([label, s]) => (
            <ScoreStat key={label} label={label} s={s} />
          ))}
        </div>

        <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <StatCard label="Predictability">
            <div className="mt-1 text-2xl font-bold">
              {p.score.toFixed(0)}
              <span className="text-base-content/60 text-sm font-normal">
                /100
              </span>
            </div>
            <div className="text-base-content/60 mt-1.5 text-xs">
              top-5 openings cover {pct(p.top5_share, 0)} ·{' '}
              {p.distinct_openings.toLocaleString()} distinct
            </div>
          </StatCard>
          <StatCard label="Most played opening">
            <div className="mt-1 text-sm leading-snug font-semibold">
              {p.most_played}
            </div>
            <div className="text-base-content/60 mt-1.5 text-xs">
              {pct(p.most_played_share, 1)} of all games
            </div>
          </StatCard>
          <StatCard label="Nemesis">
            {nemesis ? (
              <>
                <div className="mt-1">
                  <OpponentName opponent={nemesis.opponent} />
                </div>
                <div className="text-base-content/60 mt-1.5 text-xs">
                  {nemesis.games} games · score {pct(nemesis.score)}
                </div>
              </>
            ) : (
              <div className="text-base-content/60 mt-1 text-sm">—</div>
            )}
          </StatCard>
          <StatCard label="vs higher-rated">
            <div className="mt-1 text-2xl font-bold">{pct(ur.score)}</div>
            <div className="text-base-content/60 mt-1.5 text-xs">
              {ur.games.toLocaleString()} games
              {ur.avg_rating_gap != null
                ? ` · avg gap ${ur.avg_rating_gap} pts`
                : ''}
            </div>
          </StatCard>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card
            title="Opening repertoire (most played)"
            className="lg:col-span-2">
            <SortableTable
              columns={openingColumns}
              rows={stalkers.repertoire}
              initialSort={{ key: 'games', dir: -1 }}
              rowKey={(o) => o.name}
            />
          </Card>
          <Card
            title={`Best openings (min 10 games, top ${stalkers.best_openings.length})`}>
            <SortableTable
              columns={openingColumns}
              rows={stalkers.best_openings}
              initialSort={{ key: 'score', dir: -1 }}
              rowKey={(o) => o.name}
            />
          </Card>
          <Card
            title={`Worst openings (min 10 games, top ${stalkers.worst_openings.length})`}>
            <SortableTable
              columns={openingColumns}
              rows={stalkers.worst_openings}
              initialSort={{ key: 'score', dir: 1 }}
              rowKey={(o) => o.name}
            />
          </Card>
          <Card
            title={`Nemesis — who beats you most (top ${stalkers.nemesis.length}, min 5 games)`}
            className="lg:col-span-2">
            <SortableTable
              columns={nemesisColumns}
              rows={stalkers.nemesis}
              initialSort={{ key: 'score', dir: 1 }}
              rowKey={(n) => n.opponent}
            />
            {stalkers.most_played && (
              <p className="text-base-content/60 mt-3 text-xs">
                Most played overall:{' '}
                <OpponentName opponent={stalkers.most_played.opponent} /> —{' '}
                {stalkers.most_played.games} games, score{' '}
                {pct(stalkers.most_played.score)}
              </p>
            )}
          </Card>
          <Card title="How losses happen">
            <div className="space-y-2">
              {Object.entries(stalkers.loss_methods).map(([method, count]) => (
                <div key={method} className="flex items-center gap-3 text-sm">
                  <span className="text-base-content/60 w-32 flex-none">
                    {LOSS_METHOD_LABELS[method] ?? method}
                  </span>
                  <div className="bg-base-300 h-2 flex-1 overflow-hidden rounded-full">
                    <div
                      className="bg-error h-full"
                      style={{
                        width: `${(count / lossTotal) * 100}%`,
                      }}
                    />
                  </div>
                  <span className="w-10 flex-none text-right font-semibold">
                    {count.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
            <p className="text-base-content/60 mt-3 text-xs">
              chess.com reports the method on the losing side — a timeout is a
              flag, not a blunder count.
            </p>
          </Card>
          <Card title="Psychological profile">
            <dl className="grid grid-cols-2 gap-4 text-center sm:grid-cols-3">
              {(
                [
                  [
                    'After a loss',
                    pct(psy.after_loss.score),
                    sampleText(psy.after_loss),
                  ],
                  [
                    'After 2+ losses',
                    pct(psy.after_2plus_losses.score),
                    sampleText(psy.after_2plus_losses),
                  ],
                  ['Win streak', `${psy.best_win_streak}`, 'longest'],
                  ['Loss streak', `${psy.worst_loss_streak}`, 'longest'],
                  [
                    'Δ after win',
                    `${md.win != null ? md.win.toFixed(1) : '—'}`,
                    'mean rating',
                  ],
                  [
                    'Δ after loss',
                    `${md.loss != null ? md.loss.toFixed(1) : '—'}`,
                    'mean rating',
                  ],
                ] as const
              ).map(([label, value, sub]) => (
                <div key={label}>
                  <dt className="text-base-content/60 text-xs tracking-wider uppercase">
                    {label}
                  </dt>
                  <dd className="mt-1 text-2xl font-bold">{value}</dd>
                  <dd className="text-base-content/60 text-xs">{sub}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card title="Biggest rating collapses">
            <SortableTable
              columns={dropColumns}
              rows={psy.biggest_drops}
              initialSort={{ key: 'delta', dir: 1 }}
              rowKey={(d, i) => `${d.date}-${d.opponent}-${i}`}
            />
          </Card>
          <Card title="Record by opponent rating">
            <SortableTable
              columns={bandColumns}
              rows={stalkers.by_rating_band}
              initialSort={{ key: 'band', dir: 1 }}
              rowKey={(b) => b.band}
            />
            <p className="text-base-content/60 mt-3 text-xs">
              vs higher-rated opponents: {ur.games.toLocaleString()} games,
              score {pct(ur.score)}
              {ur.avg_rating_gap != null
                ? ` (avg gap ${ur.avg_rating_gap} pts)`
                : ''}
              .
            </p>
          </Card>
          <Card title="Accuracy (sparse)" className="lg:col-span-2">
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
            <p className="text-base-content/60 text-xs">
              {acc.sloppy} of {acc.games} reviewed games finished below 70%
              accuracy. chess.com only publishes accuracies for a minority of
              games — the public API exposes no engine evaluations, so true
              blunder counts are impossible.
            </p>
          </Card>
        </div>
      </main>
    </>
  );
};

export default StalkersApp;

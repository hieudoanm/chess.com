'use client';

import type { FC, ReactNode } from 'react';
import { AppHeader } from '@/components/apps/shared/header';
import { OpponentCell, PersonStat } from '@/components/apps/shared/bits';
import { SortableTable } from '@/components/apps/shared/table';
import type { Column } from '@/components/apps/shared/table';
import type { OpponentStat } from '@/components/apps/shared/types';
import data from './rivalries.json';
import type { RivalriesData } from '@/components/apps/shared/types';

const rivalries = data as RivalriesData;

const SCRIPT_URLS = [
  {
    label: 'Python',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/python/rivalries.mars',
  },
  {
    label: 'Rust',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/rust/rivalries.mars',
  },
];

const opponentColumns = (withRank: boolean): Column<OpponentStat>[] => [
  ...(withRank
    ? [
        {
          key: 'rank',
          label: '#',
          className: 'text-right',
          render: (_o: OpponentStat, i: number) => (
            <span className="text-base-content/60">{i + 1}</span>
          ),
        } satisfies Column<OpponentStat>,
      ]
    : []),
  {
    key: 'opponent',
    label: 'Opponent',
    value: (o) => o.opponent.toLowerCase(),
    render: (o) => <OpponentCell o={o} showDot />,
  },
  {
    key: 'title',
    label: 'Title',
    value: (o) => (o.title || '').toLowerCase(),
    render: (o) => o.title || '',
  },
  {
    key: 'games',
    label: 'Games',
    value: (o) => o.games,
    render: (o) => o.games,
  },
  {
    key: 'wins',
    label: 'W',
    value: (o) => o.wins,
    className: 'text-success',
    render: (o) => o.wins,
  },
  {
    key: 'draws',
    label: 'D',
    value: (o) => o.draws,
    className: 'text-warning',
    render: (o) => o.draws,
  },
  {
    key: 'losses',
    label: 'L',
    value: (o) => o.losses,
    className: 'text-error',
    render: (o) => o.losses,
  },
  {
    key: 'score',
    label: 'Score',
    value: (o) => o.score,
    className: 'font-semibold',
    render: (o) => `${(o.score * 100).toFixed(0)}%`,
  },
  {
    key: 'first',
    label: 'First',
    value: (o) => o.first_date,
    render: (o) => o.first_date,
  },
  {
    key: 'last',
    label: 'Last',
    value: (o) => o.last_date,
    render: (o) => o.last_date,
  },
];

const Card: FC<{ title: string; children: ReactNode }> = ({
  title,
  children,
}) => (
  <div className="card border-base-300 bg-base-100 rounded-2xl border p-5">
    <h2 className="text-base-content/60 mb-3 text-xs font-semibold tracking-wider uppercase">
      {title}
    </h2>
    {children}
  </div>
);

const RivalriesApp: FC = () => {
  const minGames = rivalries.min_games || 5;
  return (
    <>
      <AppHeader
        player={rivalries.player}
        fallbackName={rivalries.username}
        subtitle="Rivalries"
        generatedAt={rivalries.generated_at}
        scriptUrls={SCRIPT_URLS}
      />
      <main className="mx-auto w-full max-w-6xl px-5 py-10">
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <PersonStat label="Most played" o={rivalries.most_played} />
          <PersonStat
            label="Dead heat"
            o={rivalries.dead_heat}
            tag={{ label: 'rival', className: 'bg-warning text-neutral-900' }}
          />
          <PersonStat label="Beat me most" o={rivalries.beat_me_most} />
        </div>
        <div className="grid grid-cols-1 gap-6">
          <Card
            title={`I play the most against (top ${rivalries.most.length})`}>
            <SortableTable
              columns={opponentColumns(true)}
              rows={rivalries.most}
              initialSort={{ key: 'games', dir: -1 }}
              rowKey={(o) => o.opponent}
            />
          </Card>
          <Card
            title={`I score against them most (top ${rivalries.best.length}, min ${minGames} games)`}>
            <SortableTable
              columns={opponentColumns(true)}
              rows={rivalries.best}
              initialSort={{ key: 'score', dir: -1 }}
              rowKey={(o) => o.opponent}
            />
          </Card>
          <Card
            title={`They score against me most (top ${rivalries.worst.length}, min ${minGames} games)`}>
            <SortableTable
              columns={opponentColumns(true)}
              rows={rivalries.worst}
              initialSort={{ key: 'score', dir: 1 }}
              rowKey={(o) => o.opponent}
            />
          </Card>
        </div>
      </main>
    </>
  );
};

export default RivalriesApp;

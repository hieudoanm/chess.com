'use client';

import { useMemo } from 'react';
import type { FC, ReactNode } from 'react';
import {
  ecoColumns,
  formColumns,
  gameColumns,
  opponentColumns,
  titleColumns,
} from '@/components/apps/shared/columns';
import type { FormRow } from '@/components/apps/shared/columns';
import { AppHeader } from '@/components/apps/shared/header';
import { ScoreStat } from '@/components/apps/shared/bits';
import { SortableTable } from '@/components/apps/shared/table';
import type {
  VersusMastersData,
  WdlStats,
} from '@/components/apps/shared/types';
import data from './versus-masters.json';

const stats = data as VersusMastersData;

const SCRIPT_URLS = [
  {
    label: 'Python',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/python/versus-masters.mars',
  },
  {
    label: 'Rust',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/rust/versus-masters.mars',
  },
];

const SPEED_ORDER = ['bullet', 'blitz', 'rapid', '-'];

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

const VersusMastersApp: FC = () => {
  const speeds = useMemo(
    () =>
      SPEED_ORDER.map(
        (k) => [k === '-' ? 'other' : k, stats.by_speed[k]] as const
      ).filter(([, s]) => s && s.games > 0),
    []
  );

  const formRows = useMemo<FormRow[]>(() => {
    const games = [...stats.games].reverse();
    return Array.from({ length: 10 }, (_, i) => {
      const n = (i + 1) * 10;
      const rows = games.slice(0, n);
      const wins = rows.filter((g) => g.outcome === 'win').length;
      const draws = rows.filter((g) => g.outcome === 'draw').length;
      const losses = rows.filter((g) => g.outcome === 'loss').length;
      const s: WdlStats = {
        games: rows.length,
        wins,
        draws,
        losses,
        score: rows.length ? (wins + 0.5 * draws) / rows.length : 0,
      };
      return { last: n, s };
    });
  }, []);

  return (
    <>
      <AppHeader
        player={stats.player}
        fallbackName={stats.username}
        subtitle="chess.com Versus Masters"
        generatedAt={stats.generated_at}
        scriptUrls={SCRIPT_URLS}
      />
      <main className="mx-auto w-full max-w-6xl px-5 py-10">
        <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <ScoreStat
            label="Overall"
            s={stats.totals}
            sub={`${stats.opponents.length} opponents`}
          />
          {speeds.map(([label, s]) => (
            <ScoreStat key={label} label={label} s={s} />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card title="By title (score vs holders)">
            <SortableTable
              columns={titleColumns}
              rows={stats.by_title}
              initialSort={{ key: '', dir: -1 }}
            />
          </Card>
          <Card title="Top ECO openings">
            <SortableTable
              columns={ecoColumns}
              rows={stats.by_eco.slice(0, 20)}
              initialSort={{ key: '', dir: -1 }}
            />
          </Card>
          <Card title="Recent form">
            <SortableTable
              columns={formColumns(stats.totals.score)}
              rows={formRows}
              initialSort={{ key: '', dir: -1 }}
            />
          </Card>
          <Card title={`Opponents (${stats.opponents.length})`}>
            <SortableTable
              columns={opponentColumns}
              rows={stats.opponents}
              initialSort={{ key: 'games', dir: -1 }}
              rowKey={(o) => o.opponent}
            />
          </Card>
          <Card
            title={`Games (${stats.games.length})`}
            className="lg:col-span-2">
            <SortableTable
              columns={gameColumns}
              rows={[...stats.games].reverse()}
              initialSort={{ key: 'date', dir: -1 }}
              rowKey={(g, i) => `${g.date}-${g.opponent}-${i}`}
            />
          </Card>
        </div>
      </main>
    </>
  );
};

export default VersusMastersApp;

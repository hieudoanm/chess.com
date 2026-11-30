'use client';

import type { FC, ReactNode } from 'react';
import type { OpponentStat, WdlStats } from '@/components/apps/shared/types';

export const memberUrl = (username: string): string =>
  `https://www.chess.com/member/${encodeURIComponent(username)}`;

export const WdlCounts: FC<{ s: WdlStats }> = ({ s }) => (
  <span className="flex gap-3 text-sm">
    <span className="text-success">{s.wins}W</span>
    <span className="text-warning">{s.draws}D</span>
    <span className="text-error">{s.losses}L</span>
  </span>
);

export const WdlBar: FC<{ s: WdlStats }> = ({ s }) => {
  const total = s.games || 1;
  const segments: [number, string][] = [
    [s.wins, 'bg-success'],
    [s.draws, 'bg-warning'],
    [s.losses, 'bg-error'],
  ];
  return (
    <div className="bg-base-300 mt-1 h-2 overflow-hidden rounded-full">
      <div className="flex h-full">
        {segments.map(([count, cls]) => (
          <div
            key={cls}
            className={cls}
            style={{ width: `${(count / total) * 100}%` }}
          />
        ))}
      </div>
    </div>
  );
};

export const ScoreDot: FC<{ score: number }> = ({ score }) => {
  const positive = score > 0.55;
  const negative = score < 0.45;
  const cls = positive ? 'bg-success' : negative ? 'bg-error' : 'bg-warning';
  const label = positive
    ? 'you score well'
    : negative
      ? 'they score well'
      : 'evenly matched';
  return (
    <span
      title={`${label}: you ${Math.round(score * 100)}%`}
      className={`inline-block h-2 w-2 flex-none rounded-full ${cls}`}
    />
  );
};

export const OpponentName: FC<{ opponent: string; className?: string }> = ({
  opponent,
  className,
}) => (
  <a
    href={memberUrl(opponent)}
    target="_blank"
    rel="noopener noreferrer"
    className={`text-base-content hover:text-primary ${className ?? 'hover:underline'}`}>
    {opponent}
  </a>
);

export const OpponentCell: FC<{ o: OpponentStat; showDot?: boolean }> = ({
  o,
  showDot = false,
}) => (
  <span className="flex items-center gap-2">
    {o.avatar ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={o.avatar}
        alt=""
        loading="lazy"
        className="h-5 w-5 flex-none rounded"
      />
    ) : (
      <span className="bg-base-300 h-5 w-5 flex-none rounded" />
    )}
    {showDot && <ScoreDot score={o.score} />}
    <OpponentName opponent={o.opponent} />
  </span>
);

export const StatCard: FC<{ label: ReactNode; children: ReactNode }> = ({
  label,
  children,
}) => (
  <div className="card border-base-300 bg-base-100 rounded-2xl border p-4">
    <div className="text-base-content/60 text-xs font-semibold tracking-wider uppercase">
      {label}
    </div>
    {children}
  </div>
);

export const PersonStat: FC<{
  label: string;
  o?: OpponentStat;
  tag?: { label: string; className: string };
}> = ({ label, o, tag }) => {
  if (!o) {
    return (
      <StatCard label={label}>
        <div className="text-base-content/60 mt-1 text-sm">—</div>
      </StatCard>
    );
  }
  return (
    <StatCard
      label={
        <>
          {label}
          {tag && (
            <span
              className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase ${tag.className}`}>
              {tag.label}
            </span>
          )}
        </>
      }>
      <div className="mt-1 mb-1">
        <OpponentCell o={o} />
      </div>
      <WdlCounts s={o} />
      <WdlBar s={o} />
      <div className="text-base-content/60 mt-1.5 text-xs">
        {o.games} games · score {((o.score ?? 0) * 100).toFixed(1)}%
      </div>
    </StatCard>
  );
};

export const ScoreStat: FC<{ label: string; s: WdlStats; sub?: string }> = ({
  label,
  s,
  sub,
}) => (
  <StatCard label={label}>
    <div className="mt-1 text-2xl font-bold">
      {((s.score ?? 0) * 100).toFixed(1)}
      <span className="text-base-content/60 text-sm font-normal">%</span>
    </div>
    <div className="mt-1.5">
      <WdlCounts s={s} />
    </div>
    <WdlBar s={s} />
    <div className="text-base-content/60 mt-1.5 text-xs">
      {s.games} games{sub ? ` · ${sub}` : ''}
    </div>
  </StatCard>
);

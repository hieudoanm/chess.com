'use client';

import { toPng } from 'html-to-image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  WdlStats,
} from '@/components/apps/shared/types';
import data from './wrapped.json';
import {
  FiChevronLeft,
  FiDownload,
  FiPause,
  FiPlay,
  FiX,
} from 'react-icons/fi';

const wrapped = data as WrappedData;

const SCRIPT_URLS = [
  {
    label: 'Python',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/python/wrapped-2021.mars',
  },
  {
    label: 'Rust',
    href: 'https://github.com/hieudoanm/companion.chess.com/blob/master/packages/landing/mars/posts/rust/wrapped-2021.mars',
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
    {sub && <div className="text-base-content/60 mt-1.5 text-xs">{sub}</div>}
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
  const BAR_H = 96;
  return (
    <div className="flex h-40 items-end gap-1.5">
      {months.map((m) => {
        const h = Math.max((m.games / max) * BAR_H, 3);
        return (
          <div
            key={m.month}
            className="flex flex-1 flex-col items-center justify-end gap-1"
            title={`${m.month}: ${m.games} games (${m.wins}W/${m.draws}D/${m.losses}L)`}>
            <div className="text-base-content/60 text-[10px]">
              {m.games >= 1000 ? `${(m.games / 1000).toFixed(1)}k` : m.games}
            </div>
            <div className="flex w-full items-end" style={{ height: BAR_H }}>
              <div
                className="bg-primary/80 hover:bg-primary w-full rounded-t transition-colors"
                style={{ height: h }}
              />
            </div>
            <div className="text-base-content/60 text-[10px]">
              {m.month.slice(5)}
            </div>
          </div>
        );
      })}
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
      <div className="card border-primary/30 from-primary/10 rounded-2xl border bg-gradient-to-br via-transparent to-transparent p-6">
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
            Score {pct(y.totals.score)} ·{' '}
            {y.totals.rated_games.toLocaleString()} rated ·{' '}
            {y.totals.unique_opponents.toLocaleString()} unique opponents ·{' '}
            {y.totals.white_games.toLocaleString()} as White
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
          <NumberCard
            label="Favourite month"
            value={y.calendar.top_month ?? '—'}
          />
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
                  {SPEED_LABELS[y.speeds.favorite.name] ??
                    y.speeds.favorite.name}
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

/* ------------------------------------------------------------------ */
/* Stories (9:16, exportable)                                          */
/* ------------------------------------------------------------------ */

const STORY_W = 540;
const STORY_H = 960;
const STORY_SLIDE_MS = 6000;

// Brand-fixed palette so exported PNGs look identical in either site theme.
const S = {
  bg: '#101418',
  panel: '#1a2027',
  green: '#81b64c',
  greenDark: '#62913c',
  gold: '#f0c75e',
  red: '#e05252',
  text: '#f4f6f8',
  dim: '#9aa4b0',
};

const StoryFrame: FC<{ children: ReactNode }> = ({ children }) => (
  <div
    className="relative flex flex-col overflow-hidden"
    style={{
      width: STORY_W,
      height: STORY_H,
      background: `linear-gradient(180deg, ${S.bg} 0%, #0b0e12 100%)`,
      color: S.text,
      fontFamily: 'inherit',
    }}>
    <div
      className="pointer-events-none absolute inset-0 opacity-[0.07]"
      style={{
        backgroundImage:
          'radial-gradient(circle at 1px 1px, #fff 1px, transparent 0)',
        backgroundSize: '28px 28px',
      }}
    />
    <div className="relative flex h-full flex-col p-10">{children}</div>
  </div>
);

const StoryKicker: FC<{ children: ReactNode }> = ({ children }) => (
  <p
    className="text-[13px] font-bold tracking-[0.3em] uppercase"
    style={{ color: S.green }}>
    {children}
  </p>
);

const StoryBig: FC<{ children: ReactNode; size?: number }> = ({
  children,
  size = 96,
}) => (
  <div
    className="leading-none font-black"
    style={{ fontSize: size, color: S.text }}>
    {children}
  </div>
);

const StoryLabel: FC<{ children: ReactNode }> = ({ children }) => (
  <p
    className="text-[15px] font-semibold tracking-wider uppercase"
    style={{ color: S.dim }}>
    {children}
  </p>
);

const StoryStat: FC<{ label: string; value: ReactNode; accent?: string }> = ({
  label,
  value,
  accent,
}) => (
  <div className="rounded-2xl p-4" style={{ background: S.panel }}>
    <StoryLabel>{label}</StoryLabel>
    <div
      className="mt-1 font-black"
      style={{ fontSize: 34, color: accent ?? S.text }}>
      {value}
    </div>
  </div>
);

const StoryWdl: FC<{ s: WdlStats }> = ({ s }) => {
  const total = Math.max(s.wins + s.draws + s.losses, 1);
  const seg = (n: number, color: string) => (
    <div
      style={{
        width: `${(n / total) * 100}%`,
        background: color,
        height: '100%',
      }}
    />
  );
  return (
    <div className="flex h-4 w-full overflow-hidden rounded-full">
      {seg(s.wins, S.green)}
      {seg(s.draws, S.gold)}
      {seg(s.losses, S.red)}
    </div>
  );
};

const StoryMonthChart: FC<{ months: WrappedYear['months'] }> = ({ months }) => {
  const max = Math.max(...months.map((m) => m.games), 1);
  const BAR_H = 190;
  return (
    <div className="flex h-56 items-stretch gap-2">
      {months.map((m) => {
        const h = Math.max((m.games / max) * BAR_H, 4);
        return (
          <div
            key={m.month}
            className="flex flex-1 flex-col items-center justify-end gap-1"
            title={`${m.month}: ${m.games} games`}>
            <div className="flex w-full items-end" style={{ height: BAR_H }}>
              <div
                style={{
                  width: '100%',
                  height: h,
                  background: `linear-gradient(180deg, ${S.green}, ${S.greenDark})`,
                  borderRadius: '5px 5px 0 0',
                }}
              />
            </div>
            <span className="text-[10px]" style={{ color: S.dim }}>
              {m.month.slice(5)}
            </span>
          </div>
        );
      })}
    </div>
  );
};

const StoryOppMini: FC<{ label: string; o: WrappedOpponent | null }> = ({
  label,
  o,
}) => (
  <div className="rounded-2xl p-4" style={{ background: S.panel }}>
    <div className="flex items-baseline justify-between gap-2">
      <StoryLabel>{label}</StoryLabel>
      {o && (
        <span className="text-xs font-bold" style={{ color: S.green }}>
          {pct(o.score)}
        </span>
      )}
    </div>
    {o ? (
      <>
        <div className="mt-1 truncate text-xl font-black">
          <OpponentName opponent={o.username} />
        </div>
        <div className="mt-2">
          <StoryWdl s={o} />
        </div>
        <div className="mt-2 flex justify-between text-xs font-bold">
          <span style={{ color: S.green }}>{o.wins}W</span>
          <span style={{ color: S.gold }}>{o.draws}D</span>
          <span style={{ color: S.red }}>{o.losses}L</span>
        </div>
        <p className="mt-1.5 text-xs" style={{ color: S.dim }}>
          {o.games} games · you scored {pct(o.score)}
        </p>
      </>
    ) : (
      <p className="mt-1 text-sm" style={{ color: S.dim }}>
        —
      </p>
    )}
  </div>
);

const StoryBar: FC<{
  label: string;
  value: number;
  max: number;
  display: string;
}> = ({ label, value, max, display }) => (
  <div className="flex items-center gap-2 text-sm">
    <span className="w-16 flex-none font-semibold">{label}</span>
    <div
      className="h-3 flex-1 overflow-hidden rounded-full"
      style={{ background: '#0b0e12' }}>
      <div
        className="h-full rounded-full"
        style={{
          width: `${(value / max) * 100}%`,
          background: `linear-gradient(90deg, ${S.green}, ${S.greenDark})`,
        }}
      />
    </div>
    <span
      className="w-14 flex-none text-right text-xs"
      style={{ color: S.dim }}>
      {display}
    </span>
  </div>
);

const buildStorySlides = (y: WrappedYear): ReactNode[] => {
  const t = y.totals;
  const delta = ratingDelta(y);
  const slideCount = 7;
  const slides: ReactNode[] = [];
  const speedEntries = Object.entries(y.speeds.mix)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  const speedMax = Math.max(...speedEntries.map(([, n]) => n), 1);
  const peakMonth = y.months.reduce(
    (a, m) => (a == null || m.games > a.games ? m : a),
    null as WrappedYear['months'][number] | null
  );

  // 1 — Intro
  slides.push(
    <StoryFrame key="intro">
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <StoryKicker>chess.com Wrapped</StoryKicker>
        <StoryBig size={140}>{y.year}</StoryBig>
        <p className="mt-6 text-xl" style={{ color: S.dim }}>
          {wrapped.player.name ?? wrapped.username}
        </p>
        <div
          className="mt-10 rounded-3xl px-10 py-6"
          style={{ background: S.panel }}>
          <StoryBig size={72}>{t.games.toLocaleString()}</StoryBig>
          <StoryLabel>games played</StoryLabel>
        </div>
        <p className="mt-8 text-sm" style={{ color: S.dim }}>
          {t.first_game} → {t.last_game}
          {y.rating.min != null && y.rating.max != null && (
            <>
              {' '}
              · rating range {y.rating.min}–{y.rating.max}
            </>
          )}
        </p>
      </div>
      <StoryFooter index={0} count={slideCount} />
    </StoryFrame>
  );

  // 2 — Score + rating
  slides.push(
    <StoryFrame key="score">
      <StoryKicker>Your year in numbers</StoryKicker>
      <div className="flex flex-1 flex-col justify-center">
        <div className="mt-6">
          <StoryWdl s={t} />
          <div className="mt-4 flex justify-between text-lg font-bold">
            <span style={{ color: S.green }}>{t.wins.toLocaleString()}W</span>
            <span style={{ color: S.gold }}>{t.draws.toLocaleString()}D</span>
            <span style={{ color: S.red }}>{t.losses.toLocaleString()}L</span>
          </div>
          <p className="mt-2 text-sm" style={{ color: S.dim }}>
            Score {pct(t.score)} · {t.rated_games.toLocaleString()} rated ·{' '}
            {t.unique_opponents.toLocaleString()} opponents ·{' '}
            {t.white_games.toLocaleString()} as White
          </p>
        </div>
        <div className="mt-8 grid grid-cols-2 gap-3">
          <StoryStat
            label="Rating"
            value={
              <>
                {y.rating.start ?? '—'}
                <span style={{ color: S.dim }}> → </span>
                {y.rating.end ?? '—'}
                {delta != null && (
                  <span
                    style={{
                      color: delta >= 0 ? S.green : S.red,
                      fontSize: 22,
                    }}>
                    {' '}
                    ({delta >= 0 ? '+' : ''}
                    {delta})
                  </span>
                )}
              </>
            }
          />
          <StoryStat
            label="Rating range"
            value={
              y.rating.min != null && y.rating.max != null
                ? `${y.rating.min}–${y.rating.max}`
                : '—'
            }
          />
          <StoryStat label="Best win streak" value={y.streaks.longest_win} />
          <StoryStat label="Worst loss streak" value={y.streaks.longest_loss} />
          <StoryStat label="Score" value={pct(t.score)} accent={S.gold} />
          <StoryStat
            label="Unique opponents"
            value={t.unique_opponents.toLocaleString()}
          />
        </div>
      </div>
      <StoryFooter index={1} count={slideCount} />
    </StoryFrame>
  );

  // 3 — Calendar
  slides.push(
    <StoryFrame key="calendar">
      <StoryKicker>When you played</StoryKicker>
      <div className="flex flex-1 flex-col justify-center">
        <div className="mt-6 grid grid-cols-2 gap-3">
          <StoryStat
            label="Busiest day"
            value={y.calendar.busiest_day ?? '—'}
          />
          <StoryStat
            label="Games that day"
            value={y.calendar.busiest_day_games ?? '—'}
            accent={S.gold}
          />
          <StoryStat
            label="Favourite weekday"
            value={y.calendar.top_weekday ?? '—'}
          />
          <StoryStat
            label="Favourite month"
            value={y.calendar.top_month ?? '—'}
          />
        </div>
        <div className="mt-5 rounded-2xl p-4" style={{ background: S.panel }}>
          <StoryLabel>Favourite opening</StoryLabel>
          <div className="mt-1 text-xl leading-snug font-black">
            {y.openings.favorite?.name ?? '—'}
          </div>
          <p className="mt-1 text-sm" style={{ color: S.dim }}>
            {y.openings.favorite
              ? `${y.openings.favorite.games.toLocaleString()} games`
              : ''}
            {` · active in ${y.months.filter((m) => m.games > 0).length} of ${y.months.length} months`}
          </p>
        </div>
      </div>
      <StoryFooter index={2} count={slideCount} />
    </StoryFrame>
  );

  // 4 — Opponents: all four cards
  slides.push(
    <StoryFrame key="opponents">
      <StoryKicker>The people you played</StoryKicker>
      <div className="flex flex-1 flex-col justify-center">
        <div className="mt-6 flex flex-col gap-2.5">
          <StoryOppMini label="Most played" o={y.opponents.top_opponent} />
          <StoryOppMini label="Nemesis" o={y.opponents.nemesis} />
          <StoryOppMini label="Rival" o={y.opponents.rival} />
          <StoryOppMini label="Best record" o={y.opponents.best_opponent} />
        </div>
      </div>
      <StoryFooter index={3} count={slideCount} />
    </StoryFrame>
  );

  // 5 — Style: speeds + openings
  slides.push(
    <StoryFrame key="style">
      <StoryKicker>How you play</StoryKicker>
      <div className="flex flex-1 flex-col justify-center">
        <div className="space-y-2.5">
          {speedEntries.map(([speed, n]) => (
            <StoryBar
              key={speed}
              label={SPEED_LABELS[speed] ?? speed}
              value={n}
              max={speedMax}
              display={n.toLocaleString()}
            />
          ))}
        </div>
        {y.speeds.favorite && (
          <p className="mt-3 text-sm" style={{ color: S.dim }}>
            Favourite:{' '}
            <span className="font-bold" style={{ color: S.text }}>
              {SPEED_LABELS[y.speeds.favorite.name] ?? y.speeds.favorite.name}
            </span>{' '}
            · {y.speeds.favorite.games.toLocaleString()} games (
            {pct(y.speeds.favorite.games / Math.max(t.games, 1))})
          </p>
        )}
        <div className="mt-4 rounded-2xl p-4" style={{ background: S.panel }}>
          <StoryLabel>Top openings</StoryLabel>
          <ol className="mt-2 space-y-1.5">
            {y.openings.top.slice(0, 5).map((o, i) => (
              <li key={o.name} className="flex items-baseline gap-2 text-sm">
                <span className="font-bold" style={{ color: S.green }}>
                  {i + 1}.
                </span>
                <span className="flex-1 leading-snug">{o.name}</span>
                <span style={{ color: S.dim }}>{o.games.toLocaleString()}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <StoryFooter index={4} count={slideCount} />
    </StoryFrame>
  );

  // 5 — Activity
  slides.push(
    <StoryFrame key="activity">
      <StoryKicker>Monthly activity</StoryKicker>
      <div className="mt-4 flex flex-1 flex-col justify-center">
        <StoryMonthChart months={y.months} />
        <div className="mt-4 grid grid-cols-3 gap-3">
          <StoryStat
            label="Total"
            value={y.months.reduce((a, m) => a + m.games, 0).toLocaleString()}
          />
          <StoryStat
            label="Avg / month"
            value={Math.round(
              y.months.reduce((a, m) => a + m.games, 0) /
                Math.max(y.months.length, 1)
            ).toLocaleString()}
          />
          <StoryStat
            label="Peak month"
            value={peakMonth?.month ?? '—'}
            accent={S.gold}
          />
        </div>
        {y.opponents.top_opponents.length > 0 && (
          <div className="mt-4 rounded-2xl p-4" style={{ background: S.panel }}>
            <StoryLabel>Most frequent opponents</StoryLabel>
            <ol className="mt-2 space-y-1">
              {y.opponents.top_opponents.slice(0, 5).map((o, i) => (
                <li
                  key={o.username}
                  className="flex items-baseline gap-2 text-sm">
                  <span
                    className="w-4 flex-none font-bold"
                    style={{ color: S.dim }}>
                    {i + 1}
                  </span>
                  <span className="flex-1 truncate font-semibold">
                    {o.username}
                  </span>
                  <span style={{ color: S.dim }}>
                    {o.games}g · {pct(o.score)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
      <StoryFooter index={5} count={slideCount} />
    </StoryFrame>
  );

  // 6 — Outro
  slides.push(
    <StoryFrame key="outro">
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <StoryKicker>That&apos;s your {y.year}</StoryKicker>
        <StoryBig size={88}>chess.com Wrapped</StoryBig>
        {y.openings.favorite && (
          <p className="mt-6 text-lg" style={{ color: S.dim }}>
            Signature opening:{' '}
            <span className="font-bold" style={{ color: S.text }}>
              {y.openings.favorite.name}
            </span>
          </p>
        )}
        <p className="mt-10 text-sm" style={{ color: S.dim }}>
          Share your year — tap download on any slide.
        </p>
      </div>
      <StoryFooter index={6} count={slideCount} />
    </StoryFrame>
  );

  return slides;
};

const StoryFooter: FC<{ index: number; count: number }> = ({
  index,
  count,
}) => (
  <div className="mt-auto flex items-center justify-between pt-6">
    <span className="text-xs font-semibold" style={{ color: S.dim }}>
      chess.com/wrapped
    </span>
    <span className="text-xs" style={{ color: S.dim }}>
      {index + 1} / {count}
    </span>
  </div>
);

const StoryProgress: FC<{
  state: 'done' | 'active' | 'todo';
  paused?: boolean;
}> = ({ state, paused }) => (
  <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/20">
    {state !== 'todo' && (
      <div
        className="h-full bg-white"
        style={
          state === 'done'
            ? { width: '100%' }
            : {
                animation: `story-progress ${STORY_SLIDE_MS}ms linear forwards`,
                animationPlayState: paused ? 'paused' : 'running',
              }
        }
      />
    )}
  </div>
);

interface StoryViewerProps {
  year: WrappedYear;
  years: WrappedYear[];
  onYear: (year: number) => void;
  onClose: () => void;
}

const StoryViewer: FC<StoryViewerProps> = ({
  year,
  years,
  onYear,
  onClose,
}) => {
  const slides = useMemo(() => buildStorySlides(year), [year]);
  const [index, setIndex] = useState(0);
  const [scale, setScale] = useState(0);
  const [paused, setPaused] = useState(false);
  const [downloading, setDownloading] = useState<number | null>(null);
  const nodesRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const count = slides.length;
  const go = useCallback(
    (dir: 1 | -1) => setIndex((i) => (i + dir + count) % count),
    [count]
  );

  // Fit the 540x960 stage into the viewport, chrome included. Scale is
  // unbounded above — on large screens the story should fill the height.
  useEffect(() => {
    const CHROME = 150; // progress bars + controls + caption + gaps
    const fit = () =>
      setScale(
        Math.min(
          (window.innerHeight - CHROME) / STORY_H,
          (window.innerWidth - 48) / STORY_W
        )
      );
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  // Auto-advance.
  useEffect(() => {
    if (paused) return;
    timerRef.current = setInterval(() => go(1), STORY_SLIDE_MS);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [go, index, paused]);

  // Keyboard navigation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  const restartTimer = () => {
    if (paused) return;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => go(1), STORY_SLIDE_MS);
  };

  const download = async (i: number) => {
    const node = nodesRef.current.get(i);
    if (!node || downloading != null) return;
    setDownloading(i);
    try {
      const url = await toPng(node, {
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor: S.bg,
      });
      const a = document.createElement('a');
      a.href = url;
      a.download = `chesscom-wrapped-${year.year}-story-${i + 1}.png`;
      a.click();
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div
      id="story-viewer"
      className="fixed inset-0 z-50 flex flex-col items-center overflow-hidden bg-black/95">
      <style>{`@keyframes story-progress { from { width: 0 } to { width: 100% } }`}</style>
      {/* Progress bars */}
      <div
        id="story-progress"
        className="flex w-full max-w-md gap-1.5 px-4 pt-4">
        {slides.map((_, i) => (
          <StoryProgress
            key={i}
            state={i < index ? 'done' : i === index ? 'active' : 'todo'}
            paused={paused}
          />
        ))}
      </div>

      {/* Stage */}
      <div
        id="story-stage"
        className="relative flex flex-1 items-center justify-center">
        {/* Hidden export nodes — one per slide, rendered offscreen */}
        <div
          id="story-export-layer"
          aria-hidden
          className="pointer-events-none fixed"
          style={{ left: -10000, top: 0 }}>
          {slides.map((slide, i) => (
            <div
              key={i}
              ref={(el) => {
                if (el)
                  nodesRef.current.set(
                    i,
                    el.firstElementChild as HTMLDivElement
                  );
                else nodesRef.current.delete(i);
              }}
              style={{ marginBottom: 8 }}>
              {slide}
            </div>
          ))}
        </div>

        <div
          id="story-frame"
          className="relative overflow-hidden"
          style={{ width: STORY_W * scale, height: STORY_H * scale }}>
          <div
            id="story-slide"
            className="relative"
            style={{
              width: STORY_W,
              height: STORY_H,
              zoom: scale,
            }}>
            {/* Tap zones */}
            <button
              id="story-prev-zone"
              type="button"
              aria-label="Previous story"
              onClick={() => {
                go(-1);
                restartTimer();
              }}
              className="absolute inset-y-0 left-0 z-10 w-1/3 cursor-pointer"
            />
            <button
              id="story-next-zone"
              type="button"
              aria-label="Next story"
              onClick={() => {
                go(1);
                restartTimer();
              }}
              className="absolute inset-y-0 right-0 z-10 w-1/3 cursor-pointer"
            />
            <div
              id="story-card"
              className="h-full w-full overflow-hidden rounded-2xl shadow-2xl">
              {slides[index]}
            </div>
          </div>
        </div>
      </div>

      {/* Controls */}
      <div
        id="story-controls"
        className="flex w-full max-w-md items-center justify-between gap-3 px-4 pb-5">
        <button
          type="button"
          onClick={() => {
            go(-1);
            restartTimer();
          }}
          className="btn btn-circle btn-ghost btn-sm text-white"
          aria-label="Previous">
          <FiChevronLeft size={18} />
        </button>

        <div id="story-years" className="flex items-center gap-2">
          {years.map((y) => (
            <button
              key={y.year}
              type="button"
              onClick={() => {
                onYear(y.year);
                setIndex(0);
              }}
              className={`rounded-full px-3 py-1 text-xs font-bold transition-colors ${
                y.year === year.year
                  ? 'bg-white text-black'
                  : 'bg-white/10 text-white/70 hover:bg-white/20'
              }`}>
              {y.year}
            </button>
          ))}
        </div>

        <div id="story-actions" className="flex items-center gap-2">
          <button
            id="story-pause"
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="btn btn-circle btn-ghost btn-sm text-white"
            aria-label={paused ? 'Play stories' : 'Pause stories'}>
            {paused ? <FiPlay size={16} /> : <FiPause size={16} />}
          </button>
          <button
            id="story-download"
            type="button"
            onClick={() => download(index)}
            disabled={downloading != null}
            className="btn btn-primary btn-sm gap-1.5"
            aria-label="Download this story as PNG">
            <FiDownload size={14} />
            {downloading === index ? '…' : 'PNG'}
          </button>
          <button
            id="story-close"
            type="button"
            onClick={onClose}
            className="btn btn-circle btn-ghost btn-sm text-white"
            aria-label="Close stories">
            <FiX size={18} />
          </button>
        </div>
      </div>
      <p id="story-hint" className="pb-3 text-center text-[11px] text-white/40">
        {index + 1} / {count} · arrows / tap sides to navigate · PNG exports at
        1080×1920
      </p>
    </div>
  );
};

export const WrappedApp: FC = () => {
  const years = useMemo(() => wrapped.years, []);
  const [year, setYear] = useState(years[years.length - 1].year);
  const [storiesOpen, setStoriesOpen] = useState(false);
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
        <div className="mb-6 flex flex-wrap items-center gap-2">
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
          <button
            type="button"
            onClick={() => setStoriesOpen(true)}
            className="btn btn-primary btn-sm ml-auto gap-1.5">
            ▶ Watch stories
          </button>
        </div>
        <WrappedYearView y={current} />
      </div>
      {storiesOpen && (
        <StoryViewer
          year={current}
          years={years}
          onYear={setYear}
          onClose={() => setStoriesOpen(false)}
        />
      )}
    </div>
  );
};

export default WrappedApp;

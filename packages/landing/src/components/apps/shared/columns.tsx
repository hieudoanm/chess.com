import { OpponentName } from '@/components/apps/shared/bits';
import type { Column } from '@/components/apps/shared/table';
import type {
  EcoStats,
  GameEntry,
  OpponentStat,
  TitleStats,
  WdlStats,
} from '@/components/apps/shared/types';

const OUTCOME_ORDER: Record<string, number> = { win: 0, draw: 1, loss: 2 };

const outcomeClass = (outcome: string): string =>
  outcome === 'win'
    ? 'text-success'
    : outcome === 'draw'
      ? 'text-warning'
      : 'text-error';

export const opponentColumns: Column<OpponentStat>[] = [
  {
    key: 'opponent',
    label: 'Opponent',
    value: (o) => o.opponent.toLowerCase(),
    render: (o) => <OpponentName opponent={o.opponent} />,
  },
  {
    key: 'title',
    label: 'Title',
    value: (o) => o.title.toLowerCase(),
    render: (o) => o.title,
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

export const gameColumns: Column<GameEntry>[] = [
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
    render: (g) => <OpponentName opponent={g.opponent} />,
  },
  {
    key: 'title',
    label: 'Title',
    value: (g) => g.title.toLowerCase(),
    render: (g) => g.title,
  },
  {
    key: 'result',
    label: 'Result',
    value: (g) => g.result,
    render: (g) => g.result,
  },
  {
    key: 'outcome',
    label: 'Outcome',
    value: (g) => OUTCOME_ORDER[g.outcome] ?? 3,
    render: (g) => <span className={outcomeClass(g.outcome)}>{g.outcome}</span>,
  },
  { key: 'eco', label: 'ECO', value: (g) => g.eco, render: (g) => g.eco },
  {
    key: 'time_control',
    label: 'Time control',
    value: (g) => parseInt(g.time_control, 10) || 0,
    render: (g) => g.time_control,
  },
  {
    key: 'speed',
    label: 'Speed',
    value: (g) => g.speed,
    render: (g) => (
      <span className="border-base-300 rounded-md border px-1.5 py-0.5 text-xs">
        {g.speed}
      </span>
    ),
  },
];

const wdlClass = (key: 'wins' | 'draws' | 'losses'): string =>
  key === 'wins'
    ? 'text-success'
    : key === 'draws'
      ? 'text-warning'
      : 'text-error';

const wdlColumn = <T extends WdlStats>(key: 'wins' | 'draws' | 'losses') => ({
  key,
  label: key === 'wins' ? 'W' : key === 'draws' ? 'D' : 'L',
  className: wdlClass(key),
  render: (row: T) => row[key],
});

const scoreColumn = <T extends WdlStats>(digits: number) => ({
  key: 'score',
  label: 'Score',
  className: 'font-semibold',
  render: (row: T) => `${(row.score * 100).toFixed(digits)}%`,
});

export const titleColumns: Column<TitleStats>[] = [
  {
    key: 'title',
    label: 'Title',
    render: (x) => <span className="font-bold">{x.title}</span>,
  },
  { key: 'players', label: 'Players', render: (x) => x.players },
  wdlColumn<TitleStats>('wins'),
  wdlColumn<TitleStats>('draws'),
  wdlColumn<TitleStats>('losses'),
  scoreColumn<TitleStats>(1),
];

export const ecoColumns: Column<EcoStats>[] = [
  { key: 'eco', label: 'ECO', render: (e) => e.eco },
  wdlColumn<EcoStats>('wins'),
  wdlColumn<EcoStats>('draws'),
  wdlColumn<EcoStats>('losses'),
  scoreColumn<EcoStats>(1),
];

export interface FormRow {
  last: number;
  s: WdlStats;
}

export const formColumns = (careerScore: number): Column<FormRow>[] => [
  { key: 'last', label: 'Last', render: (r) => r.last },
  { key: 'games', label: 'Games', render: (r) => r.s.games },
  {
    key: 'wins',
    label: 'W',
    className: 'text-success',
    render: (r) => r.s.wins,
  },
  {
    key: 'draws',
    label: 'D',
    className: 'text-warning',
    render: (r) => r.s.draws,
  },
  {
    key: 'losses',
    label: 'L',
    className: 'text-error',
    render: (r) => r.s.losses,
  },
  {
    key: 'score',
    label: 'Score',
    className: 'font-semibold',
    render: (r) => `${(r.s.score * 100).toFixed(1)}%`,
  },
  {
    key: 'career',
    label: 'Career',
    render: (r) => {
      const delta = r.s.score - careerScore;
      return (
        <span className={delta >= 0 ? 'text-success' : 'text-error'}>
          {delta >= 0 ? '+' : ''}
          {(delta * 100).toFixed(1)}%
        </span>
      );
    },
  },
];

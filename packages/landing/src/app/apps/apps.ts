import type { FC } from 'react';
import InsightsApp from '@/components/apps/InsightsApp';
import RivalriesApp from '@/components/apps/RivalriesApp';
import VersusMastersApp from '@/components/apps/VersusMastersApp';

export interface App {
  slug: string;
  title: string;
  description: string;
  tags: string[];
  Component: FC;
}

export const APPS: App[] = [
  {
    slug: 'rivalries',
    title: 'chess.com Rivalries',
    description:
      'Who a Chess.com player faces the most — most played opponents, dead heats, best scores, and worst matchups, computed from the public API.',
    tags: ['chess', 'stats'],
    Component: RivalriesApp,
  },
  {
    slug: 'versus-masters',
    title: 'chess.com Versus Masters',
    description:
      'A Chess.com player’s record against titled players — GMs, IMs, FMs, CMs, NMs and the women titles — by title, opening, and time control.',
    tags: ['chess', 'stats'],
    Component: VersusMastersApp,
  },
  {
    slug: 'insights',
    title: 'chess.con Insights',
    description:
      'A Chess.com player’s Insights dashboard rebuilt from the public API — accuracy, openings, time controls, colour splits, rating history, form and streaks.',
    tags: ['chess', 'stats'],
    Component: InsightsApp,
  },
];

export const getApp = (slug: string): App | undefined =>
  APPS.find((app) => app.slug === slug);

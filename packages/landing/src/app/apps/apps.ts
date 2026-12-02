import type { FC } from 'react';
import InsightsApp from '@/components/apps/insights/InsightsApp';
import RivalriesApp from '@/components/apps/rivalries/RivalriesApp';
import StalkersApp from '@/components/apps/stalkers/StalkersApp';
import VersusMastersApp from '@/components/apps/versus-masters/VersusMastersApp';
import WrappedApp from '@/components/apps/wrapped/WrappedApp';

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
      'A Chess.com player’s Insights dashboard rebuilt from the public API — strengths, weaknesses, whimsical stats, accuracy, openings, time-of-day, style and country splits, rating history, form and streaks.',
    tags: ['chess', 'stats'],
    Component: InsightsApp,
  },
  {
    slug: 'stalkers',
    title: 'chess.com Stalkers',
    description:
      'An opponent scouting report for a Chess.com player — opening repertoire, nemesis detection, time trouble, psychological profile and a predictability score.',
    tags: ['chess', 'stats'],
    Component: StalkersApp,
  },
  {
    slug: 'wrapped',
    title: 'chess.com Wrapped',
    description:
      'A Spotify-Wrapped-style yearly recap of a Chess.com player — games, score, rating journey, streaks, nemesis/rival cards, favourite openings and monthly activity for every year on record.',
    tags: ['chess', 'stats'],
    Component: WrappedApp,
  },
];

export const getApp = (slug: string): App | undefined =>
  APPS.find((app) => app.slug === slug);

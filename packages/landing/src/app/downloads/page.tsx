import type { Metadata } from 'next';
import type { FC } from 'react';
import { PiBrowser, PiGithubLogo } from 'react-icons/pi';
import DownloadsTemplate from '@/components/templates/DownloadsTemplate';
import type { DownloadCell } from '@/components/templates/DownloadsTemplate';

export const metadata: Metadata = {
  title: 'Downloads',
  description:
    'Download Chess Unlocked — the browser extension that replaces Chess.com premium features with free Lichess.org alternatives — for Chromium and Firefox.',
  alternates: { canonical: '/downloads/' },
};

const REPO = 'https://github.com/hieudoanm/companion.chess.com';
const RELEASES = `${REPO}/releases/latest/download`;
const EXTENSION = `${REPO}/tree/master/packages/extensions/browsers`;

const CELLS: DownloadCell[] = [
  {
    name: 'Chromium',
    icon: PiBrowser,
    desc: 'Chrome, Edge, Brave, Arc — Manifest V3 build.',
    assets: [
      { label: '.crx', href: `${RELEASES}/chess-unlocked-v3.crx` },
      { label: '.zip', href: `${RELEASES}/chess-unlocked-v3.zip` },
    ],
  },
  {
    name: 'Firefox',
    icon: PiBrowser,
    desc: 'Firefox and other WebExtensions-compatible browsers — Manifest V2 build.',
    assets: [
      { label: '.xpi', href: `${RELEASES}/chess-unlocked-v2.xpi` },
      { label: '.zip', href: `${RELEASES}/chess-unlocked-v2.zip` },
    ],
  },
  {
    name: 'Source',
    icon: PiGithubLogo,
    desc: 'Build it yourself — make package produces the same artifacts.',
    assets: [
      { label: 'Repository', href: EXTENSION },
      { label: 'Latest release', href: `${REPO}/releases/latest` },
    ],
  },
];

const Downloads: FC = () => (
  <DownloadsTemplate
    title="Download Chess Unlocked"
    tagline="An open-source browser extension that replaces Chess.com premium features — game review, puzzles, opening explorer, insights — with free Lichess.org alternatives."
    sections={[{ cells: CELLS, cols: 'sm:grid-cols-3' }]}
  />
);

export default Downloads;

import type { Metadata } from 'next';
import type { FC } from 'react';
import type { IconType } from 'react-icons';
import { PiBrowser, PiDownloadSimple, PiGithubLogo } from 'react-icons/pi';

export const metadata: Metadata = {
  title: 'Downloads',
  description:
    'Download Chess Unlocked — the browser extension that replaces Chess.com premium features with free Lichess.org alternatives — for Chromium and Firefox.',
  alternates: { canonical: '/downloads/' },
};

const REPO = 'https://github.com/hieudoanm/chess.com';
const RELEASES = `${REPO}/releases/latest/download`;
const EXTENSION = `${REPO}/tree/master/packages/extensions/browsers`;

interface Asset {
  label: string;
  href: string;
}

interface Cell {
  name: string;
  icon: IconType;
  desc: string;
  assets: Asset[];
}

const CELLS: Cell[] = [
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
  <main>
    <section className="py-20">
      <div className="mx-auto w-full max-w-6xl px-5">
        <div className="mx-auto mb-12 max-w-2xl text-center">
          <h1 className="m-0 text-4xl leading-tight tracking-normal text-balance">
            Download Chess Unlocked
          </h1>
          <p className="text-base-content/60 mt-3 text-lg">
            An open-source browser extension that replaces Chess.com premium
            features — game review, puzzles, opening explorer, insights — with
            free Lichess.org alternatives.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
          {CELLS.map((c) => (
            <div
              key={c.name}
              className="card border-base-300 bg-base-100 border p-6">
              <div className="bg-primary/10 text-primary mb-3.5 flex h-11 w-11 items-center justify-center rounded-lg">
                <c.icon className="h-6 w-6" />
              </div>
              <h3 className="text-base-content m-0 text-lg leading-tight">
                {c.name}
              </h3>
              <p className="text-base-content/60 mt-1 text-sm">{c.desc}</p>
              <div className="mt-4 flex flex-col gap-2">
                {c.assets.map((a) => (
                  <a
                    key={a.href}
                    href={a.href}
                    className="btn btn-primary btn-sm gap-2">
                    <PiDownloadSimple className="h-3.5 w-3.5" />
                    {a.label}
                  </a>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  </main>
);

export default Downloads;

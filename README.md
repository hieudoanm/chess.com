# companion.chess.com

[![CI](https://github.com/hieudoanm/companion.chess.com/actions/workflows/ci.yaml/badge.svg?branch=master)](https://github.com/hieudoanm/companion.chess.com/actions/workflows/ci.yaml?branch=master) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Topics: `chess`, `browser-extension`, `lichess`, `webextension`, `typescript`, `vite`

**Chess Unlocked** — an open-source browser extension that replaces Chess.com
premium features with free [Lichess.org](https://lichess.org) alternatives,
injected directly into the Chess.com interface.

Use Chess.com for playing; use Lichess for analysis, training, statistics and
learning.

![companion.chess.com — Chess Unlocked](assets/branding/png/og.png)

**Live demo:** <https://hieudoanm.github.io/companion.chess.com/>

## Table of Contents

- [companion.chess.com](#companionchesscom)
  - [Table of Contents](#table-of-contents)
  - [Features](#features)
  - [Get Started](#get-started)
    - [Install the extension](#install-the-extension)
    - [Requirements](#requirements)
  - [Feature compatibility](#feature-compatibility)
  - [How it works](#how-it-works)
  - [Packages](#packages)
  - [Development](#development)
  - [Contributing](#contributing)
  - [License](#license)

## Features

- **Premium feature replacement** — detects Chess.com's paid entry points
  (Gold puzzles, Platinum game review, Diamond insights) and offers the free
  Lichess equivalent inline.
- **Context transfer** — extracts FEN/PGN from the current page so Lichess
  opens the exact position or game, not just the homepage.
- **SPA-aware** — watches Chess.com's client-side navigation with a
  `MutationObserver` and re-applies replacements on every route change.
- **Resilient selectors** — structural CSS paired with text-regex fallbacks;
  when selectors miss, the feature silently does not render and the host page
  is never broken.
- **Configurable** — per-feature toggles, button vs. navigation strategy,
  new-tab preference, and PGN/FEN transfer control via `chrome.storage.sync`.
- **Two builds** — Manifest V3 for Chrome/Edge and a Manifest V2 build for
  Firefox, from one TypeScript codebase.

## Get Started

### Install the extension

Prebuilt packages are attached to
[GitHub Releases](https://github.com/hieudoanm/companion.chess.com/releases):

```bash
curl -fsSL https://raw.githubusercontent.com/hieudoanm/companion.chess.com/master/scripts/install.sh | sh
```

Or build and load it unpacked:

```bash
cd packages/extensions/browsers
pnpm install
make build        # produces dist/v2 (Firefox/legacy) and dist/v3 (MV3)
make package      # zip + xpi + crx → download/
```

- **Chrome / Edge**: `chrome://extensions` → Developer mode → _Load unpacked_
  → select `dist/v3`.
- **Firefox**: `about:debugging#/runtime/this-firefox` → _Load Temporary
  Add-on_ → select `dist/v2/manifest.json`, or install the packaged `.xpi`.

### Requirements

- Node.js 26 + pnpm 12 (see `.nvmrc` / `packageManager`)
- No backend, no account, no API keys — the extension only links to Lichess

## Feature compatibility

| Chess.com feature                              | Lichess destination    | Context transferred                                             |
| ---------------------------------------------- | ---------------------- | --------------------------------------------------------------- |
| Unlimited Puzzles (Gold)                       | `lichess.org/training` | —                                                               |
| Puzzle Rush (Gold)                             | `lichess.org/storm`    | —                                                               |
| Puzzle Battle (Gold)                           | `lichess.org/racer`    | —                                                               |
| Opening Explorer (Gold)                        | `lichess.org/opening`  | FEN extracted (Lichess explorer has no documented position URL) |
| Endgame Practice (Gold)                        | `lichess.org/practice` | FEN extracted                                                   |
| Game Review / Unlimited Game Review (Platinum) | `lichess.org/analysis` | PGN → `/paste` + clipboard, or FEN → `/analysis/{fen}`          |
| Computer Analysis (Platinum)                   | `lichess.org/analysis` | PGN → `/paste` + clipboard, or FEN → `/analysis/{fen}`          |
| Insights / Advanced Statistics (Diamond)       | `lichess.org/insights` | —                                                               |

Lichess does not provide personalised coaching equivalent to Chess.com Coach;
engine analysis on `lichess.org/analysis` is the supported alternative.

## How it works

- **Detection** — a content script identifies Chess.com page types and premium
  feature entry points, including dynamically rendered SPA content.
- **Replacement** — each feature module declares an anchor spec (CSS + optional
  text regex), a strategy (`button` | `navigation` | `enhancement`), and an
  optional extractor (`fen` | `pgn` | `none`). Mappings live in
  `src/features/<name>/index.ts`.
- **Context transfer** — PGN extraction in
  `src/features/game-review/pgn-extractor.ts`, FEN extraction in
  `src/features/opening-explorer/fen-extractor.ts`; Lichess URLs are built only
  in `src/integrations/lichess/urls.ts` using verified formats (`/analysis/{fen}`,
  `/paste`).
- **Settings** — popup + options page talk to the background worker through
  `chess-unlocked:*` runtime messages; preferences persist in
  `chrome.storage.sync` under `chessUnlocked.settings`.

## Repository layout

```text
packages/
  landing/              # Next.js static site → GitHub Pages at /companion.chess.com
  extensions/browsers/   # Chess Unlocked (Vite + TypeScript, MV2 + MV3)
crates/                 # Rust workspace — chess.com Wrapped analysis
  chess-com-core/       # public-API game parsing + Wrapped report (wasm-portable)
  chess-com-cli/        # `chess-com` binary (analyze/json/report/export/doctor)
  chess-com-wasm/       # wasm-bindgen wrapper for in-browser analysis
```

- `packages/landing` — marketing page, downloads page, and Markdown articles
  (`md/posts/`) plus executable `.mars` notebooks (`mars/posts/`). Static
  export only; `basePath`/`assetPrefix` are `/companion.chess.com` in production.
- `packages/extensions/browsers` — the extension itself (see its
  [`README.md`](packages/extensions/browsers/README.md) and `AGENTS.md`).

## Development

Landing site (pnpm 12 + Turborepo from the repo root):

```bash
pnpm install
pnpm dev            # landing on :3000 with basePath /companion.chess.com
pnpm build          # → packages/landing/out/
pnpm typecheck && pnpm lint && pnpm test
```

Extension:

```bash
cd packages/extensions/browsers
pnpm install
pnpm run typecheck   # tsc --noEmit (strict, no any)
pnpm run test        # vitest, 80% coverage thresholds
pnpm run lint        # eslint --fix (lint:check in CI)
pnpm run format      # prettier
make build           # vite x3 + assemble dist/v2 + dist/v3
make package         # + chess-unlocked-v{2,3}.{zip,xpi,crx}
```

Shared landing molecules (`Navbar`, `Hero`, `Features`, `CTA`, `Footer`,
`SectionHead`, `Terminal`, `ThemeToggle`) are byte-identical across
`hieudoanm/*/packages/landing` repos — pass content via props, do not fork.

## Contributing

Bug reports and selector updates are the most valuable contributions —
Chess.com changes its markup often, and selectors live in
`src/content/dom/selectors.ts` (`FEATURE_ANCHORS`). Please read
[`AGENTS.md`](AGENTS.md) first.

## License

[MIT](LICENSE)

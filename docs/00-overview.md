# 00 — Overview

Product vision and scope for `companion.chess.com`.

- **What it is:** two products in one repo — (1) **Chess Unlocked**, a
  browser extension that swaps Chess.com premium entry points for free
  Lichess.org equivalents; (2) a static Next.js hub site with interactive
  stats mini-apps and Markdown articles.
- **Why it exists:** Chess.com gates analysis/training features behind
  paid tiers; Lichess offers them free — the extension bridges the two
  without modifying either service.
- **Surfaces:** `packages/extensions/browsers` (Vite + TypeScript →
  `dist/v2` MV2 + `dist/v3` MV3), `packages/landing` (Next.js static
  export → GitHub Pages at `/companion.chess.com`).
- **Scope boundary:** the extension enhances chess.com pages only; it does
  not bypass Chess.com auth, scrape private data, or modify Lichess.

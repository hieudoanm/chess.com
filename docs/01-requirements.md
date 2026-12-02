# 01 — Requirements

## Functional requirements

- **FR-1** Detect Chess.com premium entry points (Gold puzzles, Platinum
  game review, Diamond insights) and inject a Lichess-equivalent action.
- **FR-2** Transfer context: extract FEN/PGN from the page so Lichess opens
  the exact position/game.
- **FR-3** SPA-aware operation: re-apply replacements on client-side route
  changes via `MutationObserver`.
- **FR-4** Resilient selectors: structural CSS + text-regex fallbacks;
  silent no-op when selectors miss — never break the host page.
- **FR-5** User configuration via `chrome.storage.sync`: per-feature
  toggles, button-vs-navigation strategy, new-tab preference, PGN/FEN
  transfer control.
- **FR-6** Dual builds: MV3 (Chrome/Edge) and MV2 (Firefox) from one
  TypeScript source.
- **FR-7** Landing site: home, `/apps/[slug]` mini-apps, `/posts/[slug]`
  articles, `/downloads` with install instructions.

## Non-functional requirements

- **NFR-1** Extension content scripts scoped to chess.com domains only.
- **NFR-2** No tracking/analytics; host-page safety is paramount.
- **NFR-3** `pnpm typecheck`, `lint`, `test`, `build` green; extension
  `make build`/`package` produce both manifests.
- **NFR-4** Static export only — no server features in the landing site.

# Build & commands — Chess Unlocked

## Repository layout & commands

Built with Vite (not raw tsc like `vectors`): `ENTRY=content|background` produce
IIFE bundles, default entry builds the popup/options MPA into `.build/ui/`.
`make build` assembles both variants; `make package` adds zip/xpi/crx to
`download/` (same artifact convention as `omni`/`vectors`).

```bash
pnpm install
make build          # vite x3 + assemble dist/v2 + dist/v3
make package        # + chess-unlocked-v{2,3}.{zip,xpi,crx}
pnpm run typecheck  # tsc --noEmit (strict, no any)
pnpm run test       # vitest, 80% coverage thresholds
pnpm run lint       # eslint --fix (use lint:check in CI)
pnpm run format     # prettier
```

- Feature mappings live in `src/features/<name>/index.ts` and are aggregated in
  `src/features/index.ts`; each declares `pageTypes`, an `anchor` spec (CSS +
  optional text regex — see `src/content/dom/selectors.ts`), a `lichessPath`, a
  `strategy` (`button` | `navigation` | `enhancement`) and an optional `extract`
  mode (`fen` | `pgn` | `none`).
- PGN extraction lives in `src/features/game-review/pgn-extractor.ts`, FEN
  extraction in `src/features/opening-explorer/fen-extractor.ts`; other features
  import them for context transfer.
- Lichess URLs are built only in `src/integrations/lichess/urls.ts` — use the
  verified `/analysis/{fen}` format (spaces→`_`, `/` kept literal) and `/paste`
  for PGN import; do not invent URL params.
- Settings persist via `chrome.storage.sync` under `chessUnlocked.settings`; the
  options page and popup talk to the background worker through
  `chess-unlocked:*` runtime messages.
- `dist/v3` is the Chromium MV3 build; `dist/v2` is the Firefox/legacy MV2
  build. `web-ext lint` on v3 reports expected Firefox-incompat errors; v2
  should stay at 0 errors.

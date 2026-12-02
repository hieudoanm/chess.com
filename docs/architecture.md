# Architecture — chess.com

## Packages

| Package                        | Role                                                            |
| ------------------------------ | --------------------------------------------------------------- |
| `packages/extensions/browsers` | Chess Unlocked extension (Vite + TS → dist/v2 MV2, dist/v3 MV3) |
| `packages/landing`             | Next.js 16 static site (App Router, `output: export`)           |

## Extension pipeline

```
chess.com SPA navigation
   │ MutationObserver (route change)
   ▼
feature detectors ──► DOM entry points (premium buttons/menus)
   │                    │ structural CSS selectors
   │                    │ + text-regex fallbacks
   ▼                    ▼
context extraction (FEN/PGN from page state)
   │
   ▼
injected Lichess action (button | navigate; new-tab pref)
   │
   ▼
user settings ← chrome.storage.sync (per-feature toggles)
```

- **Silent degradation:** a missed selector means the feature doesn't
  render — the host page is never modified destructively.
- **SPA-aware:** the observer re-runs detection after client-side route
  changes; detectors are idempotent.

## Landing architecture

- Static export only (`output: "export"`, `basePath/assetPrefix:
/chess.com`).
- Content as data: Markdown → `lib/articles.ts`; mini-app payloads are
  committed JSON under `src/components/apps/`; `.mars` notebooks generate
  data consumed at build time.
- Atomic design: atoms/molecules (byte-identical shared set)/organisms/
  templates; `'use client'` only for interactive islands.

## Scripts

`scripts/install*.sh` resolve release artifacts
`download/chess-unlocked-v{2,3}.{zip,xpi,crx}` — names shared with the
extension Makefile and `packages/landing/src/lib/downloads.ts`.

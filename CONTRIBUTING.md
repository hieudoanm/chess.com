# Contributing

Thanks for helping improve companion.chess.com tools. The repo is a pnpm + Turborepo
monorepo: a browser extension (`packages/extensions/browsers`) and a
static-export landing page (`packages/landing`).

## Setup

```bash
pnpm install          # Node 26 + pnpm 12 (see package.json engines)
```

## Checks

Run these before opening a PR — CI runs the same commands:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build            # or scoped: pnpm --filter @companion.chess.com/browser build
```

Git hooks (installed by `pnpm install` via `prepare`): `.husky/pre-commit`
runs lint-staged (prettier) and `.husky/commit-msg` runs commitlint —
commits must follow Conventional Commits (`feat:`, `fix:`, `docs:`, …).

## Conventions

- Keep changes scoped to one package; per-package rules live in each
  package's `AGENTS.md`.
- The extension is Vite + TypeScript — no framework runtime in content
  scripts; feature logic lives in `src/features/<name>/` modules.
- Lichess URLs are built only in `src/integrations/lichess/urls.ts` — use
  verified URL formats, do not invent params.
- Release asset names are a contract: `chess-unlocked-v{2,3}.{zip,xpi,crx}`
  (see `packages/extensions/browsers/Makefile` and the landing downloads
  page) — keep CI, `scripts/install*.sh`, and the downloads page in sync.
- `packages/landing` is a static export (`output: "export"`); `basePath`
  is `/companion.chess.com` in production.
- Respect the scope restrictions in the extension spec: no account
  bypasses, no gameplay assistance, no backend.

## Releasing

Pushes to `master` run CI and force-update the rolling `latest` GitHub
release with the extension artifacts; `RELEASE.md` is the release body.

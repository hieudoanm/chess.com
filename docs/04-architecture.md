# 04 — Architecture

See [`architecture.md`](architecture.md) for detailed notes.

- **`packages/extensions/browsers`** — Vite + TypeScript extension. Feature
  modules detect premium DOM entry points, extract FEN/PGN, and inject
  Lichess actions; `MutationObserver` keeps it alive across SPA navigations.
  Builds emit `dist/v2` (MV2/Firefox) and `dist/v3` (MV3/Chromium).
- **`packages/landing`** — Next.js 16 App Router static export. Routes:
  `/`, `/apps/[slug]`, `/posts/[slug]`, `/downloads`. Content lives in
  `md/posts/` (Markdown + frontmatter) and `mars/posts/` (`.mars`
  notebooks); committed JSON payloads feed the mini-apps.
- **`scripts/`** — `install.sh`/`install-local.sh` fetch or build the
  `download/chess-unlocked-v{2,3}.{zip,xpi,crx}` artifacts.

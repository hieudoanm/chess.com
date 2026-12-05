# AGENTS.md — companion.chess.com

Personal chess hub: a static Next.js site with interactive chess.com stats
mini-apps and Markdown articles, plus **Chess Unlocked** — an open-source
browser extension that replaces Chess.com premium features with free
Lichess.org alternatives.

## Structure

```text
chess.com/
├── packages/
│   ├── landing/                  # Next.js 16 static-export site → GitHub Pages
│   │   ├── src/app/              # routes: /, /apps/[slug], /posts/[slug], /downloads
│   │   ├── src/components/
│   │   │   ├── apps/             # interactive mini-apps + committed JSON payloads
│   │   │   ├── molecules/        # shared Navbar/Hero/Features/CTA/Footer — byte-identical
│   │   │   └── posts/Markdown.tsx# react-markdown renderer for articles
│   │   ├── md/posts/             # Markdown articles (frontmatter → lib/articles.ts)
│   │   ├── mars/posts/           # executable .mars notebooks (Python, stdlib only)
│   │   └── public/               # favicon, logo, og.png, robots/humans/llms.txt
│   └── extensions/browsers/       # Chess Unlocked (Vite + TypeScript, MV2 + MV3)
├── crates/                        # Rust workspace — chess.com Wrapped analysis
│   ├── chess-com-core/            # I/O-free lib: archive JSON → WrappedReport
│   ├── chess-com-cli/             # `chess-com` binary (analyze/json/report/export/doctor)
│   └── chess-com-wasm/            # wasm-bindgen wrapper for in-browser analysis
└── scripts/                      # install.sh / install-local.sh for the extension
```

## Commands

Run from the repo root (pnpm 12 + Node 26, Turborepo):

```bash
pnpm install
pnpm dev            # turbo dev (landing on :3000 with basePath /companion.chess.com)
pnpm build          # turbo build → packages/landing/out/
pnpm typecheck      # tsc --noEmit per package
pnpm lint           # eslint per package
pnpm test           # vitest per package
pnpm format         # prettier --write
```

Extension specifics (`packages/extensions/browsers`):

```bash
make build          # vite builds + assembles dist/v2 (Firefox MV2) and dist/v3 (Chromium MV3)
make package        # + download/chess-unlocked-v{2,3}.{zip,xpi,crx}
pnpm run lint:check # eslint without --fix
```

Install the extension:

```bash
./scripts/install.sh [--chrome|--firefox] [DEST]        # prebuilt release artifacts
./scripts/install-local.sh [--chrome|--firefox] [DEST]  # builds from this checkout
```

Rust crates (from the repo root):

```bash
cargo build --workspace
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --all -- --check
cargo run -p chess-com-cli -- analyze USER --year 2025
make -C crates/chess-com-wasm build-wasm   # → crates/chess-com-wasm/pkg/
```

## Conventions

- **Static export only.** `output: "export"` stays in `next.config.ts`; no
  server features, API routes, or client data fetching. Everything prerenders
  into `out/`.
- **`basePath`/`assetPrefix` are `/companion.chess.com`** in production; `next/link` and
  metadata handle it, raw asset URLs must include it (see `LOGO` in
  `layout.tsx`).
- **Shared molecules are byte-identical** across `hieudoanm/*/packages/landing`
  repos — never fork `Navbar`, `Hero`, `Features`, `CTA`, `Footer`,
  `SectionHead`, `Terminal`, `ThemeToggle`; pass content via props.
- **Themes** are `chesscom` / `chesscom-dark` via DaisyUI; Inter via
  `next/font`.
- **Mini-apps** live in `src/components/apps/` with their committed JSON
  payloads (`*.json`) and are registered in `src/app/apps/apps.ts`.
- **Articles** are Markdown files in `md/posts/` with YAML frontmatter
  (`title`, `description`, `date`, `order`, `tags`), parsed by
  `src/lib/articles.ts` and rendered through `src/components/posts/Markdown.tsx`.
- **Mars notebooks** (`mars/posts/*.mars`) are executable Python documents —
  stdlib only (`urllib`, `concurrent.futures`), hitting the public chess.com
  API. Each writes full + slim JSON payloads to `data/`; the slim
  `*_summary.json` feeds the static mini-app. Keep notebooks runnable
  top-to-bottom.
- **Honesty in copy.** Do not claim Insights-style features the public API
  cannot provide (engine evals, blunder counts, puzzle ratings); the
  notebooks document their gaps explicitly.

## Git hooks

- Husky hooks: `pre-commit` runs lint-staged (Prettier on staged
  JS/TS/JSON/Markdown/CSS/YAML), `commit-msg` enforces Conventional Commits
  via commitlint — `type(scope): subject`, lower-case imperative.
- Do not commit `out/`, `.next/`, `node_modules/`, or `mars/posts/data/`
  (notebook output is regenerated, payloads are curated into
  `src/components/apps/`).

## Validation

- [ ] `pnpm typecheck`, `pnpm lint`, and relevant `pnpm test` pass
- [ ] `pnpm build` succeeds and new routes appear as static entries
- [ ] No changes to byte-identical shared molecules
- [ ] Minimal diffs — no unrelated formatting churn

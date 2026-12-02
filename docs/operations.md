# Operations — chess.com

## Build & test

```bash
pnpm install && pnpm typecheck && pnpm lint && pnpm test && pnpm build
cd packages/extensions/browsers && make build && make package
```

## Releases

- Extension artifacts attach to GitHub Releases; naming contract:
  `chess-unlocked-v{2,3}.{zip,xpi,crx}`.
- Landing deploys automatically from `master` via CI → GitHub Pages.

## Content workflow

- Articles: add Markdown under `packages/landing/md/posts/` with
  frontmatter; `lib/articles.ts` picks it up.
- Mini-apps: update the committed JSON payload + registry in
  `src/app/apps/apps.ts`.
- Mars notebooks: run `.mars` files to regenerate data payloads.

## Selector maintenance

Chess.com changes its DOM regularly. When a feature disappears:

1. Reproduce on chess.com, inspect the premium entry point.
2. Update the feature's selector/regex map.
3. Keep the fallback chain — never rely on a single selector.

## Security

- Host permissions scoped to chess.com only.
- No analytics, no credential handling; Lichess navigation carries only
  public FEN/PGN context.

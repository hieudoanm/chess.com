# packages/landing

Static landing page for companion.chess.com — Next.js 16 (App Router) static
export, Tailwind CSS v4 + DaisyUI 5.

## Commands

```bash
pnpm install
pnpm run dev       # http://localhost:3000
pnpm run build     # static export → out/
pnpm run lint
pnpm run typecheck
```

## Deployment

CI deploys `out/` to GitHub Pages on pushes to `master` — the site lives at
<https://hieudoanm.github.io/companion.chess.com/>
(`basePath: /companion.chess.com` in production builds).

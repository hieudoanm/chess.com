# packages/landing

Static landing page for chess.com — Next.js 16 (App Router) static export,
Tailwind CSS v4 + DaisyUI 5.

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
<https://hieudoanm.github.io/chess.com/> (`basePath: /chess.com` in production
builds).

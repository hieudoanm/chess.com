# 07 — UI/UX Design

- **Landing** — shared `hieudoanm/*` molecule set (Navbar, Hero, Features,
  CTA, Footer — byte-identical across repos); DaisyUI `chesscom`/
  `chesscom-dark` themes; Inter via `next/font`.
- **Mini-apps** — interactive stats widgets under `/apps/[slug]` backed by
  committed JSON payloads (no runtime fetching).
- **Articles** — `Markdown.tsx` react-markdown renderer with
  frontmatter-driven titles/dates/tags.
- **Extension** — injected buttons/menus styled to sit naturally inside
  chess.com's UI; user-facing strings configurable; dark/light aware.

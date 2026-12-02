# 05 — Data Model

- **Extension storage** — `chrome.storage.sync['settings']`: per-feature
  enable flags, `strategy` (button|navigate), `newTab`, `transferContext`.
- **Content model (landing)** — Markdown frontmatter (`title`,
  `description`, `date`, `order`, `tags`) parsed by `lib/articles.ts`;
  mini-app JSON payloads committed under `src/components/apps/`.
- **Mars notebooks** — `.mars` documents executed to produce data; slim
  JSON feeds static mini-apps.
- **Downloads** — `lib/downloads.ts` maps browser → release artifact names
  (`chess-unlocked-v2|v3.{zip,xpi,crx}`).

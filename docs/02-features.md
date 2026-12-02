# 02 — Features

## Extension (Chess Unlocked)

| Feature                  | Description                                       |
| ------------------------ | ------------------------------------------------- |
| Premium replacement      | Gold/Platinum/Diamond entry points → Lichess alt  |
| Context transfer         | FEN/PGN extracted from page → precise Lichess URL |
| SPA-aware injection      | MutationObserver re-applies on route changes      |
| Resilient selectors      | CSS + text-regex fallback; silent degradation     |
| Configurable             | storage.sync toggles for every behaviour          |
| MV2 + MV3 builds         | One codebase, two manifests                       |

## Landing site

| Feature        | Description                                  |
| -------------- | -------------------------------------------- |
| Home           | Hero + feature highlights + terminal demo    |
| `/apps/[slug]` | Interactive chess.com stats mini-apps        |
| `/posts/[slug]`| Markdown articles (react-markdown)           |
| `/downloads`   | Extension artifacts + install scripts        |
| Mars notebooks | Executable `.mars` content under `mars/posts`|

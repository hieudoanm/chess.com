# Architecture — Chess Unlocked

## 7. Architecture

Use a modular structure similar to:

src/ background/ index.ts content/ index.ts observer.ts navigation.ts dom/
selectors.ts replacements.ts features/ game-review/ index.ts pgn-extractor.ts
opening-explorer/ index.ts fen-extractor.ts puzzles/ index.ts puzzle-rush/
index.ts puzzle-battle/ index.ts endgame/ index.ts insights/ index.ts analysis/
index.ts integrations/ lichess/ urls.ts api.ts importer.ts settings/ defaults.ts
storage.ts shared/ types.ts constants.ts logger.ts popup/ options/

Keep feature-specific logic independent.

Avoid implementing all replacements in a single content script.

## 8. Reliability and testing

Implement tests for:

- Chess.com page detection.
- Feature mapping.
- PGN extraction.
- FEN extraction.
- Lichess URL construction.
- Settings persistence.
- Dynamic DOM replacement.
- SPA navigation.
- Duplicate button prevention.
- Fallback behaviour.

Test on:

- Chess.com game review pages.
- Chess.com live game pages.
- Chess.com game archive.
- Chess.com opening explorer.
- Chess.com puzzles.
- Chess.com puzzle rush.
- Chess.com puzzle battle.
- Chess.com statistics pages.

Do not assume selectors are stable. Isolate and document selectors.

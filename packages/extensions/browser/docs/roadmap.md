# Roadmap — Chess Unlocked

## 9. Development priorities

### Phase 1: Foundation

- Browser extension scaffolding.
- Chess.com page detection.
- Dynamic DOM observation.
- Feature mapping architecture.
- Settings and feature toggles.

### Phase 2: High-value replacements

1. Opening Explorer.
2. Game Review.
3. Puzzle navigation.
4. Puzzle Rush.
5. Puzzle Battle.
6. Insights.
7. Endgame Practice.

### Phase 3: Contextual integration

- PGN extraction.
- FEN extraction.
- Position-aware Lichess navigation.
- Game archive support.
- Improved import workflow.

### Phase 4: Polish

- Options page.
- Error handling.
- Cross-browser testing.
- Documentation.
- Release packaging.

## 10. Scope restrictions

Do not implement:

- Chess.com account bypasses.
- Subscription circumvention.
- Automated gameplay or move assistance during live games.
- Unrelated cosmetic modifications.
- Features without a meaningful Lichess equivalent.
- An alternative video course library.
- A new chess engine when Stockfish already meets the requirement.
- A backend service unless genuinely necessary.

Do not claim to replace a paid feature unless the alternative has been verified.

## 11. Deliverables

Produce:

1. Complete working browser extension.
2. Clean modular TypeScript source code.
3. Manifest files for supported browsers.
4. Automated tests.
5. README with installation and development instructions.
6. Feature compatibility matrix.
7. Documented Chess.com selectors and fallback strategies.
8. Build scripts and release instructions.

## Final objective

Create a reliable browser extension that makes Chess.com a better interface for
accessing the free Lichess ecosystem.

The extension should go beyond transferring games: it should identify
Chess.com's premium feature entry points and offer relevant, contextual Lichess
alternatives directly from the original interface.

Prioritise correctness, maintainability and strong feature equivalence over the
number of supported replacements.

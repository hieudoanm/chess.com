# Chess Unlocked — specification

## Overview

Build an open-source browser extension that replaces Chess.com's paid features
with equivalent free functionality provided by Lichess.org.

The extension should act as a compatibility layer between Chess.com and Lichess.
It should detect Chess.com pages, identify relevant features and UI elements,
and replace or enhance them with direct links to their Lichess equivalents.

**Core philosophy:**

- Use Chess.com for playing chess.
- Use Lichess for analysis, training, statistics and learning.
- Replace paid workflows with free alternatives wherever a strong functional
  match exists.
- Avoid building another simple PGN importer.
- Prioritise seamless integration into the existing Chess.com interface.

## 1. Technology stack

Use:

- TypeScript
- WebExtensions API
- Manifest V3 for Chromium browsers
- Firefox compatibility
- Vite for development and bundling
- pnpm for package management
- Vitest for unit testing

Requirements:

- Strict TypeScript.
- No `any`.
- Modular architecture.
- No unnecessary dependencies.
- No backend required for the initial release.
- Respect browser extension security restrictions.
- Follow Chrome and Firefox extension guidelines.

## 2. Core functionality

### A. Chess.com interface detection

Implement a content-script system that:

- Detects Chess.com pages and their current page types.
- Identifies relevant buttons, navigation items, menus and premium feature entry
  points.
- Detects dynamically rendered elements.
- Supports Chess.com's single-page navigation.
- Uses MutationObserver where appropriate.
- Avoids modifying unrelated Chess.com functionality.
- Handles DOM changes gracefully.

Use resilient selectors and isolate Chess.com-specific selectors in dedicated
modules.

### B. Feature replacement system

Create a configurable feature mapping system.

Each replacement should contain:

- Feature identifier.
- Chess.com source page or UI selector.
- Original feature name.
- Lichess destination.
- Replacement label.
- Optional game or position extraction function.
- Replacement strategy.
- Availability status.

Support three strategies:

1. Button replacement: replace the original Chess.com button with a Lichess
   alternative.
2. Navigation interception: intercept relevant navigation and redirect to
   Lichess.
3. UI enhancement: inject additional actions without removing existing
   functionality.

Preserve the original Chess.com interface wherever possible.

## 3. Feature mapping

Only implement features with strong functional equivalents.

### Gold replacements

| Chess.com feature | Lichess destination          |
| ----------------- | ---------------------------- |
| Unlimited Puzzles | https://lichess.org/training |
| Puzzle Rush       | https://lichess.org/storm    |
| Puzzle Battle     | https://lichess.org/racer    |
| Opening Explorer  | https://lichess.org/opening  |
| Endgame Practice  | https://lichess.org/practice |

Implementation requirements:

- Replace puzzle navigation actions with Lichess alternatives.
- Transfer FEN or puzzle position when supported.
- Preserve relevant opening positions when opening the Lichess Explorer.
- Provide appropriate contextual links rather than redirecting every Chess.com
  page indiscriminately.
- For endgame exercises, map only when a meaningful equivalent can be
  identified.

### Platinum replacements

| Chess.com feature     | Lichess destination          |
| --------------------- | ---------------------------- |
| Game Review           | https://lichess.org/analysis |
| Computer Analysis     | https://lichess.org/analysis |
| Unlimited Game Review | https://lichess.org/analysis |

Implementation requirements:

- Extract completed games in PGN format.
- Extract game metadata where available.
- Open the corresponding Lichess analysis page.
- Preserve the move sequence and result.
- Provide a fallback when PGN extraction fails.
- Support live game completion and archived games.
- Avoid duplicate imports where possible.

### Diamond replacements

| Chess.com feature   | Lichess destination          |
| ------------------- | ---------------------------- |
| Insights            | https://lichess.org/insights |
| Advanced Statistics | https://lichess.org/insights |
| Coach explanations  | https://lichess.org/analysis |

Important:

- Do not claim that Lichess provides identical personalised coaching.
- Use Lichess engine analysis as an alternative for move evaluation.
- Do not invent functionality that Lichess does not support.
- Preserve access to original Chess.com features where no meaningful alternative
  exists.

## 4. Context-aware Lichess integration

This is the most important differentiator.

Do not simply redirect users to the Lichess homepage.

Extract contextual information from Chess.com whenever possible:

- FEN.
- PGN.
- Current position.
- Move sequence.
- Opening position.
- Game result.
- Player names.
- Game identifier.

Use the information to construct the most appropriate Lichess destination.

Examples:

- Game Review → import PGN into Lichess analysis.
- Opening Explorer → open the current position in the Lichess Explorer.
- Puzzle → open the corresponding position in Lichess analysis or training when
  supported.
- Endgame Practice → open a matching Lichess practice resource.
- Insights → open the user's Lichess Insights page.

Use official Lichess APIs and documented URL formats where applicable.

Do not depend on undocumented private APIs.

## 5. Extension settings

Create an options page with:

- Enable/disable individual replacements.
- Enable/disable all replacements.
- Choose between button replacement and navigation interception.
- Configure whether external links open in the current tab or a new tab.
- Enable or disable contextual PGN/FEN transfer.
- Restore original Chess.com buttons.
- Reset settings to defaults.

Use browser storage for preferences.

## 6. User experience

Design a minimal, polished interface.

Requirements:

- Preserve Chess.com's existing visual hierarchy.
- Use native-looking replacement buttons.
- Clearly indicate when an action opens Lichess.
- Avoid excessive notifications.
- Provide useful fallback messages.
- Ensure keyboard accessibility.
- Support light and dark interfaces.
- Avoid obstructing Chess.com gameplay.

Add a small extension settings panel with:

- Extension status.
- Enabled replacements.
- Current Chess.com page type.
- Lichess connection status where applicable.

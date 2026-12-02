# 12 — Operations

See [`operations.md`](operations.md) for the runbook.

- **Chess.com DOM drift:** the primary operational risk — selectors are
  paired CSS + regex with silent fallback; when a feature stops appearing,
  update the selector map, never widen host permissions.
- **Releases:** extension artifacts are versioned `chess-unlocked-v{2,3}`;
  `lib/downloads.ts` and the landing downloads page must stay in sync with
  the Makefile artifact names.
- **Rollback:** Pages redeploys from `master`; extension users pin a
  release — publish a new patch rather than mutating old artifacts.
- **Security:** content scripts stay scoped to chess.com; no credentials,
  no analytics.

# 09 — Testing Strategy

- **Extension** — Vitest unit tests for selectors/context extraction;
  `pnpm run lint:check` + typecheck; `make build` verifies both manifests.
- **Landing** — Vitest for `lib/` (articles, downloads, site) and
  components; `pnpm build` must produce the static export.
- **Selectors** — regex/CSS fallback logic is unit-tested against fixture
  DOM snippets; silent-degradation path is the contract.
- **Acceptance:** `pnpm typecheck && pnpm lint && pnpm test && pnpm build`
  at root; `make build && make package` in the extension package.

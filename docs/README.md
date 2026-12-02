# chess.com — Product Specification

Product strategy · Functional requirements · Architecture · Data model ·
Delivery roadmap

> This document is the product-strategy source. The normative implementation set
> is [`00`–`12`](#normative-documents). Where this document and the numbered
> documents disagree on implementation detail, the numbered documents govern.

## Normative documents

| #   | Document                                                 | Governs                                                |
| --- | -------------------------------------------------------- | ------------------------------------------------------ |
| 00  | [`00-overview.md`](00-overview.md)                       | Product vision and scope                               |
| 01  | [`01-requirements.md`](01-requirements.md)               | Functional/non-functional requirements                 |
| 02  | [`02-features.md`](02-features.md)                       | User-visible behaviour                                 |
| 03  | [`03-user-stories.md`](03-user-stories.md)               | User goals and acceptance scenarios                    |
| 04  | [`04-architecture.md`](04-architecture.md)               | Package boundaries, extension pipeline, site structure |
| 05  | [`05-data-model.md`](05-data-model.md)                   | Content model: posts, apps, payloads, storage keys     |
| 06  | [`06-api-specification.md`](06-api-specification.md)     | Extension message surface, storage schema, site routes |
| 07  | [`07-ui-ux-design.md`](07-ui-ux-design.md)               | Landing site, mini-apps, extension UI                  |
| 08  | [`08-tech-stack.md`](08-tech-stack.md)                   | Allowed technologies and dependency policy             |
| 09  | [`09-testing-strategy.md`](09-testing-strategy.md)       | Test layers, fixtures, acceptance criteria             |
| 10  | [`10-implementation-plan.md`](10-implementation-plan.md) | Phased delivery plan                                   |
| 11  | [`11-deployment.md`](11-deployment.md)                   | CI, releases, GitHub Pages, extension packaging        |
| 12  | [`12-operations.md`](12-operations.md)                   | Operations: monitoring, security, rollback             |

---

## 1. Product vision

A personal chess hub: a static Next.js site with interactive chess.com
stats mini-apps and Markdown articles, plus **Chess Unlocked** — an
open-source browser extension that replaces Chess.com premium features
with free Lichess.org alternatives, injected into the Chess.com UI.

## 2. Target users

| Persona          | Primary need                    | Desired outcome                         |
| ---------------- | ------------------------------- | --------------------------------------- |
| Chess.com player | Premium features without paying | Lichess equivalents inline on chess.com |
| Reader           | Chess articles and stats        | `/posts`, `/apps` on the hub site       |
| Developer        | Reuse the extension/site        | MIT-licensed, documented source         |

## 3. Scope and priorities

- **P0** — Extension premium-feature replacement (puzzles, game review,
  insights) with Lichess alternatives; landing + downloads pages.
- **P1** — Stats mini-apps, Markdown articles, Mars notebooks.

## 4. Functional requirements

See [`01-requirements.md`](01-requirements.md).

## 5. User journeys

### Journey A — Unlock a premium feature

1. On chess.com, click a premium entry point (Gold puzzles, Platinum
   review, Diamond insights).
2. Chess Unlocked offers the free Lichess equivalent with FEN/PGN context.

### Journey B — Read/browse the hub

1. Visit `/` → pick an app under `/apps` or an article under `/posts`.

## 6. Application surface

| Surface                        | Purpose                                                                    |
| ------------------------------ | -------------------------------------------------------------------------- |
| `packages/landing`             | Next.js 16 static site: `/`, `/apps/[slug]`, `/posts/[slug]`, `/downloads` |
| `packages/extensions/browsers` | Chess Unlocked — Vite + TS, MV2 + MV3 builds                               |
| `scripts/`                     | install.sh / install-local.sh for the extension                            |

## 7. Technical architecture

See [`04-architecture.md`](04-architecture.md) and [`architecture.md`](architecture.md).

## 8. Current implementation status

Landing site live with apps/posts/downloads; extension ships MV2+MV3
builds with `make build`/`make package`; CI deploys Pages and release
artifacts.

## 9. Non-functional requirements

See [`01-requirements.md`](01-requirements.md).

## 10. Design and UX

See [`07-ui-ux-design.md`](07-ui-ux-design.md).

## 11. Testing strategy

See [`09-testing-strategy.md`](09-testing-strategy.md).

## 12. Deployment

See [`11-deployment.md`](11-deployment.md) and [`12-operations.md`](12-operations.md).

## 13. Contributing

See [`CONTRIBUTING.md`](../CONTRIBUTING.md) and [`AGENTS.md`](../AGENTS.md).

## 14. License

See [LICENSE](../LICENSE) (MIT).

# 11 — Deployment

- **Extension:** `make package` → `download/chess-unlocked-v{2,3}.{zip,
xpi,crx}` attached to GitHub Releases; `scripts/install.sh` fetches
  prebuilt artifacts, `install-local.sh` builds from source.
- **Landing:** `pnpm build` → `packages/landing/out` → GitHub Pages at
  `https://hieudoanm.github.io/companion.chess.com/` (`basePath: /companion.chess.com`).
- **CI:** `.github/workflows/ci.yaml` runs checks on push/PR and deploys
  Pages on `master`.

# Assets

Canonical asset sources, mirrored from the `chess` repo layout.

```text
assets/
  branding/
    svg/          # source SVGs (logo.svg, og.svg)
    png/          # rendered PNGs
  pieces/
    svg/          # chess piece SVGs
    png/          # chess piece PNGs
  demo/
    svg/  png/  gif/
```

## Scripts

- `svg-to-png.sh` — convert every `assets/**/svg/*.svg` to a sibling PNG
  (requires `rsvg-convert`; `brew install librsvg`)
- `sync-assets.sh` — sync branding SVGs into `packages/landing/public/`
  (logo.svg, og.png at 1200x630, favicon.ico via ImageMagick)

Add source SVGs under `*/svg/`, run `svg-to-png.sh` to generate PNGs, and let
`sync-assets.sh` publish branding to the landing package.

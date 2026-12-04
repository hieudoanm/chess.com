# AGENTS.md — assets

Rules for working in `assets/`.

## Structure

- `branding/svg/*.svg` — canonical logo/OG sources
- `branding/png/` — generated output (never edit PNGs directly)
- `pieces/svg/*.svg` — chess piece sources; `pieces/png/` generated
- `demo/svg/`, `demo/png/`, `demo/gif/` — demo media sources and output
- `svg-to-png.sh`, `sync-assets.sh` — regeneration scripts

## Commands

```bash
./assets/svg-to-png.sh            # regenerate PNGs (requires rsvg-convert)
./assets/sync-assets.sh           # copy branding into packages/landing/public/
```

## Conventions

- SVGs are the sources of truth; PNGs are generated — after editing an SVG,
  run `svg-to-png.sh`, and `sync-assets.sh` too if it feeds the landing page.
- `og.svg` is 1280x640; `logo.svg` is the site mark. Keep demo media text
  matching real repo behaviour.
- `packages/extensions/browsers/public/icons/` renders the same mark —
  regenerate its PNGs from `icon.svg` when the mark changes.

## Validation

Regenerated PNGs committed alongside the SVG change; landing page assets in
sync after `sync-assets.sh`.

## Brand mark

- The logo/favicon glyph must come from a **`react-icons/pi` (Phosphor) icon
  SVG** — the same icon set the landing page uses — not a hand-drawn path.
  Keep the existing background/stroke styling when swapping glyphs.

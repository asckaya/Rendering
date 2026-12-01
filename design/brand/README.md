# Rendering

The product serves UX design teams and speaks in a restrained, clear voice. The primary mark is a cut `R` with one solid silhouette that stays legible between 16 and 32px; the wireframe cube direction was dropped. The monochrome variant follows the client light/dark theme, and blue variants are brand alternates only.

There is exactly one mark: the `cut` silhouette. It ships as an icon, a horizontal lockup and a vertical lockup in ink, reversed white and blue — nine SVGs — plus `rendering-app.svg` for the application icon. The earlier `monogram` and `aperture` explorations, and the `preview.html` comparison page, were removed.

- Navigation uses the mark at 18px with at least 6px of clearance.
- Standalone icons are never smaller than 16px; lockups never narrower than 120px.
- Reversed on dark backgrounds, ink on light backgrounds.
- Keep the original proportions: no strokes, shadows or extra decoration.

The single source of truth for the vector outline is `apps/web/src/brand.ts`. Running `node apps/web/scripts/brand-assets.mjs` (or `pnpm --filter @rendering/web brand`) regenerates the SVGs, `apps/web/public/rendering.svg` and the favicon.

The mark is rendered by the browser at its CSS size; the favicon and the in-page SVG use the same geometry, so no raster representation is generated.

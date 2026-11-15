# Rendering

The product serves UX design teams and speaks in a restrained, clear voice. The primary mark is a cut `R` with one solid silhouette that stays legible between 16 and 32px; the wireframe cube direction was dropped. The monochrome variant follows the client light/dark theme, and blue variants are brand alternates only.

There is exactly one mark: the `cut` silhouette. It ships as an icon, a horizontal lockup and a vertical lockup in ink, reversed white and blue — nine SVGs — plus `rendering-app.svg` for the application icon. The earlier `monogram` and `aperture` explorations, and the `preview.html` comparison page, were removed.

- Navigation uses the mark at 18px with at least 6px of clearance.
- Standalone icons are never smaller than 16px; lockups never narrower than 120px.
- Reversed on dark backgrounds, ink on light backgrounds.
- Keep the original proportions: no strokes, shadows or extra decoration.

The single source of truth for the vector outline is `apps/desktop/src/brand.ts`. Running `node apps/desktop/scripts/brand-assets.mjs` regenerates the SVGs and the 256 / 512 / 1024px app icons; the desktop build runs it automatically.

The Dock icon uses the same SVG with a 108px plate inside a 128px canvas and transparent padding elsewhere. PNGs follow Electron's `@2x` / `@4x` naming so macOS picks the density; Dock size and hover magnification stay under system control and the visible ratio is never changed at runtime.

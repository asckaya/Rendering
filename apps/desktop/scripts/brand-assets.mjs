import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { renderingMark } from '../src/brand.ts';

/**
 * Generate brand assets from the single `renderingMark` silhouette: icon,
 * horizontal and vertical lockups in three colours, plus the app icon and the
 * Electron PNG representations.
 */
export async function buildBrand() {
  const root = resolve(import.meta.dirname, '../../..');
  const directory = resolve(root, 'design/brand');
  await mkdir(directory, { recursive: true });
  await mkdir(resolve(root, 'apps/desktop/assets'), { recursive: true });
  await mkdir(resolve(root, 'apps/desktop/public'), { recursive: true });
  const colors = { ink: '#242424', white: '#F4F4F4', blue: '#5668E8' };
  const icon = (color) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 34" role="img" aria-label="Rendering"><path d="${renderingMark}" fill="${color}" fill-rule="evenodd"/></svg>`;
  for (const [variant, color] of Object.entries(colors)) {
    await writeFile(resolve(directory, `rendering-${variant}-icon.svg`), icon(color));
    await writeFile(
      resolve(directory, `rendering-${variant}-horizontal.svg`),
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 44" role="img" aria-label="Rendering"><g transform="translate(3 5)"><path d="${renderingMark}" fill="${color}" fill-rule="evenodd"/></g><text x="47" y="31" font-family="Inter,-apple-system,Helvetica,Arial,sans-serif" font-size="27" font-weight="550" letter-spacing="-.7" fill="${color}">Rendering</text></svg>`,
    );
    await writeFile(
      resolve(directory, `rendering-${variant}-vertical.svg`),
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 110" role="img" aria-label="Rendering"><g transform="translate(70 9) scale(1.25)"><path d="${renderingMark}" fill="${color}" fill-rule="evenodd"/></g><text x="90" y="88" text-anchor="middle" font-family="Inter,-apple-system,Helvetica,Arial,sans-serif" font-size="25" font-weight="550" letter-spacing="-.6" fill="${color}">Rendering</text></svg>`,
    );
  }
  const appIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" role="img" aria-label="Rendering"><defs><linearGradient id="plate" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#303030"/><stop offset="1" stop-color="#202020"/></linearGradient></defs><rect x="10" y="10" width="108" height="108" rx="24.5" fill="url(#plate)" stroke="#fff" stroke-opacity=".07" stroke-width=".6"/><g transform="translate(26 22) scale(2.4)"><path d="${renderingMark}" fill="#F4F4F4" fill-rule="evenodd"/></g></svg>`;
  await writeFile(resolve(directory, 'rendering-app.svg'), appIcon);
  // Electron loads these representations together; macOS controls Dock scaling.
  for (const scale of [1, 2, 4]) {
    const suffix = scale === 1 ? '' : `@${scale}x`;
    const png = new Resvg(appIcon, { fitTo: { mode: 'width', value: 256 * scale } })
      .render()
      .asPng();
    await writeFile(resolve(root, `apps/desktop/assets/rendering-icon${suffix}.png`), png);
  }
  await writeFile(resolve(root, 'apps/desktop/public/rendering.svg'), icon(colors.ink));
}

if (process.argv[1] === import.meta.filename) await buildBrand();

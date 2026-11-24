/**
 * Where the renderer runs decides who owns the top-left and top-right corners.
 *
 * - macOS draws its traffic lights over the sidebar: the brand row reserves that corner.
 * - Every other desktop shell (Windows, Linux) draws caption buttons inside the header at the
 *   right, as a title-bar overlay, so the header reserves that end.
 * - The browser owns no chrome: nothing is reserved.
 *
 * The user agent is the only signal that survives context isolation, and Electron injects its
 * own token plus the platform, so it is enough to tell these apart.
 */
const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;

const isDesktopShell = agent.includes('Electron');
/** macOS shell: traffic lights at the top left, drawn by the system over our rows. */
export const isMacShell = isDesktopShell && agent.includes('Macintosh');
/** Desktop shell with caption buttons at the top right, drawn as a title-bar overlay. */
export const hasCaptionOverlay = isDesktopShell && !isMacShell;

/** Space the caption buttons need at the end of the header. */
export const windowControlInset = 148;

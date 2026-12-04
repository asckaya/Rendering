/**
 * Run-time companion to the build-time anchors.
 *
 * A component rendered several times shares one source `data-ui-id`. The delivered page must
 * still give each instance a unique id, so the build injects this script into the bundle
 * instead of trusting the implementer to keep a source runtime import.
 */
const RUNTIME = `(() => {
  const normalize = () => {
    const used = new Set();
    for (const element of document.querySelectorAll('[data-ui-id]')) {
      const base = element.getAttribute('data-ui-id');
      if (!base) continue;
      let id = base;
      let index = 1;
      while (used.has(id)) {
        index += 1;
        id = base + '-' + index;
      }
      used.add(id);
      if (element.getAttribute('data-ui-id') !== id) element.setAttribute('data-ui-id', id);
    }
  };
  const observer = new MutationObserver(() => queueMicrotask(normalize));
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-ui-id'],
  });
  normalize();
})();`;

/** Add the instance suffixing runtime to a built document exactly once. */
export function injectAnchorRuntime(html: string): string {
	if (html.includes("data-ui-anchor-runtime")) return html;
	const script = `<script data-ui-anchor-runtime>${RUNTIME}</script>`;
	return html.includes("</body>")
		? html.replace("</body>", `${script}</body>`)
		: `${html}${script}`;
}

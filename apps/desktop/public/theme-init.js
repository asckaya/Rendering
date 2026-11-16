// First paint applies the stored theme before React mounts, so the window never flashes the wrong palette.
// Resolution and later switches belong to the renderer; this only mirrors the stored preference.
(() => {
  try {
    const stored = JSON.parse(localStorage.getItem('rendering.v1.theme') ?? 'null');
    const scheme =
      stored === 'light' || stored === 'dark'
        ? stored
        : !matchMedia('(prefers-color-scheme: dark)').matches
          ? 'light'
          : 'dark';
    document.documentElement.dataset.theme = scheme;
    document.querySelector('meta[name="theme-color"]').content =
      scheme === 'dark' ? '#151518' : '#ffffff';
  } catch {
    // Without a readable preference the system scheme applies.
  }
})();

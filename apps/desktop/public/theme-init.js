// 首屏绘制前把主题偏好写到 <meta>，避免闪色。
// 这里只做这一件事，主题的解析与切换仍由渲染层负责。
(() => {
  try {
    const stored = JSON.parse(localStorage.getItem('rendering.v1.theme') ?? 'null');
    const scheme =
      stored === 'light' || stored === 'dark'
        ? stored
        : stored === 'system' && !matchMedia('(prefers-color-scheme: dark)').matches
          ? 'light'
          : 'dark';
    document.querySelector('meta[name="color-scheme"]').content = scheme;
    document.querySelector('meta[name="theme-color"]').content =
      scheme === 'dark' ? '#212121' : '#ffffff';
  } catch {
    // 读不到偏好时保留 meta 里的 "light dark"，交给系统偏好。
  }
})();

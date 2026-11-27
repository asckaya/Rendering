import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  protocol,
  screen,
} from 'electron';

app.setName('Rendering');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'rendering-preview',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

const root = resolve(import.meta.dirname, '../../..');
let backend;
let mainWindow;
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.focus();
});
const boundsFile = () => join(app.getPath('userData'), 'window.json');

/**
 * Window bounds are disposable UI state. An interrupted write can leave a truncated file, and that
 * must never stop the app from starting: fall back to the preferred size and overwrite it later.
 */
function readWindowBounds() {
  try {
    const saved = JSON.parse(readFileSync(boundsFile(), 'utf8'));
    if (!Number.isFinite(saved.width) || !Number.isFinite(saved.height)) return null;
    return { width: saved.width, height: saved.height };
  } catch (error) {
    if (error.code !== 'ENOENT')
      console.warn('[rendering] ignoring unreadable window state:', error.message);
    return null;
  }
}

/** Write through a temporary file so a crash mid-write cannot truncate the real record. */
function saveWindowBounds(bounds) {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    const file = boundsFile();
    writeFileSync(`${file}.tmp`, JSON.stringify({ width: bounds.width, height: bounds.height }));
    renameSync(`${file}.tmp`, file);
  } catch (error) {
    console.warn('[rendering] could not save window state:', error.message);
  }
}

async function ensureBackend() {
  const { startBackend } = await import('../dist-main/backend.mjs');
  backend = await startBackend(root);
}

/** The renderer draws a 48pt toolbar row; the Windows caption buttons sit inside it. */
function titleBarOverlay() {
  return {
    color: nativeTheme.shouldUseDarkColors ? '#151518' : '#ffffff',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#ececec' : '#101010',
    height: 48,
  };
}

async function createWindow() {
  const available = screen.getPrimaryDisplay().workAreaSize;
  const preferred = { width: 1440, height: 920 };
  const saved = readWindowBounds();
  const comfortable = saved && saved.width >= 1100 && saved.height >= 740 ? saved : preferred;
  const bounds = {
    width: Math.min(comfortable.width, available.width - 32),
    height: Math.min(comfortable.height, available.height - 32),
  };
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 640,
    minHeight: 520,
    title: 'Rendering',
    // Chromium draws the caption buttons itself on Windows and Linux; macOS keeps its own.
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    // Centre the window buttons on the 48pt toolbar row the renderer draws.
    trafficLightPosition: { x: 16, y: 18 },
    // Opaque window: no vibrancy or translucency, so the first paint matches the canvas instead of showing desktop content.
    ...(process.platform !== 'darwin' ? { titleBarOverlay: titleBarOverlay() } : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#151518' : '#ffffff',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Only the renderer's own address may navigate, because Vite hot reload calls location.reload();
  // blocking that outright would force an app restart for every component change. External addresses are still refused.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.RENDERING_RENDERER_URL;
    if (devUrl && new URL(url).origin === new URL(devUrl).origin) return;
    event.preventDefault();
  });
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  mainWindow.once('ready-to-show', () => mainWindow.show());
  // The caption buttons and the window edge follow the system theme while the window is open.
  const followTheme = () => {
    if (!mainWindow) return;
    mainWindow.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#151518' : '#ffffff');
    if (process.platform !== 'darwin') mainWindow.setTitleBarOverlay(titleBarOverlay());
  };
  nativeTheme.on('updated', followTheme);
  mainWindow.on('closed', () => nativeTheme.off('updated', followTheme));
  mainWindow.on('close', () => {
    saveWindowBounds(mainWindow.getNormalBounds());
  });
  mainWindow.on('closed', () => {
    // On macOS the app keeps running after the window closes; the service keeps owning active runs.
    mainWindow = undefined;
  });
  // Vite dev server when developing the renderer, otherwise the packaged server that hosts it.
  await mainWindow.loadURL(process.env.RENDERING_RENDERER_URL ?? backend.url);
}

app
  .whenReady()
  .then(async () => {
    await ensureBackend();
    // Preview hosts are served by the backend as <id>.localhost; the protocol is only a rewrite.
    protocol.handle('rendering-preview', async (request) => {
      const url = new URL(request.url);
      const target = new URL(`${url.pathname}${url.search}`, backend.url);
      return fetch(target, {
        headers: { host: `${url.hostname}.localhost:${new URL(backend.url).port}` },
      });
    });
    nativeTheme.themeSource = 'system';
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === 'darwin'
          ? [
              {
                label: 'Rendering',
                submenu: [
                  { role: 'about' },
                  { type: 'separator' },
                  { role: 'hide' },
                  { role: 'hideOthers' },
                  { role: 'unhide' },
                  { type: 'separator' },
                  { role: 'quit' },
                ],
              },
            ]
          : []),
        {
          label: '编辑',
          submenu: [
            { role: 'undo' },
            { role: 'redo' },
            { type: 'separator' },
            { role: 'cut' },
            { role: 'copy' },
            { role: 'paste' },
            { role: 'selectAll' },
          ],
        },
        {
          label: '显示',
          submenu: [
            { role: 'reload' },
            { role: 'toggleDevTools' },
            { type: 'separator' },
            { role: 'togglefullscreen' },
          ],
        },
        { label: '窗口', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }] },
      ]),
    );
    if (process.platform === 'darwin') {
      const icon = nativeImage.createFromPath(
        join(import.meta.dirname, '../assets/rendering-icon.png'),
      );
      if (icon.isEmpty()) throw new Error('Rendering 应用图标缺失或损坏，请重新构建。');
      app.dock.setIcon(icon);
    }
    await createWindow();
  })
  .catch((error) => {
    // A startup failure cannot be just a dialog: write the stack too, so it is clear whether the window, the load or backend init failed.
    console.error('[rendering] startup failed', error);
    dialog.showErrorBox('Rendering 无法启动', `${error.message}\n\n${error.stack ?? ''}`);
    app.exit(1);
  });
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) void createWindow();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
let shuttingDown = false;
app.on('before-quit', (event) => {
  if (shuttingDown) return;
  event.preventDefault();
  shuttingDown = true;
  void (async () => {
    await backend?.close();
    app.quit();
  })();
});

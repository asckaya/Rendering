import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  protocol,
  screen,
  shell,
} from 'electron';

app.setName('Rendering');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'rendering-preview',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

const root = resolve(import.meta.dirname, '../../..');
const streams = new Map();
const runningTasks = new Set();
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

function trusted(event) {
  if (
    !mainWindow ||
    event.sender !== mainWindow.webContents ||
    event.senderFrame !== event.sender.mainFrame
  )
    throw new Error('无效的窗口来源');
}

async function call(path, body, format) {
  if (format !== undefined && format !== 'text' && format !== 'bytes')
    throw new Error('不支持的内容格式');
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//'))
    throw new Error('不支持的服务路径');
  const url = new URL(path, 'http://rendering.internal');
  if (
    !/^\/(health|settings(?:\/credentials)?|library\/(?:installed|search|sources|install|remove)|runs(?:\/[\w-]+(?:\/(?:answers|cancel|artifacts(?:\/[^?]+)?))?)?|experts|skills|workflows|themes|capabilities|projects\/[^/?]+\/artifacts(?:\/[^?]+)?)$/.test(
      url.pathname,
    )
  )
    throw new Error('不支持的服务路径');
  if (
    [...url.searchParams.keys()].some(
      (key) => key !== (url.pathname === '/library/search' ? 'q' : 'limit'),
    ) ||
    (url.search && url.pathname !== '/runs' && url.pathname !== '/library/search')
  )
    throw new Error('不支持的查询参数');
  if (
    body !== undefined &&
    !/^\/settings(?:\/credentials)?$/.test(url.pathname) &&
    !/^\/library\/(sources|install|remove)$/.test(url.pathname) &&
    url.pathname !== '/runs' &&
    !/^\/runs\/[\w-]+\/(?:answers|cancel)$/.test(url.pathname)
  )
    throw new Error('不支持的写操作');
  return backend.request(path, body, format);
}

ipcMain.handle('rendering:request', async (event, path, body, format) => {
  trusted(event);
  try {
    return { ok: true, value: await call(path, body, format) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('rendering:select-path', async (event, kind) => {
  trusted(event);
  if (kind !== 'tokens-file' && kind !== 'skill-directory') throw new Error('不支持的文件选择类型');
  const result = await dialog.showOpenDialog(
    mainWindow,
    kind === 'tokens-file'
      ? {
          title: '导入设计规范',
          properties: ['openFile'],
          filters: [{ name: '设计 Token JSON', extensions: ['json'] }],
        }
      : { title: '选择技能目录', properties: ['openDirectory'] },
  );
  return result.canceled ? undefined : result.filePaths[0];
});
ipcMain.handle('rendering:open-external', async (event, value) => {
  trusted(event);
  if (typeof value !== 'string') throw new Error('链接无效');
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    !['github.com', 'skills.sh'].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw new Error('不支持的技能来源链接');
  await shell.openExternal(url.href);
});

ipcMain.handle('rendering:stream', async (event, id, input, project, options) => {
  trusted(event);
  if (
    typeof id !== 'string' ||
    typeof input !== 'string' ||
    typeof project !== 'string' ||
    streams.has(id)
  )
    throw new Error('运行参数无效');
  const controller = new AbortController();
  streams.set(id, controller);
  const emit = (value) => {
    if (!event.sender.isDestroyed()) event.sender.send('rendering:event', id, value);
  };
  const task = (async () => {
    try {
      const handle = backend.run(input, project, controller.signal, options);
      emit({ type: 'run:id', id: handle.id });
      const [outcome] = await Promise.all([
        handle.result,
        (async () => {
          for await (const event of handle.events) emit(event);
        })(),
      ]);
      emit({ type: 'result', id: outcome.id, files: outcome.files });
      emit({ type: 'transport:end' });
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error.code === 'CANCELLED') emit({ type: 'transport:end' });
        else emit({ type: 'transport:error', error: error.message });
      }
    } finally {
      streams.delete(id);
    }
  })();
  runningTasks.add(task);
  void task.finally(() => runningTasks.delete(task));
});
ipcMain.on('rendering:cancel', (event, id) => {
  trusted(event);
  streams.get(id)?.abort();
});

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
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 17 },
    // Opaque window: no vibrancy or translucency, so the first paint matches the canvas instead of showing desktop content.
    ...(process.platform !== 'darwin'
      ? { titleBarOverlay: { color: '#151518', symbolColor: '#ececec', height: 54 } }
      : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#151518' : '#ffffff',
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, 'preload.cjs'),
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
  mainWindow.on('close', () => {
    saveWindowBounds(mainWindow.getNormalBounds());
  });
  mainWindow.on('closed', () => {
    // On macOS the app keeps running after the window closes; the service keeps owning active runs.
    mainWindow = undefined;
  });
  if (process.env.RENDERING_RENDERER_URL)
    await mainWindow.loadURL(process.env.RENDERING_RENDERER_URL);
  else await mainWindow.loadFile(join(import.meta.dirname, '../dist/index.html'));
}

app
  .whenReady()
  .then(async () => {
    await ensureBackend();
    const { previewHeaders } = await import('../dist-main/backend.mjs');
    protocol.handle('rendering-preview', async (request) => {
      const url = new URL(request.url);
      try {
        const file = decodeURIComponent(url.pathname.replace(/^\//, '')) || 'page.html';
        const resource = await backend.preview(url.hostname, file);
        return new Response(resource.data, {
          headers: previewHeaders(
            resource.name,
            url.origin === 'null' ? `rendering-preview://${url.hostname}` : url.origin,
            resource.immutable,
          ),
        });
      } catch (error) {
        return new Response(error.message, {
          status: error.status ?? 500,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }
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
  for (const controller of streams.values()) controller.abort();
  shuttingDown = true;
  void (async () => {
    await backend?.close();
    await Promise.allSettled([...runningTasks]);
    app.quit();
  })();
});

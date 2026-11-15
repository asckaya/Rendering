const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rendering', {
  request: async (path, body, format) => {
    const result = await ipcRenderer.invoke('rendering:request', path, body, format);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  },
  stream: (id, input, project, options) =>
    ipcRenderer.invoke('rendering:stream', id, input, project, options),
  cancel: (id) => ipcRenderer.send('rendering:cancel', id),
  selectPath: (kind) => ipcRenderer.invoke('rendering:select-path', kind),
  openExternal: (url) => ipcRenderer.invoke('rendering:open-external', url),
  onEvent: (callback) => {
    const listener = (_event, id, value) => callback(id, value);
    ipcRenderer.on('rendering:event', listener);
    return () => ipcRenderer.removeListener('rendering:event', listener);
  },
});

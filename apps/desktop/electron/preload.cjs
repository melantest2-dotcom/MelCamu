const { contextBridge, ipcRenderer } = require('electron');

// Lo único que la interfaz puede pedirle al proceso principal.
contextBridge.exposeInMainWorld('melcamu', {
  agentInfo: () => ipcRenderer.invoke('agent:info'),
  saveFile: (defaultPath, content) => ipcRenderer.invoke('file:save', { defaultPath, content }),
  openFile: (filters) => ipcRenderer.invoke('file:open', { filters }),
  openBinaryFile: (filters) => ipcRenderer.invoke('file:openBinary', { filters }),
  savePath: (defaultPath, filters) => ipcRenderer.invoke('file:savePath', { defaultPath, filters }),
  openPath: (filters) => ipcRenderer.invoke('file:openPath', { filters }),
  onAgentExit: (cb) => ipcRenderer.on('agent:exit', (_e, code) => cb(code)),
});

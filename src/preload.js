// Bridge between the editor page and the desktop app. The page only gets these
// functions, not Node.js or Electron itself.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  startupFile: () => ipcRenderer.invoke('project:startup'),
  openProject: path => ipcRenderer.invoke('project:open', path || null),
  saveProject: opts => ipcRenderer.invoke('project:save', opts),
  writeExport: opts => ipcRenderer.invoke('export:write', opts),
  getExportDir: () => ipcRenderer.invoke('export:getDir'),
  chooseExportDir: () => ipcRenderer.invoke('export:chooseDir'),
  askSave: () => ipcRenderer.invoke('dialog:askSave'),
  pathForFile: file => { try { return webUtils.getPathForFile(file) || null; } catch (e) { return null; } },
  setDirty: dirty => ipcRenderer.send('state:dirty', !!dirty),
  closeNow: () => ipcRenderer.send('window:closeNow'),
  onOpenFile: cb => ipcRenderer.on('project:openFile', (e, r) => cb(r)),
  onMenu: cb => ipcRenderer.on('menu', (e, action) => cb(action)),
  onCloseRequest: cb => ipcRenderer.on('window:closeRequest', () => cb()),
});

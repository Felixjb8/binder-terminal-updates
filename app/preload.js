// Gives the page a few safe functions: download text from a short list of data sites,
// show prices in the Mac menu bar, open the Bloomberg TV mini player and save PDF reports.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('binder', {
  get: (url) => ipcRenderer.invoke('binder-get', url),
  tray: (text) => ipcRenderer.send('binder-tray', text == null ? '' : String(text)),
  onTrayOff: (fn) => { ipcRenderer.on('binder-tray-off', () => fn()); },
  tvPop: (ch) => ipcRenderer.send('binder-tv-pop', String(ch || '')),
  pdf: (name) => ipcRenderer.invoke('binder-pdf', String(name || '')),
  getBin: (url) => ipcRenderer.invoke('binder-getbin', url),
  grab: (name) => ipcRenderer.invoke('binder-grab', String(name || '')),
  excel: (rows) => ipcRenderer.send('binder-excel', rows),
  excelFile: () => ipcRenderer.invoke('binder-excel-file'),
  syncStatus: () => ipcRenderer.invoke('binder-sync-status'),
  syncPick: () => ipcRenderer.invoke('binder-sync-pick'),
  syncRead: (name) => ipcRenderer.invoke('binder-sync-read', String(name || '')),
  syncWrite: (text, name) => ipcRenderer.invoke('binder-sync-write', String(text || ''), String(name || '')),
  updateCheck: () => ipcRenderer.invoke('binder-update-check'),
  updateInstall: () => ipcRenderer.invoke('binder-update-install'),
  updateKey: (k) => ipcRenderer.invoke('binder-update-key', String(k || '')),
  onUpdate: (fn) => { ipcRenderer.on('binder-update', (_e, info) => fn(info)); },
  // 3.6: private research data (STOCKS, ANALYST); the key itself never reaches the page
  privateGet: (url) => ipcRenderer.invoke('binder-private-get', String(url || '')),
  dataKey: (k) => ipcRenderer.invoke('binder-data-key', String(k || '')),
  dataKeyStatus: () => ipcRenderer.invoke('binder-data-key-status'),
  webview: true,
  version: '3.8.1'
});

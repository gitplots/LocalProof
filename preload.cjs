const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  lint: text => ipcRenderer.invoke('lint', text),
  models: () => ipcRenderer.invoke('models'),
  rewrite: req => ipcRenderer.invoke('rewrite', req),
  deepCheck: req => ipcRenderer.invoke('deep-check', req),
  cancelRewrite: id => ipcRenderer.invoke('rewrite-cancel', id),
  getSettings: () => ipcRenderer.invoke('settings-get'),
  setSettings: patch => ipcRenderer.invoke('settings-set', patch),
  addWord: word => ipcRenderer.invoke('dictionary-add', word),
  removeWord: word => ipcRenderer.invoke('dictionary-remove', word),
  getDraft: () => ipcRenderer.invoke('draft-get'),
  setDraft: text => ipcRenderer.invoke('draft-set', text),
  pasteBack: text => ipcRenderer.invoke('paste-back', text),
  checkUpdate: () => ipcRenderer.invoke('update-check'),
  openUpdatePage: () => ipcRenderer.invoke('update-open'),
  version: () => ipcRenderer.invoke('app-version'),
  setStartAtLogin: on => ipcRenderer.invoke('login-set', on),
  openDataFolder: () => ipcRenderer.invoke('data-folder-open'),
  onRewriteChunk: fn => ipcRenderer.on('rewrite-chunk', (_e, d) => fn(d)),
  onExternalText: fn => ipcRenderer.on('external-text', (_e, d) => fn(d)),
});

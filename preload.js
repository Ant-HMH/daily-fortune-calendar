// 安全桥接：仅暴露必要的桌面能力给渲染进程
const { contextBridge, ipcRenderer } = require('electron');

const isElectron = process.versions && process.versions.electron;

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: Boolean(isElectron),
  setIgnoreMouseEvents: (ignore) => ipcRenderer.send('set-ignore-mouse', ignore),
  updateShortcut: (shortcut) => ipcRenderer.send('update-shortcut', shortcut),
  setOnTop: (on) => ipcRenderer.send('set-on-top', on),
  quit: () => ipcRenderer.send('quit-app'),
  onToggleCalendar: (callback) => ipcRenderer.on('toggle-calendar', callback),
  getScreenBounds: () => ipcRenderer.invoke('get-screen-bounds'),

  // ---- 开机自动启动 ----
  autostartGet: () => ipcRenderer.invoke('autostart:get'),
  autostartSet: (on) => ipcRenderer.send('autostart:set', on),

  // ---- 日程导出 / 导入 ----
  exportEvents: (payload) => ipcRenderer.invoke('events:export', payload),
  importEvents: () => ipcRenderer.invoke('events:import'),

  // ---- 共享状态（主窗口与桌面小窗同步）----
  storeGet: () => ipcRenderer.invoke('store:get'),
  storeSet: (patch) => ipcRenderer.send('store:set', patch),
  onStoreChanged: (callback) => ipcRenderer.on('store:changed', (_e, state) => callback(state)),

  // ---- 桌面日历窗口 ----
  widgetHide: () => ipcRenderer.send('widget:hide'),
  widgetGetBounds: () => ipcRenderer.invoke('widget:get-bounds'),
  widgetSetBounds: (bounds) => ipcRenderer.send('widget:set-bounds', bounds),
  openEditorAt: (date) => ipcRenderer.send('open-editor-at', date),
  onOpenEditorAt: (callback) => ipcRenderer.on('open-editor-at', (_e, date) => callback(date)),
});

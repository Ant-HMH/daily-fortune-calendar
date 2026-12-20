// 主进程：窗口管理、全局快捷键、系统托盘、鼠标穿透
// 共享数据源：单一 JSON 文件，主窗口与桌面小窗通过 IPC 同步
const { app, BrowserWindow, globalShortcut, ipcMain, screen, Tray, Menu, nativeImage, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

// 说明：桌面日历窗口本身透明，卡片背景为纯色半透明（透明度由设置面板调节），
// 后面的真实桌面直接透出来——不使用壁纸绘制/毛玻璃模糊，也不受系统 DWM 焦点状态影响。

let win = null;        // 主窗口（全屏透明层：灵动岛 + 展开面板）
let widget = null;     // 桌面日历窗口（与弹窗同一套界面，?mode=desktop）
let tray = null;
let currentShortcut = 'Ctrl+Alt+C';

// 固定用户数据目录：软件显示名改名（日富一日）后仍沿用旧的 %APPDATA%\liquid-calendar，
// 确保已有日程、设置、窗口位置等数据不丢失
app.setPath('userData', path.join(app.getPath('appData'), 'liquid-calendar'));

// ---------- 共享状态持久化 ----------
// 注意：app.getPath 在模块顶层（app 未 ready）可能不可用，改为惰性获取
let _storeFile = null;
function storeFile() {
  if (!_storeFile) _storeFile = path.join(app.getPath('userData'), 'liquid-calendar-state.json');
  return _storeFile;
}
const DEFAULT_SHARED = {
  events: {},
  settings: {
    popupTransparency: 70,
    desktopTransparency: 40,
    islandColor: '#161618',
    islandPos: null,
    islandScale: 1,
    islandRadius: 28,
    widgetOn: true,
    widgetOnTop: true,
    widgetX: null,
    widgetY: null,
    widgetW: 440,
    widgetH: 620,
    showHolidays: true,
    bigSmallWeek: false,
    weekRestType: 'double',
    bigSmallAnchor: null,
    autoLaunch: false,
  },
};

function loadShared() {
  try {
    if (!fs.existsSync(storeFile())) return JSON.parse(JSON.stringify(DEFAULT_SHARED));
    const raw = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    return {
      events: raw.events && typeof raw.events === 'object' ? raw.events : {},
      settings: Object.assign({}, DEFAULT_SHARED.settings, raw.settings || {}),
    };
  } catch (_) {
    return JSON.parse(JSON.stringify(DEFAULT_SHARED));
  }
}
let shared = null; // 在 app.whenReady 后初始化（app.getPath 需 app 就绪）

function persistShared() {
  try {
    fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
    fs.writeFileSync(storeFile(), JSON.stringify(shared), 'utf8');
  } catch (err) {
    console.warn('[LiquidCalendar] 共享状态保存失败', err);
  }
}

function broadcastState() {
  [win, widget].forEach((w) => {
    if (w && !w.isDestroyed() && w.webContents) {
      w.webContents.send('store:changed', JSON.parse(JSON.stringify(shared)));
    }
  });
}

// 将用户友好写法转换为 Electron 快捷键格式
function normalizeShortcut(shortcut) {
  return String(shortcut)
    .replace(/\bCtrl\b/gi, 'CommandOrControl')
    .replace(/\bCmd\b/gi, 'Command')
    .replace(/\bWin\b/gi, 'Super')
    .replace(/\bOption\b/gi, 'Alt')
    .trim();
}

function registerShortcut() {
  globalShortcut.unregisterAll();
  const accelerator = normalizeShortcut(currentShortcut);
  const ok = globalShortcut.register(accelerator, () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send('toggle-calendar');
    }
  });
  if (!ok) console.warn('[LiquidCalendar] 快捷键注册失败:', accelerator);
  else console.log('[LiquidCalendar] 全局快捷键:', accelerator);
}

function createWindow() {
  const display = screen.getPrimaryDisplay();
  const b = display.bounds;

  win = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // 初始状态鼠标完全穿透（forward 让渲染进程仍能收到 mousemove 以便恢复交互）
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setAlwaysOnTop(true, 'floating');

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // win.webContents.openDevTools({ mode: 'detach' });

  win.on('closed', () => { win = null; });
}

// ---------- 桌面日历（与弹窗完全同一套界面：index.html?mode=desktop） ----------
const WIDGET_MIN_W = 380;
const WIDGET_MIN_H = 340;
let boundsTimer = null;
function scheduleSaveBounds() {
  clearTimeout(boundsTimer);
  boundsTimer = setTimeout(() => {
    if (!widget || widget.isDestroyed() || !shared) return;
    const b = widget.getBounds();
    shared.settings.widgetX = b.x;
    shared.settings.widgetY = b.y;
    shared.settings.widgetW = b.width;
    shared.settings.widgetH = b.height;
    persistShared(); // 仅持久化，不广播（避免拖动/缩放时频繁触发渲染刷新）
  }, 250);
}

// 圆角由卡片自身的 CSS border-radius 平滑绘制；窗口本身是全透明矩形，无需 setShape 裁切
// （setShape 仅接受矩形条带，逼近圆角会产生可见锯齿，已弃用）。
function applyWidgetShape() {}

function createWidget(show = true) {
  if (widget && !widget.isDestroyed()) {
    if (show) widget.show();
    return widget;
  }
  const s = shared.settings;
  const work = screen.getPrimaryDisplay().workArea;
  const width = Math.max(WIDGET_MIN_W, Math.min(1400, Number(s.widgetW) || 440));
  const height = Math.max(WIDGET_MIN_H, Math.min(1800, Number(s.widgetH) || 620));
  let x = Number.isFinite(s.widgetX) ? s.widgetX : work.x + work.width - width - 28;
  let y = Number.isFinite(s.widgetY) ? s.widgetY : work.y + 40;  // 保证窗口落在某个显示器可视范围内
  const displays = screen.getAllDisplays();
  const inside = displays.some((d) => {
    const a = d.workArea;
    return x + width > a.x + 80 && x < a.x + a.width - 80 && y + height > a.y + 40 && y < a.y + a.height - 40;
  });
  if (!inside) { x = work.x + work.width - width - 28; y = work.y + 40; }

  const opts = {
    x, y, width, height,
    minWidth: WIDGET_MIN_W,
    minHeight: WIDGET_MIN_H,
    transparent: true,
    frame: false,
    backgroundColor: '#00000000',
    // 关闭系统缩放边框：Windows 会给 resizable 的无边框窗口画一圈直角边框
    // （就是卡片外那层“淡淡的直角边”），并接管缩放。改为由自定义手柄缩放。
    resizable: false,
    movable: true,
    maximizable: false,
    minimizable: false,
    alwaysOnTop: s.widgetOnTop !== false,
    skipTaskbar: true,
    hasShadow: false,
    fullscreenable: false,
    title: '日富一日 · 桌面日历',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };

  widget = new BrowserWindow(opts);
  widget.setAlwaysOnTop(s.widgetOnTop !== false, 'floating');
  // 与灵动岛弹窗共用同一份页面与逻辑，仅以 mode=desktop 区分窗口形态
  widget.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: { mode: 'desktop' } });
  widget.on('moved', scheduleSaveBounds);
  widget.on('resized', scheduleSaveBounds);
  widget.on('closed', () => { widget = null; });
  if (!show) widget.hide();
  return widget;
}

function setWidgetVisible(on) {
  shared.settings.widgetOn = !!on;
  persistShared();
  if (on) createWidget(true);
  else if (widget && !widget.isDestroyed()) widget.hide();
  broadcastState();
  rebuildTray();
}

function rebuildTray() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: '显示 / 隐藏日历', click: () => { if (win && !win.isDestroyed()) win.webContents.send('toggle-calendar'); } },
    { label: shared.settings.widgetOn ? '✓ 桌面日历小窗' : '桌面日历小窗', click: () => setWidgetVisible(!shared.settings.widgetOn) },
    { type: 'separator' },
    { label: '退出 日富一日', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  let icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png'));
  if (icon.isEmpty()) {
    icon = nativeImage.createFromDataURL(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    );
  }
  tray = new Tray(icon);
  tray.setToolTip('日富一日 — 桌面日历');
  tray.on('click', () => win && !win.isDestroyed() && win.webContents.send('toggle-calendar'));
  rebuildTray();
}

// ---------- 开机自动启动 ----------
// 打包后写入系统登录启动项（Windows 注册表 Run / macOS 登录项）；
// 开发模式（electron .）不注册，避免把 electron.exe 写进开机启动。
function applyAutoLaunch(on) {
  try {
    if (!app.isPackaged) return;
    app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args: [] });
  } catch (err) {
    console.warn('[LiquidCalendar] 设置开机启动失败', err);
  }
}
function isAutoLaunchOn() {
  try {
    if (!app.isPackaged) return false;
    return !!app.getLoginItemSettings().openAtLogin;
  } catch (_) { return false; }
}

// ---------- 日程导入/导出：清洗 + 校验 ----------
const pad = (n) => String(n).padStart(2, '0');
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
function sanitizeEvents(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};
  Object.keys(input).forEach((date) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const list = input[date];
    if (!Array.isArray(list)) return;
    const arr = [];
    list.forEach((ev) => {
      if (!ev || typeof ev !== 'object') return;
      const title = String(ev.title || '').trim();
      if (!title) return;
      arr.push({
        id: String(ev.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 7))),
        title: title.slice(0, 100),
        time: ev.time ? String(ev.time).slice(0, 5) : '',
        note: ev.note ? String(ev.note).slice(0, 2000) : '',
        color: HEX_RE.test(String(ev.color || '')) ? ev.color : '#0a84ff',
        remind: !!ev.remind,
      });
    });
    if (arr.length) out[date] = arr;
  });
  return out;
}
function countEvents(events) {
  return Object.keys(events || {}).reduce((sum, k) => sum + (events[k] || []).length, 0);
}

app.whenReady().then(() => {
  shared = loadShared();
  applyAutoLaunch(!!shared.settings.autoLaunch);
  createWindow();
  if (shared.settings.widgetOn !== false) createWidget(true);
  createTray();
  if (shared.settings.shortcut) currentShortcut = shared.settings.shortcut;
  registerShortcut();
  app.on('activate', () => {
    // 有窗口存在时不重复创建；widget 隐藏时保持隐藏
    if (!win || win.isDestroyed()) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => globalShortcut.unregisterAll());

// ---------- IPC ----------
ipcMain.on('set-ignore-mouse', (_event, ignore) => {
  if (win && !win.isDestroyed()) {
    win.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
  }
});

ipcMain.on('update-shortcut', (_event, shortcut) => {
  if (typeof shortcut === 'string' && shortcut.trim()) {
    currentShortcut = shortcut.trim();
    registerShortcut();
  }
});

ipcMain.on('set-on-top', (_event, on) => {
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(Boolean(on), 'floating');
});

ipcMain.on('quit-app', () => app.quit());

ipcMain.handle('get-screen-bounds', () => screen.getPrimaryDisplay().bounds);

// 读取共享状态
ipcMain.handle('store:get', () => JSON.parse(JSON.stringify(shared)));

// 提交更新：{ events?, settings? }，只更新提供的键
ipcMain.on('store:set', (_event, patch) => {
  if (!patch || typeof patch !== 'object') return;
  if (patch.events && typeof patch.events === 'object') shared.events = patch.events;
  if (patch.settings && typeof patch.settings === 'object') {
    Object.assign(shared.settings, patch.settings);
    if (patch.settings.shortcut) currentShortcut = patch.settings.shortcut;
    if (Object.prototype.hasOwnProperty.call(patch.settings, 'widgetOnTop')) {
      if (widget && !widget.isDestroyed()) widget.setAlwaysOnTop(patch.settings.widgetOnTop !== false, 'floating');
    }
    if (Object.prototype.hasOwnProperty.call(patch.settings, 'autoLaunch')) {
      applyAutoLaunch(patch.settings.autoLaunch);
    }
    if (Object.prototype.hasOwnProperty.call(patch.settings, 'widgetOn')) {
      if (widget && !widget.isDestroyed()) {
        if (patch.settings.widgetOn) widget.show(); else widget.hide();
      } else if (patch.settings.widgetOn) createWidget(true);
      rebuildTray();
    }
  }
  persistShared();
  broadcastState();
});

// 桌面日历窗口尺寸调节（渲染进程按拖动距离计算新 bounds）
ipcMain.handle('widget:get-bounds', () => {
  if (!widget || widget.isDestroyed()) return null;
  return widget.getBounds();
});

ipcMain.on('widget:set-bounds', (_event, b) => {
  if (!widget || widget.isDestroyed() || !b || typeof b !== 'object') return;
  const cur = widget.getBounds();
  const width = Math.max(WIDGET_MIN_W, Math.round(Number(b.width) || cur.width));
  const height = Math.max(WIDGET_MIN_H, Math.round(Number(b.height) || cur.height));
  const x = Math.round(Number.isFinite(b.x) ? b.x : cur.x);
  const y = Math.round(Number.isFinite(b.y) ? b.y : cur.y);
  widget.setBounds({ x, y, width, height });
});

// 隐藏桌面日历（桌面窗口右上角关闭按钮）
ipcMain.on('widget:hide', () => setWidgetVisible(false));

// 小窗请求打开某日编辑器 → 转发给主窗口并展开面板
ipcMain.on('open-editor-at', (_event, date) => {
  if (win && !win.isDestroyed()) {
    win.webContents.send('open-editor-at', date);
  }
});

// ---------- 开机启动 IPC ----------
ipcMain.handle('autostart:get', () => (app.isPackaged ? isAutoLaunchOn() : null));
ipcMain.on('autostart:set', (_event, on) => applyAutoLaunch(on));

// ---------- 日程导出 / 导入 IPC ----------
function dialogParent() {
  return win && !win.isDestroyed() ? win : undefined;
}

ipcMain.handle('events:export', async (_event, payload) => {
  try {
    const events = sanitizeEvents(payload && payload.events) || {};
    const count = countEvents(events);
    if (!count) return { ok: false, error: '当前没有任何日程可以导出' };
    const d = new Date();
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    let defaultDir = app.getPath('documents');
    try { if (!fs.existsSync(defaultDir)) defaultDir = app.getPath('home'); } catch (_) {}
    const res = await dialog.showSaveDialog(dialogParent(), {
      title: '导出全部日程',
      defaultPath: path.join(defaultDir, `日富一日-日程-${stamp}.json`),
      filters: [{ name: 'JSON 文件', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    const data = {
      app: '日富一日',
      type: 'liquid-calendar-events',
      version: 1,
      exportedAt: new Date().toISOString(),
      count,
      events,
    };
    fs.writeFileSync(res.filePath, JSON.stringify(data, null, 2), 'utf8');
    return { ok: true, path: res.filePath, count };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('events:import', async () => {
  try {
    const res = await dialog.showOpenDialog(dialogParent(), {
      title: '导入日程文件',
      properties: ['openFile'],
      filters: [{ name: '日程文件 (JSON)', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) return { canceled: true };
    const file = res.filePaths[0];
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (_) {
      return { ok: false, error: '文件不是有效的 JSON 格式' };
    }
    // 兼容：本程序导出的 { events: {...} } 结构，或直接的 { "YYYY-MM-DD": [...] } 映射
    const src = raw && typeof raw === 'object' && raw.events && typeof raw.events === 'object' ? raw.events : raw;
    const events = sanitizeEvents(src);
    const count = countEvents(events);
    if (!events || !count) return { ok: false, error: '文件里没有识别到有效的日程数据' };
    const ask = await dialog.showMessageBox(dialogParent(), {
      type: 'question',
      title: '导入日程',
      buttons: ['合并导入（保留现有日程）', '覆盖导入（替换现有日程）', '取消'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      message: `发现 ${count} 条日程，共 ${Object.keys(events).length} 天`,
      detail: `文件：${path.basename(file)}\n\n合并：保留当前日程，只追加不重复的日程。\n覆盖：清空当前全部日程，只保留文件里的日程。`,
    });
    if (ask.response === 2) return { canceled: true };
    return {
      ok: true,
      mode: ask.response === 0 ? 'merge' : 'replace',
      events,
      count,
      file: path.basename(file),
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

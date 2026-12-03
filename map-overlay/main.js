// TOTKmap 游戏内叠层地图 · Electron 壳
//
// 最短路径：无边框窗口直接加载地图页，无中间层、无 iframe。
//   - frame: false        → 系统标题栏彻底没有（Electron 自己裁窗口，不像 Edge 被内核重置）
//   - transparent: true   → 窗口背景透明，只显示地图内容
//   - alwaysOnTop: true   → 浮在游戏上
//   - 右上角自绘 4 个按钮：关闭 / 置顶切换 / 刷新 / 回到主页
//   - 拖动：CSS -webkit-app-region: drag（顶部 24px 拖拽条）
//
// 用法：npm start（开发） / 打包后双击 exe
'use strict';

const { app, BrowserWindow, globalShortcut, ipcMain, screen } = require('electron');
const path = require('path');

// 地图地址：核心 8766 托管，带 hud=1 精简布局 + follow=1 跟随
const MAP_URL = process.env.MAP_URL ||
  'http://127.0.0.1:8766/botw/?hud=1&follow=1&game=totk';

let win = null;
let clickThrough = false;

function createWindow() {
  // 默认落在主屏右下角（离边 16px），跟游戏小地图位置一致
  const wa = screen.getPrimaryDisplay().workAreaSize;
  const W = 460, H = 460;
  win = new BrowserWindow({
    width: W,
    height: H,
    x: wa.width - W - 16,
    y: wa.height - H - 16,
    minWidth: 240,
    minHeight: 200,
    frame: false,          // 无系统标题栏
    transparent: true,     // 背景透明
    resizable: true,
    alwaysOnTop: true,     // 置顶
    skipTaskbar: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // 置顶层级：浮在普通窗口之上（不抢游戏全屏独占）
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadURL(MAP_URL);

  // 防白屏：等页面加载完再显示
  win.once('ready-to-show', () => { win.show(); });

  win.on('closed', () => { win = null; });
}

// ---- 热键：Ctrl+Alt+H 切换点击穿透 ----
function toggleClickThrough() {
  if (!win) return;
  clickThrough = !clickThrough;
  win.setIgnoreMouseEvents(clickThrough, { forward: true });
  // 通知页面更新提示
  win.webContents.send('click-through-changed', clickThrough);
  return clickThrough;
}

app.whenReady().then(() => {
  createWindow();

  globalShortcut.register('Control+Alt+H', () => {
    toggleClickThrough();
  });

  // 关闭窗口（无按钮，用热键）
  globalShortcut.register('Control+Alt+Q', () => {
    if (win) win.close();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

// ---- IPC：自绘标题栏按钮 ----
ipcMain.handle('overlay:close', () => { if (win) win.close(); });

ipcMain.handle('overlay:toggle-top', () => {
  if (!win) return false;
  const onTop = !win.isAlwaysOnTop();
  win.setAlwaysOnTop(onTop, 'screen-saver');
  return onTop;
});

ipcMain.handle('overlay:reload', () => { if (win) win.reload(); });

ipcMain.handle('overlay:home', () => {
  if (win) win.loadURL('http://127.0.0.1:8766/botw/?hud=1&follow=1&game=totk');
});

ipcMain.handle('overlay:get-state', () => {
  return { onTop: win ? win.isAlwaysOnTop() : false, clickThrough };
});

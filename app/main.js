'use strict';
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { runStress, parseLiveCurl, parseCurl } = require('./engine');

const HISTORY_LIMIT = 100;
let win = null;
let currentAbort = null; // AbortController for the active run

function historyFile() {
  return path.join(app.getPath('userData'), 'history.json');
}

function loadHistory() {
  try {
    const raw = fs.readFileSync(historyFile(), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory(list) {
  try {
    fs.mkdirSync(path.dirname(historyFile()), { recursive: true });
    fs.writeFileSync(historyFile(), JSON.stringify(list.slice(0, HISTORY_LIMIT), null, 2));
  } catch (e) {
    // non-fatal
  }
}

function createWindow() {
  const isMac = process.platform === 'darwin';
  win = new BrowserWindow({
    width: 1240,
    height: 830,
    minWidth: 920,
    minHeight: 620,
    title: 'Electron Stress Lab',
    backgroundColor: isMac ? '#00000000' : '#12151e',
    show: false,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 18, y: 17 } : undefined,
    vibrancy: isMac ? 'under-window' : undefined,
    visualEffectState: isMac ? 'active' : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => win.show());

  // Native right-click context menu (Cut / Copy / Paste / Select All)
  win.webContents.on('context-menu', (_event, params) => {
    const items = [];
    if (params.isEditable) {
      items.push(
        { role: 'undo', enabled: params.editFlags.canUndo },
        { role: 'redo', enabled: params.editFlags.canRedo },
        { type: 'separator' },
        { role: 'cut', enabled: params.editFlags.canCut },
        { role: 'copy', enabled: params.editFlags.canCopy },
        { role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText && params.selectionText.trim()) {
      items.push({ role: 'copy' });
    }
    if (items.length) {
      Menu.buildFromTemplate(items).popup({ window: win });
    }
  });
}

function sendMenuAction(action) {
  if (win && !win.isDestroyed()) win.webContents.send('menu:action', action);
}

function buildApplicationMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { label: 'About Electron Stress Lab', click: () => dialog.showMessageBox(win, { type: 'info', title: 'Electron Stress Lab', message: 'Electron Stress Lab', detail: `Local HTTP load testing for APIs\nVersion ${app.getVersion()}` }) },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Test', accelerator: 'CmdOrCtrl+1', click: () => sendMenuAction('setup') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac ? [
          { role: 'pasteAndMatchStyle' },
          { role: 'delete' },
          { role: 'selectAll' },
        ] : [
          { role: 'delete' },
          { type: 'separator' },
          { role: 'selectAll' },
        ]),
      ],
    },
    {
      label: 'Run',
      submenu: [
        { label: 'Run Load Test', accelerator: 'CmdOrCtrl+R', click: () => sendMenuAction('run') },
        { label: 'Stop Current Run', accelerator: 'CmdOrCtrl+.', click: () => sendMenuAction('stop') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Sidebar', accelerator: 'CmdOrCtrl+\\', click: () => sendMenuAction('toggleSidebar') },
        { type: 'separator' },
        { label: 'Focus Composer', accelerator: 'CmdOrCtrl+1', click: () => sendMenuAction('setup') },
        { label: 'Focus History', accelerator: 'CmdOrCtrl+2', click: () => sendMenuAction('history') },
        { label: 'Focus Results', accelerator: 'CmdOrCtrl+3', click: () => sendMenuAction('details') },
        { type: 'separator' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [
          { type: 'separator' },
          { role: 'front' },
        ] : [
          { role: 'close' },
        ]),
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'About Electron Stress Lab', click: () => dialog.showMessageBox(win, { type: 'info', title: 'Electron Stress Lab', message: 'Electron Stress Lab', detail: `Local HTTP load testing for APIs\nVersion ${app.getVersion()}` }) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  buildApplicationMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// --- IPC ---------------------------------------------------------------

ipcMain.handle('history:list', () => loadHistory());

ipcMain.handle('history:clear', () => {
  saveHistory([]);
  return [];
});

ipcMain.handle('history:delete', (_e, id) => {
  const list = loadHistory().filter((r) => String(r?.id) !== String(id));
  saveHistory(list);
  return list;
});

ipcMain.handle('curl:inspect', (_e, curl) => {
  try {
    const d = parseCurl(curl);
    if (!d.url) return { ok: false, error: 'No URL found' };
    return {
      ok: true,
      method: d.method,
      url: d.url,
      hasBody: d.body != null && d.body !== '',
      bodyBytes: d.body ? Buffer.byteLength(String(d.body)) : 0,
      contentType: d.headers?.['content-type'] || '',
      headerCount: Object.keys(d.headers || {}).length,
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});

ipcMain.handle('stress:stop', () => {
  if (currentAbort) {
    currentAbort.abort();
    return { stopped: true };
  }
  return { stopped: false };
});

ipcMain.handle('stress:run', async (_e, opts) => {
  if (currentAbort) throw new Error('A run is already in progress');
  currentAbort = new AbortController();
  try {
    if (opts.mode === 'live') {
      const request = parseLiveCurl(opts.curl);
      opts.confirmedWrite = false;
      if (!['GET', 'HEAD'].includes(request.method)) {
        const target = new URL(request.url);
        const choice = await dialog.showMessageBox(win, {
          type: 'question', message: 'Send one live ' + request.method + ' request?',
          detail: target.origin + target.pathname + '\nThis request can change server data.',
          buttons: ['Cancel', 'Send once'], defaultId: 0, cancelId: 0,
        });
        if (choice.response !== 1) return null;
        opts.confirmedWrite = true;
      }
    }
    const run = await runStress(opts, {
      signal: currentAbort.signal,
      onProgress: (p) => {
        if (win && !win.isDestroyed()) win.webContents.send('stress:progress', p);
      },
    });
    const list = loadHistory();
    list.unshift(run);
    saveHistory(list);
    return run;
  } finally {
    currentAbort = null;
  }
});

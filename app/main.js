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
  win = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 900,
    minHeight: 640,
    title: 'Electron Stress Lab',
    backgroundColor: '#0a0d14',
    show: false,
    // Keep the native macOS title bar separate from the app header. This
    // prevents the traffic lights from overlapping the brand artwork.
    titleBarStyle: undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => win.show());
}

function sendMenuAction(action) {
  if (win && !win.isDestroyed()) win.webContents.send('menu:action', action);
}

function buildApplicationMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'New test', accelerator: 'CmdOrCtrl+1', click: () => sendMenuAction('setup') },
        { type: 'separator' },
        { role: 'close' },
        ...(process.platform === 'darwin' ? [{ role: 'quit' }] : []),
      ],
    },
    {
      label: 'Run',
      submenu: [
        { label: 'Run load test', accelerator: 'CmdOrCtrl+R', click: () => sendMenuAction('run') },
        { label: 'Stop current run', accelerator: 'Escape', click: () => sendMenuAction('stop') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Run history', accelerator: 'CmdOrCtrl+2', click: () => sendMenuAction('history') },
        { label: 'Run details', accelerator: 'CmdOrCtrl+3', click: () => sendMenuAction('details') },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'About Electron Stress Lab', click: () => dialog.showMessageBox(win, { type: 'info', title: 'Electron Stress Lab', message: 'Electron Stress Lab', detail: 'Local HTTP load testing for APIs\nVersion 1.0.0' }) },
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

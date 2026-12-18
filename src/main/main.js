// main.js — Electron start, window, messages to and from the window.
//
// It opens the controller, creates the window and connects the two: every
// action the window sends comes through one channel, checked for the app's own
// page and for argument types, and every event the controller emits is sent to
// the window. The controller itself never imports Electron.

import { app, BrowserWindow, dialog, nativeImage } from 'electron';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createController } from './controller.js';
import { createFolderLock } from './folder-lock.js';
import { createFlashSync } from './flash.js';
import { createMachineInfo } from './machine.js';
import { createPictureExtension } from './picture-tool.js';
import { createRealKiller } from './kill.js';
import { appPageUrl } from './page.js';
import { registerIpc } from './ipc.js';
import { nodeRuntimeDir, protectedPaths } from './protected.js';
import { createReadGuard } from '../core/blocked.js';
import { createOwnBrowser } from './web/own-browser.js';
import { createWebExtension } from './web/web-tools.js';
import { createBrowserBridge } from './web/browser-bridge.js';
import { createBrowserName } from './web/browser-name.js';
import { createComputer } from './computer/computer-setup.js';
import { createRemote } from './remote/remote-setup.js';
import { createTrayWithNotes } from './tray.js';
import { createNightMode } from './night-setup.js';
import { createUpdates } from './update/update-setup.js';
import { startSetup } from './setup/setup-start.js';
import { background, frameOptions, setUpFrame } from './frame.js';
import { createSafety } from './safety.js';
import { readChosen } from './setup/chosen.js';

// Windows tells Chromium when a window is covered by others, and a covered page
// takes no clicks, no keys and no screenshots. Qwen's browser is nearly always
// covered: by the person's windows, or by the black screen at night.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const win = path.win32;
const here = path.dirname(fileURLToPath(import.meta.url));
// This version's own files. An update lies in the app's data; the settings, Node and
// the other installed parts stay in the app's folder (app.getAppPath()).
const codeDir = path.resolve(here, '..', '..');

let mainWindow = null;
let appUrl = null;
let controller = null;
let closing = false;
let ownBrowser = null;
let bridge = null;
let computer = null;
let remote = null;
let tray = null;
let nightMode = null;
let updates = null;
const safety = createSafety({ dataDir: app.getPath('userData') });
safety.watchProcess(process);

// ---------------------------------------------------------------- processes

// Ending a command's process tree, including orphans whose parent cmd.exe has
// already exited (see kill.js).
const killer = createRealKiller({
  spawn: (file, args, options) => childProcess.spawn(file, args, options),
  execFile: (file, args, options, cb) => childProcess.execFile(file, args, options, cb),
});

async function makeTempDir() {
  return fs.mkdtemp(win.join(os.tmpdir(), 'local-agent-'));
}

async function removeTempDir(dir) {
  await fs.rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- window

function createWindow() {
  const window = new BrowserWindow({
    width: 1100,
    height: 750,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: background(),
    title: 'Nekuro',
    icon: path.join(here, '..', 'ui', 'assets', 'app.ico'),
    ...frameOptions(),
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  setUpFrame(window);
  safety.watchWindow(window, { isClosing: () => closing });
  // No new windows and no navigation away from the app's own page.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });

  window.webContents.on('did-finish-load', () => {
    appUrl = window.webContents.getURL();
  });

  window.on('close', (event) => {
    // Remote control and night mode keep Nekuro running in the tray.
    if (!closing && remote && (remote.keepsRunning() || nightMode.isOn())) {
      event.preventDefault();
      window.hide();
      return;
    }
    if (closing || !controller) return;
    const runningIds = controller.runningTaskIds();
    if (runningIds.length === 0) return;
    event.preventDefault();
    askBeforeClosing(window, runningIds).then(async (stopIt) => {
      if (!stopIt) return;
      for (const id of runningIds) await controller.stop(id);
      closing = true;
      window.close();
    });
  });

  window.once('ready-to-show', () => window.show());
  // The taskbar flash stops the moment the window comes to the front.
  window.on('focus', () => window.flashFrame(false));
  const uiFile = path.join(here, '..', 'ui', 'index.html');
  // The app's own page is known before the load finishes: the page's script
  // calls getState as soon as it runs, which is before did-finish-load.
  appUrl = appPageUrl(uiFile);
  window.loadFile(uiFile);
  return window;
}

async function pickFolder(title) {
  const result = await dialog.showOpenDialog(mainWindow, { title, properties: ['openDirectory', 'createDirectory'] });
  return result.canceled || result.filePaths.length === 0 ? null : { path: result.filePaths[0] };
}

async function askBeforeClosing(window, runningIds) {
  const answer = await dialog.showMessageBox(window, {
    type: 'question',
    buttons: ['Stop and close', 'Keep working'],
    defaultId: 0,
    title: 'A task is running',
    message: 'A task is still running.',
    detail: 'Closing the window stops the task and its commands.',
  });
  return answer.response === 0;
}

// The window to the front, with something to show in it.
function showWindow(event = null) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (event) controller.announce(event);
}

// The tray's Quit: stop running tasks, then close for real.
async function quitFromTray() {
  if (controller) {
    for (const id of controller.runningTaskIds()) await controller.stop(id);
  }
  if (remote) remote.stop();
  closing = true;
  app.quit();
}

// The installer waits for the app to end. A task is never ended unasked.
async function quitForInstaller() {
  const ids = controller ? controller.runningTaskIds() : [];
  if (ids.length > 0) {
    mainWindow.show();
    if (!(await askBeforeClosing(mainWindow, ids))) return;
  }
  await quitFromTray();
}

// ---------------------------------------------------------------- taskbar flash

// The taskbar button flashes while an approval waits and the window is not in
// front. It stops when the window comes back, when the approval is answered or
// when the task ends. No button is focused automatically, so a stray Enter
// cannot approve anything. The sync itself lives in flash.js: it is safe to
// call while the window is closing, because it checks the window again after
// it has waited for the state.
const syncFlash = createFlashSync({
  getWindow: () => mainWindow,
  getController: () => controller,
});

// ---------------------------------------------------------------- start

async function start() {
  const dataDir = app.getPath('userData');
  const baseDir = app.getAppPath();
  const homeDir = os.homedir();
  const settingsFile = win.join(baseDir, 'config', 'settings.json');
  const nodeDir = await nodeRuntimeDir(settingsFile);

  const protectedList = protectedPaths(dataDir, baseDir, homeDir);
  if (nodeDir) protectedList.push(nodeDir);
  // The app runs the starter in the model folder, so Qwen must never change it.
  const chosen = await readChosen(dataDir);
  if (chosen && chosen.model) protectedList.push(chosen.folder);

  // Full access mode reads through this guard: the blocked list (blocked.js).
  const readGuard = await createReadGuard({ env: process.env, homeDir, appDir: baseDir, dataDir, nodeDir });

  // Web access: Qwen's own browser (and, when connected, the extension in the person's).
  const readerSource = await fs.readFile(win.join(codeDir, 'extension', 'page-reader.js'), 'utf8');
  ownBrowser = createOwnBrowser({ readerSource, stagingDir: win.join(dataDir, 'downloads-pending') });
  const browserName = createBrowserName({ dataDir, execFile: childProcess.execFile });
  browserName.look().then(() => controller && controller.announce && controller.announce({ type: 'state' }), () => {});
  bridge = createBrowserBridge({ dataDir, browser: browserName, onStatus: (connected) => controller && controller.announce && controller.announce({ type: 'extension', connected }) });
  bridge.start();
  // Computer use: the helper, the tools and the Stop bar (computer-setup.js).
  computer = createComputer({ appDir: codeDir, dataDir, getController: () => controller, getMainWindow: () => mainWindow });
  const extensions = [createWebExtension({ backends: { own: ownBrowser, mine: bridge.backend } }), computer.extension,
    createPictureExtension({ openImage: (bytes) => nativeImage.createFromBuffer(bytes), readGuard, canSee: () => controller.canSee() })];
  // The folder lock: commands write only inside Qwen's edit folders (folder-lock.js).
  const folderLock = createFolderLock({ appDir: codeDir, dataDir });
  folderLock.warm();

  controller = await createController({
    dataDir,
    settingsFile,
    protectedPaths: protectedList,
    homeDir,
    readGuard,
    extensions,
    folderLock,
    spawn: (file, args, options) => childProcess.spawn(file, args, options),
    killTree: killer,
    makeTempDir,
    removeTempDir,
    fetch: (...args) => globalThis.fetch(...args),
    execFile: (file, args, options, cb) => childProcess.execFile(file, args, options, cb),
    baseEnv: process.env,
    browserName: () => (browserName.get() || { name: null }).name,
    pickFolder: () => pickFolder('Choose the project folder'),
  });

  // "Set up Qwen": the model's download, its start and switching models.
  const execFile = (file, args, options, cb) => childProcess.execFile(file, args, options, cb);
  const setup = await startSetup({ dataDir, baseDir, controller, execFile, pickFolder: () => pickFolder('Choose the folder for Qwen4') });
  controller.setup = setup.actions;

  controller.machineInfo = createMachineInfo({ execFile: (file, args, options, cb) => childProcess.execFile(file, args, options, cb) });
  // The browser extension's key and status, for Settings (PC only).
  controller.extensionInfo = () => ({ ...bridge.info(), folder: win.join(baseDir, 'extension') });
  controller.resetExtensionKey = () => ({ ok: true, key: bridge.resetKey() });
  // Remote control: the phone server, the tunnel and Telegram (remote-setup.js).
  remote = createRemote({ appDir: codeDir, dataDir, getController: () => controller });
  controller.remote = remote.actions;
  remote.apply(controller.getPreferences());
  nightMode = createNightMode({ dataDir, getController: () => controller, screen: remote.night, telegram: remote.telegram, execFile });
  controller.nightMode = nightMode.actions;
  updates = createUpdates({ dataDir, baseDir, codeDir, controller, quit: quitFromTray, isBusy: () => controller.runningTaskIds().length > 0 || nightMode.isOn() || setup.isBusy() });
  controller.updates = updates.actions;
  mainWindow = createWindow();
  // Qwen's browser window closes with the main window, so the app can quit.
  mainWindow.on('closed', () => {
    if (ownBrowser) ownBrowser.destroy();
  });

  // The icon next to the clock, and the Windows notifications it carries.
  tray = createTrayWithNotes({ controller, nightMode, remote, showWindow, getWindow: () => mainWindow, onQuit: quitFromTray, iconFile: path.join(here, '..', 'ui', 'assets', 'app.ico') });

  // Every event the controller emits goes to the window.
  // A folder that left Nekuro, or became read-only, loses the lock's label.
  const reconcileLock = () => controller.getState()
    .then((s) => folderLock.reconcile(s.folders.filter((f) => f.access === 'edit').map((f) => f.path))).catch(() => {});
  reconcileLock();
  controller.onEvent((event) => {
    if (event && event.type === 'state') reconcileLock();
    if (computer) computer.onEvent(event);
    if (remote) remote.onEvent(event);
    nightMode.onEvent(event);
    updates.onEvent(event);
    tray.onEvent(event);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('agent:event', event);
    }
    if (event && typeof event.type === 'string'
      && (event.type === 'approval' || event.type === 'approval-decided'
        || event.type === 'approval-done' || event.type === 'task-end')) {
      syncFlash();
    }
  });

  registerIpc({ getPage: () => appUrl, controller, onAlive: updates.confirm });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });
}

// One copy of the app runs; a second start brings the first window to the front.
// "--quit" comes from the installer and the uninstaller: the open app closes, and
// when none is open, this start ends at once. A running task is asked about first.
const quitOnly = process.argv.includes('--quit');
if (!app.requestSingleInstanceLock() || quitOnly) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (!mainWindow) return;
    if (argv.includes('--quit')) {
      quitForInstaller();
      return;
    }
    showWindow();
  });

  app.on('window-all-closed', () => {
    if (tray) tray.destroy();
    app.quit();
  });

  app.on('will-quit', () => { if (controller) controller.saveUsage(); });

  // Without this, a start that fails leaves an invisible app behind that blocks the next one.
  app.whenReady().then(start).catch((err) => {
    safety.note('the start failed', err);
    dialog.showErrorBox('Nekuro could not start', `${err && err.message ? err.message : err}`);
    app.exit(1);
  });
}
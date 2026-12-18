// preload.cjs — the small bridge between the window and main.js.
//
// The window is sandboxed, so this is CommonJS. It exposes window.agent with
// one function per action and never exposes ipcRenderer itself.

const { contextBridge, ipcRenderer } = require('electron');

function call(action, ...args) {
  return ipcRenderer.invoke('agent:call', action, args);
}

contextBridge.exposeInMainWorld('agent', {
  getState: () => call('getState'),
  pickFolder: () => call('pickFolder'),
  addFolder: (options) => call('addFolder', options),
  updateFolder: (id, options) => call('updateFolder', id, options),
  removeFolder: (id) => call('removeFolder', id),
  createTask: (folderId, text, options) => call('createTask', folderId, text, options),
  openTask: (id, options) => (options === undefined ? call('openTask', id) : call('openTask', id, options)),
  searchTasks: (words) => call('searchTasks', words),
  removeTask: (id) => call('removeTask', id),
  renameTask: (id, title) => call('renameTask', id, title),
  machineInfo: () => call('machineInfo'),
  send: (taskId, text, options) => call('send', taskId, text, options),
  setEffort: (taskId, effort) => call('setEffort', taskId, effort),
  resume: (taskId) => call('resume', taskId),
  stop: (taskId) => call('stop', taskId),
  rewind: (taskId, n, options) => call('rewind', taskId, n, options),
  leaveLine: (taskId) => call('leaveLine', taskId),
  frontOfLine: (taskId) => call('frontOfLine', taskId),
  startLine: () => call('startLine'),
  decide: (approvalId, decision) => call('decide', approvalId, decision),
  undoChange: (id) => call('undoChange', id),
  undoTask: (taskId) => call('undoTask', taskId),
  startModel: () => call('startModel'),
  setup: (step, options) => (options === undefined ? call('setup', step) : call('setup', step, options)),
  update: (step, options) => (options === undefined ? call('update', step) : call('update', step, options)),
  home: (step, options) => (options === undefined ? call('home', step) : call('home', step, options)),
  night: (step, options) => (options === undefined ? call('night', step) : call('night', step, options)),
  setPreferences: (patch) => call('setPreferences', patch),
  extensionInfo: () => call('extensionInfo'),
  resetExtensionKey: () => call('resetExtensionKey'),
  remoteInfo: () => call('remoteInfo'),
  pairPhone: () => call('pairPhone'),
  sendPairToTelegram: () => call('sendPairToTelegram'),
  removeDevice: (id) => call('removeDevice', id),
  telegramConnect: (token) => call('telegramConnect', token),
  telegramDisconnect: () => call('telegramDisconnect'),
  sendApk: () => call('sendApk'),
  onEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('agent:event', listener);
    return () => {
      ipcRenderer.removeListener('agent:event', listener);
    };
  },
});
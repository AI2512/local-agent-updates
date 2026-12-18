// actions.js — every action the window (and, later, the phone) may ask for.
//
// argumentProblem checks the argument types before the controller sees them;
// dispatch maps an action to the controller. PC_ONLY names the actions that
// only the PC window may use: folders, the Settings switches and pairing.

export const PC_ONLY = new Set(['pickFolder', 'addFolder', 'updateFolder', 'removeFolder', 'setPreferences', 'extensionInfo', 'resetExtensionKey',
  'remoteInfo', 'pairPhone', 'sendPairToTelegram', 'removeDevice', 'telegramConnect', 'telegramDisconnect', 'sendApk', 'machineInfo', 'setup', 'night', 'update', 'home']);

const REMOTE = { remoteInfo: 'info', pairPhone: 'pairPhone', sendPairToTelegram: 'sendPairToTelegram', removeDevice: 'removeDevice', telegramConnect: 'telegramConnect', telegramDisconnect: 'telegramDisconnect', sendApk: 'sendApk' };

const isText = (v) => typeof v === 'string';
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

// The arguments of every action, checked before the controller sees them.
export function argumentProblem(action, args) {
  const list = Array.isArray(args) ? args : [];
  switch (action) {
    case 'getState':
    case 'pickFolder':
    case 'startModel':
    case 'startLine':
    case 'machineInfo':
    case 'extensionInfo':
    case 'resetExtensionKey':
    case 'remoteInfo':
    case 'pairPhone':
    case 'sendPairToTelegram':
    case 'telegramDisconnect':
    case 'sendApk':
      return list.length === 0 ? null : `${action} takes no arguments.`;
    case 'setPreferences':
      return isPlainObject(list[0]) && list.length === 1 ? null : 'setPreferences needs one object of settings to change.';
    case 'setup':
    case 'night':
    case 'update':
    case 'home':
      if (!isText(list[0])) return `${action} needs the name of the step.`;
      return list[1] === undefined || isPlainObject(list[1]) ? null : `The ${action} options must be an object.`;
    case 'removeDevice':
    case 'telegramConnect':
      return isText(list[0]) ? null : `${action} needs one text argument.`;
    case 'addFolder':
      return isPlainObject(list[0]) ? null : 'addFolder needs the folder options object.';
    case 'updateFolder':
      if (!isText(list[0])) return 'updateFolder needs the folder id.';
      return list[1] === undefined || isPlainObject(list[1]) ? null : 'The folder options must be an object.';
    case 'removeFolder':
    case 'openTask':
    case 'removeTask':
    case 'searchTasks':
    case 'resume':
    case 'stop':
    case 'leaveLine':
    case 'frontOfLine':
    case 'undoChange':
    case 'undoTask':
      return isText(list[0]) ? null : `${action} needs the id as text.`;
    case 'createTask':
      if (!isText(list[0])) return 'createTask needs the folder id.';
      if (!isText(list[1])) return 'createTask needs the first message as text.';
      return list[2] === undefined || isPlainObject(list[2]) ? null : 'The options must be an object.';
    case 'send':
      if (!isText(list[0])) return 'send needs the task id.';
      if (!isText(list[1])) return 'send needs the message as text.';
      return list[2] === undefined || isPlainObject(list[2]) ? null : 'The options must be an object.';
    case 'renameTask':
      if (!isText(list[0])) return 'renameTask needs the task id.';
      return isText(list[1]) ? null : 'renameTask needs the new name as text.';
    case 'setEffort':
      if (!isText(list[0])) return 'setEffort needs the task id.';
      return isText(list[1]) ? null : 'setEffort needs the effort as text.';
    case 'rewind':
      if (!isText(list[0])) return 'rewind needs the task id.';
      if (!Number.isInteger(list[1]) || list[1] < 0) return 'rewind needs the number of the message.';
      return list[2] === undefined || isPlainObject(list[2]) ? null : 'The options must be an object.';
    case 'decide':
      if (!isText(list[0])) return 'decide needs the approval id.';
      return list[1] === undefined || isPlainObject(list[1]) ? null : 'The decision must be an object.';
    default:
      return `There is no action called "${action}".`;
  }
}

export function dispatch(controller, action, args) {
  const list = Array.isArray(args) ? args : [];
  switch (action) {
    case 'getState': return controller.getState();
    case 'pickFolder': return controller.pickFolder();
    case 'addFolder': return controller.addFolder(list[0]);
    case 'updateFolder': return controller.updateFolder(list[0], list[1]);
    case 'removeFolder': return controller.removeFolder(list[0]);
    case 'createTask': return controller.createTask(list[0], list[1], list[2]);
    case 'openTask': return controller.openTask(list[0], isPlainObject(list[1]) ? list[1] : {});
    case 'removeTask': return controller.removeTask(list[0]);
    case 'renameTask': return controller.renameTask(list[0], list[1]);
    case 'machineInfo': return typeof controller.machineInfo === 'function' ? controller.machineInfo() : { ok: false, reason: 'The graphics card cannot be read.' };
    case 'send': return controller.send(list[0], list[1], list[2]);
    case 'setEffort': return controller.setEffort(list[0], list[1]);
    case 'resume': return controller.resume(list[0]);
    case 'stop': return controller.stop(list[0]);
    case 'rewind': return controller.rewind(list[0], list[1], list[2]);
    case 'searchTasks': return controller.searchTasks(list[0]);
    case 'leaveLine': return controller.leaveLine(list[0]);
    case 'frontOfLine': return controller.frontOfLine(list[0]);
    case 'startLine': return controller.startLine();
    case 'decide': return controller.decide(list[0], list[1]);
    case 'undoChange': return controller.undoChange(list[0]);
    case 'undoTask': return controller.undoTask(list[0]);
    case 'startModel': return controller.startModel();
    case 'setPreferences': return controller.setPreferences(list[0]);
    case 'setup':
    case 'night':
    case 'update':
    case 'home': {
      const steps = { setup: controller.setup, night: controller.nightMode, update: controller.updates, home: controller.home }[action];
      return steps && Object.hasOwn(steps, list[0]) ? steps[list[0]](list[1] || {}) : { ok: false, reason: `There is no ${action} step called "${list[0]}".` };
    }
    case 'extensionInfo': return typeof controller.extensionInfo === 'function' ? controller.extensionInfo() : { ok: false, reason: 'The extension bridge is not running.' };
    case 'resetExtensionKey': return typeof controller.resetExtensionKey === 'function' ? controller.resetExtensionKey() : { ok: false, reason: 'The extension bridge is not running.' };
    default:
      if (REMOTE[action]) {
        const remote = controller.remote;
        return remote && typeof remote[REMOTE[action]] === 'function' ? remote[REMOTE[action]](...list) : { ok: false, reason: 'Remote control is not available.' };
      }
      return { ok: false, reason: `There is no action called "${action}".` };
  }
}

// folder-actions.js — what the window can do with the allowed folders: pick, add,
// change and remove (moved out of controller.js unchanged).

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

export function createFolderActions({ folders, taskRunner, emit, pickFolder }) {
  let lastPicked = null;

  // The picker returns { path } or null, as the window sees it.
  async function pickFolderAction() {
    if (typeof pickFolder !== 'function') return null;
    const result = await pickFolder();
    lastPicked = result && typeof result.path === 'string' && result.path !== '' ? result.path : null;
    return lastPicked === null ? null : { path: lastPicked };
  }

  // The folder just picked is remembered here; the window never sends a path.
  async function addFolder(options) {
    if (lastPicked === null) return { ok: false, reason: 'Pick a folder first.' };
    const result = await folders.add(lastPicked, options);
    if (result.ok) {
      lastPicked = null;
      emit({ type: 'state' });
    }
    return result;
  }

  async function updateFolder(id, options) {
    if (!isText(id)) return { ok: false, reason: 'No folder id was given.' };
    if (options !== undefined && options !== null && !isPlainObject(options)) {
      return { ok: false, reason: 'The folder options must be an object with access, autoRun and review.' };
    }
    // A folder set to read stops a running task there first.
    if (options && options.access === 'read') await taskRunner.stopRunningInFolder(id);
    const result = await folders.update(id, options);
    if (result.ok) emit({ type: 'state' });
    return result;
  }

  async function removeFolder(id) {
    if (!isText(id)) return { ok: false, reason: 'No folder id was given.' };
    await taskRunner.stopRunningInFolder(id);
    const result = await folders.remove(id);
    if (result.ok) emit({ type: 'state' });
    return result;
  }

  return { pickFolder: pickFolderAction, addFolder, updateFolder, removeFolder };
}

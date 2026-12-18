// ipc.js — the one channel the window talks through (moved out of main.js). Every
// message must come from the app's own page and is checked for its argument types.

import { ipcMain } from 'electron';
import { argumentProblem, dispatch } from './actions.js';
import { fromAppPage } from './page.js';

// onAlive: the window has asked for its data, so this version of the app works.
export function registerIpc({ getPage, controller, onAlive }) {
  ipcMain.handle('agent:call', async (event, action, args) => {
    const url = event.senderFrame && event.senderFrame.url;
    if (!fromAppPage(getPage(), url)) {
      return { ok: false, reason: 'The message did not come from the app page.' };
    }
    if (typeof action !== 'string') return { ok: false, reason: 'The action is not text.' };
    const problem = argumentProblem(action, args);
    if (problem) return { ok: false, reason: problem };
    const answer = await dispatch(controller, action, args);
    if (action === 'getState') onAlive();
    return answer;
  });
}

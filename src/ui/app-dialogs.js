// app-dialogs.js — the Settings dialog and the "Set up Qwen" page, wired to the
// window (kept out of app.js).

import { icon } from './assets/icons.js';
import { createSettingsDialog } from './settings-dialog.js';
import { accessPage, modelPage } from './settings-access.js';
import { card, switchRow } from './settings-parts.js';
import { phonePage } from './remote-settings.js';
import { createSetupView } from './setup-view.js';
import { createNightView } from './night-view.js';
import { createUpdateView } from './update-view.js';
import { isMatrix, setMatrix } from './theme.js';

// The last page of Settings: the app itself.
function appPage(updates) {
  return async (parts) => {
    const { page, state, save } = parts;
    const box = card(page);
    switchRow(box, {
      name: 'Show Windows notifications', on: state.preferences.notifications !== false, change: (on) => save({ notifications: on }),
      about: 'When he is done, needs your OK or ends with an error, and this window is not in front.',
    });
    switchRow(box, {
      name: 'Start with Windows', on: state.preferences.startWithWindows === true, change: (on) => save({ startWithWindows: on }),
      about: 'Nekuro opens when you sign in. Qwen4 itself starts only when you need him.',
    });
    switchRow(box, {
      name: 'Hacker look', on: isMatrix(), change: (on) => { setMatrix(on); return true; },
      about: 'Green on black, and the cat wears his hood. Typing /matrix in the message box switches it too.',
    });
    if (updates) await updates(parts);
  };
}

export function createAppDialogs({ agent, els, render, refreshState, openTask, onWake = () => {} }) {
  const $ = (id) => document.getElementById(id);
  const setup = createSetupView({ root: $('setup'), app: els.app, agent, onChanged: () => { refreshState(); render(); } });

  // A new version. Only on the PC, like the setup and night mode.
  const update = typeof agent.update === 'function' ? createUpdateView({ agent, backdrop: $('dialog-backdrop'), barButton: $('update-btn') }) : null;

  // Settings. The buttons that lead elsewhere close it first.
  const leave = (then) => () => { settings.close(); then(); };
  const settings = createSettingsDialog({
    agent, backdrop: $('dialog-backdrop'), onChanged: () => refreshState(),
    pages: [
      { id: 'access', title: 'What Qwen may do', icon: 'lock', build: accessPage({ agent }) },
      { id: 'model', title: 'Qwen4', icon: 'command', build: modelPage({ agent, openSetup: leave(() => setup.open()), onWake: leave(onWake) }) },
      { id: 'phone', title: 'Phone', icon: 'phone', build: phonePage({ agent }) },
      { id: 'app', title: 'This app', icon: 'settings', build: appPage(update === null ? null : update.rows({ openDialog: leave(() => update.open()), showAll: leave(() => update.openChangelog()) })) },
    ],
  });
  els.settingsBtn.append(icon('settings', 16));
  els.settingsBtn.addEventListener('click', () => settings.open());

  // How far the setup is, in the top bar. The button stays the same node: its
  // words change while a download runs, and a click must not be lost.
  const open = $('setup-btn');
  open.addEventListener('click', () => setup.open());
  function renderBar(state) {
    // Only on the PC: the phone cannot install a model.
    const bar = typeof agent.setup === 'function' ? setup.bar(state.needsModel === true) : null;
    open.hidden = bar === null;
    if (bar !== null && open.textContent !== bar.button) open.textContent = bar.button;
  }

  // Night mode is started at the PC: the phone has no button for it.
  const nightBtn = $('night-btn');
  const hasNight = typeof agent.night === 'function';
  const night = hasNight ? createNightView({ agent, backdrop: $('dialog-backdrop'), refresh: refreshState }) : null;
  nightBtn.append(icon('night', 16));
  nightBtn.style.display = hasNight ? '' : 'none';
  nightBtn.addEventListener('click', () => night.open());
  if (hasNight) night.onEvent(nightBtn);

  // Events for the dialogs; true when the conversation has nothing to do with them.
  function onEvent(event, state) {
    if (event.type === 'setup') {
      if (setup.onEvent(event)) renderBar(state);
    } else if (event.type === 'night') {
      if (hasNight) night.onEvent(nightBtn);
    } else if (event.type === 'update') {
      if (update !== null) update.onEvent(event);
    } else if (event.type === 'open-night') {
      if (hasNight) night.open();
    } else if (event.type === 'open-task') openTask(event.taskId);
    else return false;
    return true;
  }

  return { setup, renderBar, onEvent };
}

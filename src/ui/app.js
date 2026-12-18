// app.js — the bootstrap: the state, the selection, the rendering and the wiring
// between the window and window.agent. Everything else lives in its own file.
//
// One task is selected at a time. Every task has its own conversation store
// (task-stores.js), so a task that runs while another is open shows its
// events only in its own view. The other parts read and change this state only
// through the context.

import { icon } from './assets/icons.js';
import { createStoreManager } from './task-stores.js';
import { createConversationView } from './conversation-view.js';
import { createChangesView } from './changes-view.js';
import { createSidebar } from './sidebar.js';
import { createPanels } from './panels.js';
import { createStage } from './stage.js';
import { firstFolder } from './home-text.js';
import { createTopbar } from './topbar.js';
import { createActions } from './actions.js';
import { createComposerPanel, VISION_TEXT } from './composer-panel.js';
import { taskIsRunning } from './composer.js';
import { lineNotice } from './line.js';
import { createAppDialogs } from './app-dialogs.js';
import { createFollow } from './follow.js';
import { createChatTools } from './chat-tools.js';
import { createRewind } from './rewind-view.js';
import { createLive } from './live.js';
import { glide } from './motion.js';
import { wireKeys } from './keys.js';
import { startTheme } from './theme.js';

const agent = window.agent;

const $ = (id) => document.getElementById(id);
const els = {
  app: $('app'), topbarFolder: $('topbar-folder'), topbarAccess: $('topbar-access'),
  topbarMemory: $('topbar-memory'), modelStatus: $('model-status'), effortSelect: $('effort-select'),
  panelToggle: $('panel-toggle'), settingsBanner: $('settings-banner'), settingsBtn: $('settings-btn'),
  scroll: $('conversation-scroll'), conversation: $('conversation'),
  latestBtn: $('latest-btn'), plan: $('plan'), notices: $('notices'),
  input: $('composer-input'), hint: $('composer-hint'), sendBtn: $('send-btn'),
  attachments: $('composer-attachments'),
  changesPanel: $('changes-panel'),
};

// ---------------------------------------------------------------- state

let state = { folders: [], tasks: [], model: 'offline', settings: { ok: true }, running: [], approvals: [] };
let selectedFolderId = null;
let selectedTaskId = null;
let openTaskData = null;
let changesOpen = false;
let redrawTimer = null;
let noticeError = null;
let ready = false; // the first state has come
let lastChangesKey = null;
// The thinking depth of the next run: Quick ("low"), Normal ("high") or Deep
// ("xhigh", the default). A task keeps what it was saved with.
let effort = 'xhigh';
// The change ids already known for the selected task. A change that was not
// known before opens the changes panel by itself — this also covers the
// accept-all path, which saves a change without any approval event.
let seenChangeIds = new Set();

const manager = createStoreManager({ openTask: (id) => agent.openTask(id) });
manager.showFolder();
let allItems = []; // of the shown conversation, with the earlier messages
let chat = null; // the search and the earlier messages (chat-tools.js)
const conversationView = createConversationView(els.conversation, {
  onDecide: (id, decision) => actions.decideApproval(id, decision), onOlder: () => chat.more(),
  rewind: { after: (item) => { follow.stop(); return rewind.after(item); }, edit: (item, text, files) => rewind.edit(item, text, files), back: (item) => rewind.back(item) },
});
// The last snapshot the view rendered. The store knows a task is running from
// the task-start and task-end events, so the composer flips to Stop the moment
// the run starts, without waiting for the next state refresh.
let lastSnapshot = currentSnapshot();
const changesView = createChangesView(els.changesPanel, {
  onDecide: (id, decision) => actions.decideApproval(id, decision),
  onUndo: (id) => actions.undoChange(id),
  onUndoAll: (taskId) => actions.undoTaskAll(taskId),
  onClose: () => setChangesOpen(false),
});
const sidebar = createSidebar({ agent, onSelectFolder: selectFolder, onSelectTask: selectTask, refresh: refreshState });
const follow = createFollow({
  scroll: els.scroll,
  onChange: (on) => { els.latestBtn.hidden = on || stage.isHome(); },
});
const live = createLive({
  root: $('activity'), app: els.app, agent, renderSoon, refreshState,
  isRunning: () => isRunning(),
  getActivity: () => manager.activeEntry().activity, isTaskOpen: () => selectedTaskId !== null,
});
const panels = createPanels({
  planEl: els.plan, noticesEl: els.notices, memory: globalThis.localStorage,
  onResume: () => actions.resumeTask(),
  onDismissError: () => { noticeError = null; render(); },
  onFocusComposer: () => els.input.focus(),
  onRemoveFolder: (id) => actions.removeFolderAction(id),
  onDontContinue: () => actions.stopTask().then(refreshState),
  onLine: (step) => actions.line(step),
});

// The home screen, the panel about a website and the falling signs.
const stage = createStage({
  els, agent, onAddFolder: () => sidebar.addFolder(), onOpenTask: selectTask, onHome: goHome,
  onStart: (text) => { composerPanel.put(text); composerPanel.renderComposer(); },
});

const isRunning = () => taskIsRunning(lastSnapshot, state.running, selectedTaskId);

// The snapshot of the shown store, with the store's id so the view can tell
// two tasks' conversations apart even when their ids start the same.
function currentSnapshot() {
  const entry = manager.activeEntry();
  const snapshot = { ...entry.store.snapshot(), storeId: entry.id };
  allItems = snapshot.items;
  return chat === null ? snapshot : chat.cut(snapshot);
}

// The thinking depth: the bar's choice, saved with the selected task so the
// next run of it uses the same depth.
async function setEffort(value) {
  effort = value;
  if (selectedTaskId !== null) {
    const result = await agent.setEffort(selectedTaskId, value);
    if (!result.ok) noticeError = result.reason;
  }
  render();
}

// The context the top bar and the composer panel work through: the state stays
// in this file and they read and change it only through these.
const ctx = {
  isRunning,
  getState: () => state,
  getSelectedFolderId: () => selectedFolderId,
  getSelectedTaskId: () => selectedTaskId,
  getOpenTaskData: () => openTaskData,
  getLastSnapshot: () => lastSnapshot,
  setTaskId: (id) => { selectedTaskId = id; },
  setOpenTaskData: (data) => { openTaskData = data; },
  setNoticeError: (reason) => { noticeError = reason; },
  setFollow: () => follow.start(),
  getEffort: () => effort,
  setEffort,
  getSeenChangeIds: () => seenChangeIds,
  setChangesOpen,
  onWake: () => { live.wakeUp(); render(); },
  refresh: () => refreshState(),
  render,
};

const actions = createActions({ agent, els, manager, ctx, refreshState });

const topbar = createTopbar({ els, agent, ctx });
chat = createChatTools({ agent, els, manager, follow, view: conversationView, render, openTask: (id) => selectTask(id), getState: () => state });
const dialogs = createAppDialogs({ agent, els, render, refreshState, openTask: (id) => selectTask(id), onWake: ctx.onWake });
// The composer seeds the shown conversation; the shown store changes when the
// selection changes, so the panel works through this small bridge.
const composerPanel = createComposerPanel({
  els, agent,
  conversation: {
    loadTask: (task, changes, waiting) => manager.seedActive(task, changes, waiting),
    apply: (event) => manager.activeEntry().store.apply(event),
    showTask: (taskId) => manager.showTask(taskId),
  },
  ctx,
});

const rewind = createRewind({ agent, backdrop: $('dialog-backdrop'), manager, ctx, composer: composerPanel });

// ---------------------------------------------------------------- selection

function closeTask() {
  selectedTaskId = null;
  openTaskData = null;
  manager.showFolder();
}

function selectFolder(id) {
  selectedFolderId = id;
  noticeError = null;
  seenChangeIds = new Set();
  closeTask();
  render();
  // The home screen asks what to do: the message box is the answer.
  els.input.focus();
}

// The home screen of the folder that is open: where a new task begins.
function goHome() {
  selectFolder(selectedFolderId === null ? firstFolder(state) : selectedFolderId);
}

async function selectTask(id) {
  const task = state.tasks.find((t) => t.id === id);
  selectedTaskId = id;
  if (task) selectedFolderId = task.folderId;
  // The store is built or reused here: a task that ran while another was open
  // keeps its live state, including any card still waiting for the person.
  const entry = manager.showTask(id);
  await entry.ready;
  const loaded = await agent.openTask(id, { light: true });
  if (selectedTaskId !== id) return; // another one was opened meanwhile
  if (loaded.ok) {
    openTaskData = loaded;
    entry.store.setChanges(loaded.changes);
    seenChangeIds = new Set(loaded.changes.map((change) => change.id));
    const saved = loaded.task.data && loaded.task.data.effort;
    if (['low', 'high', 'xhigh', 'auto'].includes(saved)) effort = saved;
  }
  noticeError = null;
  follow.start();
  render();
  follow.toEnd({ smooth: false });
}

// ---------------------------------------------------------------- render

function setChangesOpen(open) {
  if (changesOpen === open) return;
  changesOpen = open;
  // The panel takes its room at once; the conversation glides to its new place.
  glide([els.conversation, els.plan, els.notices, $('activity'), $('composer-wrap')], render);
}

// Streamed words are drawn together, at most 25 times a second.
function renderSoon() {
  if (redrawTimer === null) redrawTimer = setTimeout(render, 40);
}

function render() {
  clearTimeout(redrawTimer);
  redrawTimer = null;
  const snapshot = currentSnapshot();
  lastSnapshot = snapshot;
  conversationView.render(snapshot, Date.now());
  if (chat !== null) chat.repaint();
  panels.renderPlan(snapshot);
  // A task that was still running when the app closed or crashed has no
  // Continue button after a restart; the notices offer one.
  const task = selectedTaskId !== null ? state.tasks.find((t) => t.id === selectedTaskId) : null;
  const interrupted = task !== undefined && task !== null && task.status === 'running'
    && !snapshot.running && !state.running.includes(selectedTaskId);
  panels.renderNotices(snapshot, noticeError, {
    missingFolders: state.folders.filter((f) => f.missing === true),
    interrupted,
    continuing: selectedTaskId !== null && state.continuing === selectedTaskId,
    line: lineNotice(state, selectedTaskId),
  });
  live.render(stage.render({
    ready, state, snapshot, items: allItems, folderId: selectedFolderId, taskId: selectedTaskId, running: isRunning(),
    model: els.app.getAttribute('data-model') || state.model,
  }));
  composerPanel.renderComposer();
  topbar.renderTopbar();
  dialogs.renderBar(state);
  sidebar.render(state, selectedFolderId, selectedTaskId);
  els.topbarMemory.textContent = snapshot.memoryPercent === null ? '' : `Memory ${snapshot.memoryPercent}%`;
  els.changesPanel.hidden = !changesOpen;
  els.app.classList.toggle('with-changes', changesOpen);
  if (changesOpen) {
    const changes = openTaskData && Array.isArray(openTaskData.changes) ? openTaskData.changes : [];
    const key = JSON.stringify(changes.map((c) => [c.id, c.status]))
      + '|' + JSON.stringify(state.approvals.map((a) => a.approvalId));
    if (key !== lastChangesKey) {
      lastChangesKey = key;
      changesView.render(changes, { taskId: selectedTaskId, approvals: state.approvals });
    }
  }
  if (follow.isOn() && !stage.isHome()) follow.toEnd();
  els.latestBtn.hidden = follow.isOn() || snapshot.items.length === 0;
}

async function refreshState() {
  try {
    state = await agent.getState();
  } catch {
    return;
  }
  live.see(state);
  dialogs.setup.see(state);
  if (!ready) {
    ready = true;
    // It opens in the folder that was worked in last, on the PC ready to type. On a
    // phone the keyboard would cover half of the screen.
    if (selectedFolderId === null) {
      selectedFolderId = firstFolder(state);
      if (typeof agent.home === 'function') els.input.focus();
    }
  }
  if (selectedFolderId !== null && !state.folders.some((f) => f.id === selectedFolderId)) {
    selectedFolderId = null;
    closeTask();
  }
  if (selectedTaskId !== null && !state.tasks.some((t) => t.id === selectedTaskId)) closeTask();
  manager.forget(new Set(state.tasks.map((t) => t.id)));
  render();
  stage.refresh();
}

// ---------------------------------------------------------------- wiring

els.panelToggle.append(icon('panel', 16));
els.latestBtn.append(icon('latest', 16), document.createTextNode('Latest'));

wireKeys({
  els, composer: composerPanel, actions, isRunning, setEffort, onHome: goHome,
  toggleChanges: () => setChangesOpen(!changesOpen),
  toLatest: () => { follow.start(); follow.toEnd(); els.latestBtn.hidden = true; },
});

agent.onEvent((event) => {
  if (event && (dialogs.onEvent(event, state) || rewind.onEvent(event))) return;
  if (event && (event.type === 'state' || event.type === 'auto-continue')) {
    refreshState();
    return;
  }
  // The event goes to its own task's store; only the shown task re-renders.
  const entry = manager.apply(event);
  if (entry !== manager.activeEntry()) return;
  if (event && event.type === 'task-start') follow.start();
  // The server could not read the pictures: they go back into the box.
  if (event && event.type === 'task-end' && event.detail === VISION_TEXT) {
    composerPanel.restoreImages();
  }
  if (event && ['thinking', 'text', 'tool-output', 'activity'].includes(event.type)) {
    renderSoon();
    return;
  }
  render();
  // A change may have just been proposed or saved (accept-all saves without
  // an approval event), so the change list is refreshed and the panel opens
  // by itself when a change is new. The waiting list is refreshed too, so the
  // top bar's "Waiting for you" pill appears and disappears at once.
  if (event && (event.type === 'approval' || event.type === 'tool-end'
    || event.type === 'approval-decided' || event.type === 'approval-done')) {
    refreshState();
    actions.refreshChanges().then(render);
  }
});

startTheme(() => render()); // switched from the message box or from Settings

refreshState();
// Nobody looks at a minimized window; it catches up when it comes back.
setInterval(() => { if (!document.hidden) refreshState(); }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshState(); });
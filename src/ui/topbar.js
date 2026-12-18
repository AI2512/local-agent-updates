// topbar.js — the top bar: the folder name and its access pill, the
// "Waiting for you" pill while an approval waits, the model status with its
// Start button and the settings banner. The state lives in app.js and is read
// and changed only through the context.

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text) {
  const node = el('button', className, text);
  node.type = 'button';
  return node;
}

// The starter waits to start Qwen4 again by itself. Another press of Start now
// would load a second copy next to the first one.
const retrying = (state) => state.model === 'offline' && Boolean(state.modelStart && state.modelStart.retrying);

export function createTopbar({ els, agent, ctx }) {
  let shownKey = null;
  let shownModel = null;

  // Drawn only when something it shows changed, not at every word of an answer.
  function renderTopbar() {
    const state = ctx.getState();
    const key = JSON.stringify([state.folders, ctx.getSelectedFolderId(), ctx.getSelectedTaskId(), state.approvals.length,
      state.preferences, state.folderLock, state.commandsAllowed, state.model, retrying(state), state.settings, state.needsModel,
      typeof ctx.getEffort === 'function' ? ctx.getEffort() : null]);
    if (key === shownKey) return;
    shownKey = key;
    const folder = state.folders.find((f) => f.id === ctx.getSelectedFolderId());
    els.topbarFolder.textContent = folder ? folder.name : 'Nekuro';
    els.topbarAccess.textContent = '';
    if (folder) {
      els.topbarAccess.append(el('span', 'pill pill-sand', folder.access === 'read' ? 'Read only' : 'Read and edit'));
    }
    // An approval card waits in the conversation; the top bar says so too, so
    // the person sees it even when the conversation is scrolled elsewhere.
    if (state.approvals.length > 0) {
      els.topbarAccess.append(el('span', 'pill pill-butter', 'Waiting for you'));
    }
    // The switches that widen what Qwen may do are always in sight.
    const prefs = state.preferences || {};
    if (prefs.fullAccess) els.topbarAccess.append(el('span', 'pill pill-rose', 'Full access'));
    if (prefs.webAccess) els.topbarAccess.append(el('span', 'pill pill-sky', prefs.browser === 'mine' ? `Web: ${state.browserName || 'my browser'}` : 'Web'));
    if (prefs.computerUse) els.topbarAccess.append(el('span', 'pill pill-lilac', 'Computer use'));
    // "Allow all commands in this task" on the open task (Stop ends it), or the
    // Settings switch, which needs the folder lock.
    const noAsking = prefs.commandsWithoutAsking === true && Boolean(state.folderLock && state.folderLock.ok);
    if (noAsking || (state.commandsAllowed || []).includes(ctx.getSelectedTaskId())) els.topbarAccess.append(el('span', 'pill pill-peach', 'Commands run without asking'));
    els.modelStatus.textContent = '';
    els.modelStatus.append(el('span', `model-dot ${state.model}${state.model === 'ready' && shownModel !== null && shownModel !== 'ready' ? ' arrived' : ''}`));
    shownModel = state.model;
    els.modelStatus.append(el('span', null,
      state.model === 'ready' ? 'Qwen4 is ready'
        : state.model === 'loading' ? 'Qwen4 is loading. This takes about 30 seconds.'
          : retrying(state) ? 'Qwen4 stopped. It starts again by itself.'
            : state.needsModel ? 'Qwen4 is not installed yet.'
              : "Qwen4 isn't running."));
    // Without a model the "Set up Qwen" button stands here (app-dialogs.js).
    if (state.model === 'offline' && !retrying(state) && !state.needsModel) {
      const start = button('btn tonal', 'Start Qwen4');
      start.addEventListener('click', async () => {
        start.disabled = true;
        start.textContent = 'Starting…';
        const result = await agent.startModel();
        // The line above the message box shows how the start goes (wake.js).
        if (result.ok && typeof ctx.onWake === 'function') ctx.onWake();
        if (!result.ok) ctx.setNoticeError(result.reason);
        // The button comes back if the model turns out not to start.
        setTimeout(() => { shownKey = null; ctx.render(); }, result.ok ? 12000 : 0);
        ctx.render();
      });
      els.modelStatus.append(start);
    }
    els.panelToggle.hidden = ctx.getSelectedTaskId() === null;
    // The thinking depth: Quick, Normal or Deep. The select lives in the HTML;
    // the bar keeps it in step with the state.
    if (els.effortSelect) {
      els.effortSelect.value = typeof ctx.getEffort === 'function' ? ctx.getEffort() : 'xhigh';
    }
    if (state.settings && state.settings.ok === false) {
      els.settingsBanner.hidden = false;
      els.settingsBanner.textContent = state.settings.reason;
    } else {
      els.settingsBanner.hidden = true;
    }
  }

  return { renderTopbar };
}
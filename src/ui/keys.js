// keys.js — what the message box, the buttons around it and the keys of the window do.

export function wireKeys({ els, composer, actions, isRunning, setEffort, toggleChanges, onHome, toLatest }) {
  const dialogOpen = () => !document.getElementById('dialog-backdrop').hidden;

  els.input.addEventListener('input', () => { composer.autoResize(); composer.renderComposer(); });
  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      composer.submit();
    }
  });

  // Esc stops the running task from anywhere; the folder dialog closes itself
  // while it is open, so it wins.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !isRunning() || dialogOpen()) return;
    event.preventDefault();
    actions.stopTask();
  });

  // Ctrl+N: the home screen, where a new task begins.
  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'n') return;
    if (dialogOpen() || !document.getElementById('setup').hidden) return;
    event.preventDefault();
    onHome();
  });

  els.sendBtn.addEventListener('click', () => {
    if (composer.mode() === 'stop') actions.stopTask();
    else composer.submit();
  });
  els.effortSelect.addEventListener('change', () => setEffort(els.effortSelect.value));
  els.panelToggle.addEventListener('click', toggleChanges);
  els.latestBtn.addEventListener('click', toLatest);
}

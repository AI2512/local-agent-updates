// notify.js — which events become a Windows notification: Qwen is done, ended with
// an error, used his steps, or waits for an OK. Only while the window is not in
// front, and only with the switch on. A click opens the window at that task.

export function notificationFor(event, title) {
  const name = `"${title}"`;
  if (event.type === 'approval') return { title: 'Qwen needs your OK', text: name };
  if (event.type !== 'task-end') return null;
  if (event.reason === 'done') return { title: 'Qwen is done', text: name };
  if (event.reason === 'limit') return { title: 'Qwen has used his 60 steps', text: `${name} waits for you to continue it.` };
  if (event.reason === 'error') return { title: 'Qwen had to stop', text: event.connectionLost ? `${name} lost the connection to Qwen4.` : `${name} ended with an error.` };
  return null; // the person stopped it
}

export function createNotifier({ show, inFront, enabled, getTitle, openTask }) {
  const told = new Set();
  return async function onEvent(event) {
    if (!event || !enabled() || inFront()) return;
    if (event.type === 'approval') {
      if (told.has(event.approvalId)) return;
      told.add(event.approvalId);
    } else if (event.type !== 'task-end') return;
    const note = notificationFor(event, await getTitle(event.taskId));
    if (note) show({ ...note, onClick: () => openTask(event.taskId) });
  };
}

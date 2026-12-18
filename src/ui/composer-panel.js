// composer-panel.js — the message box: auto-resize, the Send/Stop button, the
// pictures attached to a message and what happens when a message is sent.
// Sending either continues the selected task or creates a task in the selected
// folder. The state lives in app.js and is read and changed only through the
// context; after Send or a new task the conversation store is seeded again
// with the new message and task-start is re-applied, because the run may have
// started before this code continues.
//
// Pictures are pasted (Ctrl+V) or dropped onto the box: at most 4 per message,
// each at most 5 MB, PNG, JPEG or WebP. They show as thumbnails above the box
// with a remove button, are sent as content parts next to the text and are
// saved with the task. When the run ends saying the server cannot read images,
// the pictures go back into the box.

import { icon } from './assets/icons.js';
import { composerMode, imageProblem, MAX_IMAGES } from './composer.js';
import { commandHint, matrixCommand, setMatrix } from './theme.js';

// The detail the run ends with when the server cannot read images.
export const VISION_TEXT = "Qwen4 can't read images right now. Start it with the vision file.";

function userContent(text, attached) {
  return [
    { type: 'text', text },
    ...attached.map((url) => ({ type: 'image_url', image_url: { url } })),
  ];
}

function sameContent(a, b) {
  if (a === b) return true;
  return Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b);
}

export function createComposerPanel({ els, agent, conversation, ctx }) {
  // The pictures waiting to be sent, as data URLs, and the pictures of the
  // last send, which come back when the server could not read them.
  let images = [];
  let sentImages = [];
  let shownMode = null;

  function autoResize() {
    els.input.style.height = 'auto';
    els.input.style.height = `${Math.min(els.input.scrollHeight, 160)}px`;
  }

  function renderAttachments() {
    if (!els.attachments) return;
    els.attachments.textContent = '';
    els.attachments.hidden = images.length === 0;
    images.forEach((url, index) => {
      const wrap = document.createElement('div');
      wrap.className = 'attachment';
      const img = document.createElement('img');
      img.className = 'attachment-img';
      img.src = url;
      img.alt = 'Attached picture';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'attachment-remove';
      remove.setAttribute('aria-label', 'Remove picture');
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        images = images.filter((_, i) => i !== index);
        renderAttachments();
      });
      wrap.append(img, remove);
      els.attachments.append(wrap);
    });
  }

  function readFile(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  }

  async function addFiles(fileList) {
    for (const file of [...fileList]) {
      const problem = imageProblem(file, images.length);
      if (problem) {
        ctx.setNoticeError(problem);
        continue;
      }
      const url = await readFile(file);
      if (!url || !url.startsWith('data:image/')) {
        ctx.setNoticeError('The picture could not be read.');
        continue;
      }
      images.push(url);
    }
    renderAttachments();
  }

  function onPaste(event) {
    const items = event.clipboardData && event.clipboardData.items ? event.clipboardData.items : null;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length === 0) return;
    event.preventDefault();
    addFiles(files);
  }

  function onDrop(event) {
    const files = event.dataTransfer && event.dataTransfer.files ? [...event.dataTransfer.files] : [];
    if (files.length === 0) return;
    event.preventDefault();
    addFiles(files);
  }

  function onDragOver(event) {
    if (event.dataTransfer) event.preventDefault();
  }

  els.input.addEventListener('paste', onPaste);
  els.input.addEventListener('drop', onDrop);
  els.input.addEventListener('dragover', onDragOver);

  // The pictures of a send leave the box; they come back only when the run
  // ends saying the server cannot read images.
  function clearImages(attached) {
    images = images.filter((url) => !attached.includes(url));
    sentImages = attached;
    renderAttachments();
  }

  function restoreImages() {
    if (sentImages.length === 0) return false;
    for (const url of sentImages) {
      if (!images.includes(url)) images.push(url);
    }
    sentImages = [];
    renderAttachments();
    return true;
  }

  function seedMessages(messages, taskId, started) {
    const data = ctx.getOpenTaskData();
    conversation.loadTask({ data: { messages } }, data && Array.isArray(data.changes) ? data.changes : []);
    if (started) conversation.apply({ type: 'task-start', taskId });
    ctx.setFollow(true);
  }

  // Another task runs: this one waits in line, with what was written.
  async function showInLine(taskId) {
    const loaded = await agent.openTask(taskId);
    if (loaded.ok) {
      ctx.setOpenTaskData(loaded);
      conversation.loadTask(loaded.task, loaded.changes, loaded.waiting);
    }
    ctx.setFollow(true);
    await ctx.refresh();
  }

  async function submit() {
    const text = els.input.value.trim();
    if (text === '') return;
    ctx.setNoticeError(null);
    // "/matrix" is for the window, not for Qwen: it works in any state and sends nothing.
    const matrix = matrixCommand(text);
    if (matrix !== null) {
      els.input.value = '';
      autoResize();
      setMatrix(matrix);
      renderComposer();
      return;
    }
    const attached = [...images];
    const options = { effort: typeof ctx.getEffort === 'function' ? ctx.getEffort() : 'xhigh' };
    if (attached.length > 0) options.images = attached;
    const content = attached.length > 0 ? userContent(text, attached) : text;
    if (ctx.getSelectedTaskId() !== null) {
      const running = ctx.isRunning();
      const loaded = await agent.openTask(ctx.getSelectedTaskId());
      if (loaded.ok) ctx.setOpenTaskData(loaded);
      const result = await agent.send(ctx.getSelectedTaskId(), text, options);
      if (!result.ok) {
        // The send was refused: the message stays in the box and the reason
        // is shown, so nothing the person typed is lost.
        ctx.setNoticeError(result.reason);
        ctx.render();
        return;
      }
      els.input.value = '';
      autoResize();
      clearImages(attached);
      // He works on it: the message stands at the end until he reads it ("message-waiting").
      if (result.waiting || (running && !result.queued)) {
        ctx.setFollow(true);
        ctx.render();
        return;
      }
      if (result.queued) {
        await showInLine(ctx.getSelectedTaskId());
        return;
      }
      // What was loaded above, not what is open now: a refresh in between brings the
      // task without its conversation.
      const data = loaded.ok ? loaded : ctx.getOpenTaskData();
      const saved = data && data.task.data && Array.isArray(data.task.data.messages)
        ? data.task.data.messages : [];
      const messages = [...saved];
      const last = messages[messages.length - 1];
      if (!(last && last.role === 'user' && sameContent(last.content, content))) {
        messages.push({ role: 'user', content });
      }
      seedMessages(messages, ctx.getSelectedTaskId(), true);
    } else if (ctx.getSelectedFolderId() !== null) {
      const result = await agent.createTask(ctx.getSelectedFolderId(), text, options);
      if (!result.ok) {
        // The new task was refused: no empty task is created, the message
        // stays in the box and the reason is shown.
        ctx.setNoticeError(result.reason);
        ctx.render();
        return;
      }
      els.input.value = '';
      autoResize();
      clearImages(attached);
      ctx.setTaskId(result.taskId);
      ctx.setOpenTaskData({ ok: true, task: { id: result.taskId, folderId: ctx.getSelectedFolderId(), data: { messages: [] } }, changes: [] });
      conversation.showTask(result.taskId);
      if (result.queued) {
        await showInLine(result.taskId);
        return;
      }
      seedMessages([{ role: 'user', content }], result.taskId, true);
    } else {
      // No folder is selected, so there is nowhere for the task to work. The
      // message stays in the box and the reason is shown.
      ctx.setNoticeError('Pick a folder first. The agent works only in folders you allow.');
    }
    ctx.render();
  }

  // A message that came back (rewind-view.js), in front of what stands in the box.
  function put(text, pictures = []) {
    const draft = els.input.value.trim();
    els.input.value = draft === '' ? text : `${text}\n\n${draft}`;
    images = [...new Set([...pictures, ...images])].slice(0, MAX_IMAGES);
    renderAttachments();
    autoResize();
    els.input.focus();
  }

  // Sends an edited message; what stands in the box stays there. When it is
  // refused, the box holds the message, so it is not lost.
  async function sendInstead(text, pictures = []) {
    const draft = { text: els.input.value, images };
    els.input.value = text;
    images = [...pictures];
    await submit();
    if (els.input.value.trim() !== '') return;
    els.input.value = draft.text;
    images = draft.images;
    renderAttachments();
    autoResize();
  }

  const currentMode = () => {
    return composerMode({
      running: ctx.isRunning(),
      written: els.input.value.trim() !== '',
      waitingApproval: ctx.getState().approvals.some((a) => a.taskId === ctx.getSelectedTaskId()),
      emptyVisible: ctx.getSelectedTaskId() === null && ctx.getSelectedFolderId() === null,
    });
  };

  function renderComposer() {
    const mode = currentMode();
    const running = ctx.isRunning();
    if (mode.mode !== shownMode) {
      shownMode = mode.mode;
      els.sendBtn.textContent = '';
      els.sendBtn.append(icon(mode.mode === 'stop' ? 'stop' : 'send', 16));
    }
    els.sendBtn.classList.toggle('stop', mode.mode === 'stop');
    els.sendBtn.classList.toggle('send-ink', mode.mode === 'send' && mode.ink);
    els.sendBtn.classList.toggle('stop-ink', mode.mode === 'stop' && mode.ink);
    els.sendBtn.setAttribute('aria-label', mode.mode === 'stop' ? 'Stop' : 'Send');
    els.sendBtn.title = mode.mode === 'stop' ? 'Stop' : 'Send';
    const hint = commandHint(els.input.value) || (running ? 'Write to Qwen while he works · Esc stops him' : 'Enter sends · Shift+Enter adds a line · Esc stops');
    if (els.hint.textContent !== hint) els.hint.textContent = hint;
    const ready = ctx.getSelectedTaskId() !== null || ctx.getSelectedFolderId() !== null;
    els.input.placeholder = running ? 'Add something for Qwen…' : ready ? 'Describe the task…' : 'Pick a folder to begin';
  }

  return { submit, put, sendInstead, mode: () => currentMode().mode, renderComposer, autoResize, renderAttachments, restoreImages };
}
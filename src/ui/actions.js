// actions.js — the actions the cards and the window call: an approval
// decision, undo, undo all, stop, resume, removing a folder, and the change
// list refresh that follows the first four. The state stays in app.js; the
// actions read and change it only through the context.

export function createActions({ agent, els, manager, ctx, refreshState }) {
  async function refreshChanges() {
    const taskId = ctx.getSelectedTaskId();
    if (taskId === null) return;
    const loaded = await agent.openTask(taskId, { light: true });
    // Another task may have been opened meanwhile.
    if (loaded.ok && ctx.getSelectedTaskId() === taskId) {
      ctx.setOpenTaskData(loaded);
      manager.activeEntry().store.setChanges(loaded.changes);
      const seen = ctx.getSeenChangeIds();
      for (const change of loaded.changes) {
        if (!seen.has(change.id)) {
          seen.add(change.id);
          ctx.setChangesOpen(true);
        }
      }
    }
  }

  async function decideApproval(approvalId, decision) {
    const result = await agent.decide(approvalId, decision);
    // A failed decision (for example "Accept all" that could not be saved)
    // leaves the approval waiting; the reason is shown above the conversation.
    if (!result.ok) ctx.setNoticeError(result.reason);
    await refreshChanges();
    ctx.render();
  }

  async function undoChange(id) {
    const result = await agent.undoChange(id);
    // Undo refuses when the file was edited after the agent saved it; the
    // reason says why instead of overwriting that work.
    if (!result.ok) ctx.setNoticeError(result.reason);
    await refreshChanges();
    ctx.render();
  }

  async function undoTaskAll(taskId) {
    const result = await agent.undoTask(taskId);
    if (!result.ok) {
      ctx.setNoticeError(result.reason);
    } else if (Array.isArray(result.failed) && result.failed.length > 0) {
      const parts = result.failed.map((f) => `${f.path}: ${f.reason}`);
      ctx.setNoticeError(`Could not undo everything. ${parts.join(' ')}`);
    }
    await refreshChanges();
    ctx.render();
  }

  async function stopTask() {
    const taskId = ctx.getSelectedTaskId();
    if (taskId === null) return;
    const result = await agent.stop(taskId);
    if (!result.ok) ctx.setNoticeError(result.reason);
    ctx.render();
    // "Stopped." points at the message box: the person writes the next message.
    // A stop that failed (the task was already over) shows the reason instead
    // and leaves the focus where it was.
    if (result.ok) els.input.focus();
  }

  async function resumeTask() {
    const taskId = ctx.getSelectedTaskId();
    if (taskId === null) return;
    ctx.setNoticeError(null);
    const result = await agent.resume(taskId);
    if (!result.ok) ctx.setNoticeError(result.reason);
    ctx.render();
  }

  // The tasks in line: start the first one, take the open one out, or make it next.
  async function line(step) {
    const taskId = ctx.getSelectedTaskId();
    const result = step === 'start' ? await agent.startLine() : step === 'front' ? await agent.frontOfLine(taskId) : await agent.leaveLine(taskId);
    if (!result.ok) ctx.setNoticeError(result.reason);
    if (result.left) {
      const loaded = await agent.openTask(taskId);
      if (loaded.ok) manager.seedActive(loaded.task, loaded.changes);
    }
    await refreshState();
  }

  // A folder that vanished from disk is removed from the list; the files on the
  // drive are never touched.
  async function removeFolderAction(id) {
    const result = await agent.removeFolder(id);
    if (!result.ok) ctx.setNoticeError(result.reason);
    await refreshState();
  }

  return { decideApproval, refreshChanges, undoChange, undoTaskAll, stopTask, resumeTask, line, removeFolderAction };
}
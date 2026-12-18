// task-extras.js — the web and computer tools a run gets, from the extensions
// whose switch is on. Each extension is
// { enabled(prefs), definitions(prefs), rule(prefs), tools({ task, folder, prefs, askPerson }) },
// and tools() returns a Map of tool name to handler({ callId, args, signal, emit, taskId }).

export function collectExtras({ extensions = [], prefs = {}, task, folder, approvals }) {
  const active = extensions.filter((ext) => {
    try {
      return Boolean(ext && typeof ext.enabled === 'function' && ext.enabled(prefs));
    } catch {
      return false;
    }
  });
  const rules = active.map((ext) => (typeof ext.rule === 'function' ? ext.rule(prefs) : ''));
  const definitions = active.flatMap((ext) => (typeof ext.definitions === 'function' ? ext.definitions(prefs) : []));
  const tools = new Map();
  for (const ext of active) {
    if (typeof ext.tools !== 'function') continue;
    const made = ext.tools({
      task,
      folder,
      prefs,
      askPerson: (request) => approvals.askPerson(task.id, request),
    });
    for (const [name, handler] of made) tools.set(name, handler);
  }
  return { rules, definitions, tools };
}

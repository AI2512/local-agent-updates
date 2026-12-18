// remote-agent.js — window.agent for the phone. The PC window's own code
// (/ui/app.js) runs unchanged on top of it: every action is a POST to
// /api/call with this phone's token, and events arrive over /api/events.
// The token comes from the Nekuro app (window.LocalAgentNative), which
// hands it out only on the PC address it has checked.

(function () {
  'use strict';

  const native = window.LocalAgentNative;
  const token = () => {
    try {
      return native && native.getToken ? String(native.getToken() || '') : '';
    } catch (err) {
      return '';
    }
  };

  function banner(text) {
    const el = document.getElementById('phone-banner');
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
  }

  function unpaired() {
    banner('This phone is not paired with the PC any more. Pair it again from the PC.');
    if (native && native.openStart) setTimeout(() => native.openStart(), 2500);
  }

  // In the PC window the answer to send (and createTask, resume) always comes
  // before the run's first events. Over the network the events can overtake
  // the answer, and the window's code would drop them; they wait here until
  // the answer has been handled.
  const STARTS_RUN = new Set(['createTask', 'send', 'resume']);
  let starting = 0;
  const held = [];

  function deliver(event) {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch (err) {
        // One broken listener must not stop the others.
      }
    }
  }

  function release() {
    if (starting > 0) return;
    const events = held.splice(0);
    for (const event of events) deliver(event);
  }

  async function call(action, ...args) {
    if (!STARTS_RUN.has(action)) return request(action, args);
    starting += 1;
    try {
      return await request(action, args);
    } finally {
      starting -= 1;
      // After the caller's own continuation has run.
      setTimeout(release, 0);
    }
  }

  async function request(action, args) {
    let res;
    try {
      res = await fetch('/api/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ action, args }),
        cache: 'no-store',
      });
    } catch (err) {
      banner('No connection to your PC. Trying again…');
      return { ok: false, reason: 'No connection to your PC.' };
    }
    if (res.status === 401) unpaired();
    try {
      return await res.json();
    } catch (err) {
      return { ok: false, reason: `The PC answered ${res.status}.` };
    }
  }

  const listeners = new Set();
  let socket = null;
  let wait = 1000;
  let wasDown = false;

  function connect() {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/events`;
    const ws = new WebSocket(url);
    socket = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: token() }));
    ws.onmessage = (e) => {
      let msg = null;
      try {
        msg = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      if (msg.type === 'welcome') {
        wait = 1000;
        banner('');
        // Events may have been missed while the connection was down: start fresh.
        if (wasDown) location.reload();
        return;
      }
      if (msg.type === 'refused') {
        unpaired();
        return;
      }
      if (msg.type === 'event') {
        if (starting > 0 || held.length > 0) held.push(msg.event);
        else deliver(msg.event);
      }
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      wasDown = true;
      banner('Reconnecting to your PC…');
      setTimeout(connect, wait);
      wait = Math.min(wait * 2, 15000);
    };
  }

  const pcOnly = async () => ({ ok: false, reason: 'Do this on the PC.' });

  window.agent = {
    getState: async () => {
      const state = await call('getState');
      if (!state || !Array.isArray(state.folders)) throw new Error((state && state.reason) || 'The PC did not send its state.');
      return state;
    },
    pickFolder: async () => null,
    addFolder: pcOnly,
    updateFolder: pcOnly,
    removeFolder: pcOnly,
    createTask: (folderId, text, options) => call('createTask', folderId, text, options),
    openTask: (id, options) => (options === undefined ? call('openTask', id) : call('openTask', id, options)),
    searchTasks: (words) => call('searchTasks', words),
    removeTask: (id) => call('removeTask', id),
    renameTask: (id, title) => call('renameTask', id, title),
    send: (taskId, text, options) => call('send', taskId, text, options),
    setEffort: (taskId, effort) => call('setEffort', taskId, effort),
    resume: (taskId) => call('resume', taskId),
    stop: (taskId) => call('stop', taskId),
    rewind: (taskId, n, options) => call('rewind', taskId, n, options),
    leaveLine: (taskId) => call('leaveLine', taskId),
    frontOfLine: (taskId) => call('frontOfLine', taskId),
    startLine: () => call('startLine'),
    decide: (approvalId, decision) => call('decide', approvalId, decision),
    undoChange: (id) => call('undoChange', id),
    undoTask: (taskId) => call('undoTask', taskId),
    startModel: () => call('startModel'),
    setPreferences: pcOnly,
    extensionInfo: pcOnly,
    onEvent: (callback) => {
      listeners.add(callback);
      if (!socket) connect();
      return () => listeners.delete(callback);
    },
  };

  if (!token()) banner('Open this page in the Nekuro app on your phone.');
})();

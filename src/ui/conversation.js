// conversation.js — the event-to-state logic of the conversation, without DOM.
//
// createConversation({ now }) is a store the window feeds with every event the
// controller emits and renders from snapshot(). It turns the raw events into
// the items the conversation shows:
//   user      the person's message
//   agent     the answer: text plus the thinking that came before it
//   tool      one tool call: verb and object, output, running or done
//   approval  a card waiting for the person's answer
// Consecutive finished read_file calls become one tool-group, because several
// reads in a row are one thing: "Read 3 files".
//
// Events that arrive after a task ended — the stream that was already on its
// way when Stop was pressed — are ignored until the next task starts, so a
// late token cannot reopen a stopped conversation.
//
// loadTask(task, changes) seeds the store from a saved task, so a restart
// shows the whole conversation again. toolLabel(name, args, item) is the
// compact line of a tool call; it lives in tool-label.js and is re-exported
// here, because the view and the tests import it from this module.

import { toolLabel, parseArgs } from './tool-label.js';
import { savedItems } from './saved-items.js';

const MEMORY_LIMIT = 65536;

export { toolLabel };

export function createConversation({ now = () => Date.now() } = {}) {
  let items = [];
  // What the person wrote and Qwen has not read yet: { id, text, images }. It stands
  // at the end until he does. "line-…" ids belong to a task that waits in line.
  let waiting = [];
  let plan = null;
  let running = false;
  let ended = false;
  let reviewing = false;
  // The id of the item that was last when the review started: the quiet line
  // "Reviewing the changes" sits right after it, between that message and the
  // answer that follows.
  let reviewAfter = null;
  let memory = { used: null, shortened: false, limit: MEMORY_LIMIT };
  let changes = [];
  let lastEnd = null;
  let seq = 0;
  // Bumped on every loadTask. The ids restart with the sequence, so the view
  // uses the epoch to tell a reseeded conversation from the one it rendered
  // before and drops the elements it built for the old items.
  let epoch = 0;

  function nextId(prefix) {
    seq += 1;
    return `${prefix}-${seq}`;
  }

  function findTool(callId) {
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (item.kind === 'tool' && item.callId === callId) return item;
    }
    return null;
  }

  // The agent item that streaming text appends to, or null when the last
  // answer is closed and a new one must start.
  function openAgent() {
    const last = items[items.length - 1];
    if (last && last.kind === 'agent' && last.streaming) return last;
    const item = {
      id: nextId('agent'),
      kind: 'agent',
      text: '',
      thinking: '',
      thinkingStartedAt: null,
      thinkingEndedAt: null,
      thinkingDone: true,
      streaming: true,
      rev: 0,
    };
    items.push(item);
    return item;
  }

  // Ends the thinking of one agent item and remembers when, so the finished
  // line can still say how long it thought.
  function stopThinking(item) {
    item.thinkingDone = true;
    if (item.thinkingStartedAt !== null && item.thinkingEndedAt === null) {
      item.thinkingEndedAt = now();
    }
  }

  // Whether a command waits for the person or runs.
  function setApproval(callId, waits) {
    const tool = findTool(callId);
    if (!tool || tool.waiting === waits) return;
    tool.waiting = waits;
    tool.rev++;
  }

  function closeOpen() {
    for (const item of items) {
      if (item.kind === 'agent') {
        item.streaming = false;
        stopThinking(item);
      }
      if (item.kind === 'tool' && item.status === 'running') item.status = 'done';
    }
  }

  // A waiting message takes its place in the conversation.
  function read(id) {
    const message = waiting.find((m) => m.id === id);
    if (!message) return;
    waiting = waiting.filter((m) => m !== message);
    items.push({ id: `user-waiting-${id}`, kind: 'user', text: message.text, images: message.images || [], rev: 1 });
  }

  function setWaiting(list) {
    waiting = Array.isArray(list) ? list : [];
  }

  function apply(event) {
    if (!event || typeof event.type !== 'string') return;
    switch (event.type) {
      case 'task-start':
        running = true;
        ended = false;
        reviewing = false;
        reviewAfter = null;
        lastEnd = null;
        // The task was in line: its first message is what he starts with, the others come again.
        if (waiting.some((m) => m.id === 'line-0')) read('line-0');
        waiting = waiting.filter((m) => !m.id.startsWith('line-'));
        break;
      case 'message-waiting':
        if (event.message && !waiting.some((m) => m.id === event.message.id)) waiting.push(event.message);
        break;
      case 'message-read':
        read(event.id);
        break;
      case 'task-end':
        running = false;
        ended = true;
        reviewing = false;
        reviewAfter = null;
        lastEnd = { reason: event.reason, detail: event.detail, connectionLost: event.connectionLost === true };
        closeOpen();
        break;
      case 'thinking': {
        if (ended) break;
        const item = openAgent();
        if (item.thinkingStartedAt === null) item.thinkingStartedAt = now();
        item.thinkingDone = false;
        item.thinkingEndedAt = null;
        item.thinking += typeof event.text === 'string' ? event.text : '';
        item.rev++;
        break;
      }
      case 'text': {
        if (ended) break;
        const item = openAgent();
        stopThinking(item); // the first word of the answer ends the thinking
        item.text += typeof event.text === 'string' ? event.text : '';
        item.rev++;
        break;
      }
      case 'turn-end': {
        // Only closes the answer that is still streaming. A turn that ended
        // with tool calls has no answer of its own, and creating an empty one
        // here would leave a blank gap in the conversation.
        const last = items[items.length - 1];
        if (last && last.kind === 'agent' && last.streaming) {
          last.streaming = false;
          stopThinking(last);
          last.rev++;
        }
        break;
      }
      case 'tool-start': {
        if (ended) break;
        const last = items[items.length - 1];
        if (last && last.kind === 'agent') {
          last.streaming = false;
          stopThinking(last);
          last.rev++;
        }
        items.push({
          id: `tool-${event.callId}`,
          kind: 'tool',
          callId: event.callId,
          name: event.name,
          args: parseArgs(event.args),
          status: 'running',
          output: '',
          rev: 0,
        });
        break;
      }
      case 'tool-output': {
        if (ended) break;
        const item = findTool(event.callId);
        if (item) {
          item.output += typeof event.text === 'string' ? event.text : '';
          item.rev++;
        }
        break;
      }
      case 'tool-end': {
        if (ended) break;
        const item = findTool(event.callId);
        if (item) {
          item.status = event.failed === true ? 'failed' : 'done';
          if (item.output === '' && typeof event.text === 'string') item.output = event.text;
          item.rev++;
        }
        break;
      }
      case 'plan':
        plan = Array.isArray(event.steps) ? event.steps : null;
        break;
      case 'context':
        memory = {
          used: typeof event.used === 'number' ? event.used : memory.used,
          shortened: event.shortened === true,
          limit: typeof event.limit === 'number' && event.limit > 0 ? event.limit : memory.limit,
        };
        break;
      case 'review':
        reviewing = true;
        reviewAfter = items.length > 0 ? items[items.length - 1].id : null;
        break;
      case 'approval': {
        if (ended) break;
        setApproval(event.callId, true);
        items.push({
          id: `approval-${event.approvalId}`,
          kind: 'approval',
          approvalId: event.approvalId,
          callId: event.callId,
          request: event.request || { kind: event.kind, command: event.command, why: event.why, change: event.change },
        });
        break;
      }
      case 'approval-done': {
        setApproval(event.callId, false);
        items = items.filter((item) => !(item.kind === 'approval' && item.callId === event.callId));
        break;
      }
      case 'approval-decided': {
        const card = items.find((item) => item.kind === 'approval' && item.approvalId === event.approvalId);
        if (card) setApproval(card.callId, false);
        items = items.filter((item) => item !== card);
        break;
      }
      default:
        break;
    }
  }

  // Seeds the store from a saved task.
  function loadTask(task, taskChanges) {
    items = [];
    plan = null;
    running = false;
    ended = false;
    reviewing = false;
    reviewAfter = null;
    lastEnd = null;
    epoch += 1;
    // The saved context keeps { ratio, summary }; it has no token count, but a
    // summary means the conversation was shortened, and that stays true after
    // a restart until the next "context" event replaces it.
    const saved = task && task.data && typeof task.data.context === 'object' && task.data.context !== null ? task.data.context : null;
    memory = { used: null, shortened: !!(saved && saved.summary), limit: MEMORY_LIMIT };
    changes = Array.isArray(taskChanges) ? taskChanges : [];
    items = savedItems(task && task.data ? task.data.messages : null, nextId);
    waiting = [];
  }

  function setChanges(list) {
    changes = Array.isArray(list) ? list : [];
  }

  // The view entries: two or more finished reads in a row become one group;
  // a single read stays a plain tool item.
  function snapshot() {
    const view = [];
    let group = null;
    for (const item of items) {
      // An agent item with neither text nor thinking is a leftover of a turn
      // that ended with tool calls; it is never shown.
      if (item.kind === 'agent' && item.text === '' && item.thinking === '') continue;
      if (item.kind === 'tool' && item.name === 'read_file' && item.status === 'done') {
        if (group) {
          group.items.push(item);
        } else {
          group = { id: `group-${item.id}`, kind: 'tool-group', items: [item], rev: 0 };
        }
        // The rev covers every member, not just the largest one: a member that
        // joins or grows changes the group's rev, so the view rebuilds the
        // group line and its details even when the new member's own rev is
        // smaller than the first member's.
        group.rev = group.items.reduce((sum, member) => sum + member.rev + 1, 0);
        continue;
      }
      if (group) {
        if (group.items.length === 1) view.push(group.items[0]);
        else view.push(group);
        group = null;
      }
      view.push(item);
    }
    if (group) {
      if (group.items.length === 1) view.push(group.items[0]);
      else view.push(group);
    }
    for (const m of waiting) {
      view.push({ id: `user-waiting-${m.id}`, kind: 'user', text: m.text, images: m.images || [], rev: 0, note: m.id.startsWith('line-') ? 'Waits in line' : 'He reads this after the step he is on' });
    }
    return {
      items: view,
      epoch,
      plan,
      running,
      ended,
      reviewing,
      reviewAfter,
      memory,
      changes,
      lastEnd,
      memoryPercent: memory.used === null || !memory.limit ? null
        : Math.min(100, Math.round((memory.used / memory.limit) * 100)),
    };
  }

  return { apply, loadTask, setWaiting, setChanges, snapshot };
}
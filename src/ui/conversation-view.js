// conversation-view.js — the DOM of the conversation.
//
// createConversationView(container, { onDecide }) renders the snapshot of the
// conversation store. An answer and a tool line keep their element for their
// whole life and only their new part is drawn, so a growing text never loses a
// selection, a scroll position or a running animation. The thinking line ticks
// once a second while thinking is active. Tool lines and the thinking line open
// on click; the open state lives here, not in the store. Long thinking and
// output are put on the page only while they are open.
//
// An item that arrives while the conversation is on screen gets the class
// "enter" (motion.css); a conversation that is opened appears as a whole.
// The approval cards are built in approval-card.js.

import { icon } from './assets/icons.js';
import { buildUserMessage } from './user-message.js';
import { renderMarkdown } from './markdown-view.js';
import { buildApproval } from './approval-card.js';
import { toolLabel } from './conversation.js';
import { foldAway, play } from './motion.js';

const TOOL_ICONS = {
  list_files: 'folder', find_files: 'search', view_image: 'file', search_text: 'search', read_file: 'file', edit_file: 'edit',
  write_file: 'file', delete_file: 'delete', check_syntax: 'check',
  run_command: 'command', update_plan: 'plan', web_search: 'search', browser_open: 'web', browser_read: 'web', browser_click: 'mouse',
  browser_type: 'edit', browser_scroll: 'web', browser_back: 'web', browser_screenshot: 'web',
};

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

// The message before this one. A decided card that folds away and the review line
// stand between messages without being one. They must not count: a message that
// seems to be in the wrong place is put on the page again at every redraw, and
// its arrival is played again each time, so it flickers.
function before(node) {
  let prev = node.previousSibling;
  while (prev && prev.classList && ['leaving', 'review-line', 'older'].some((c) => prev.classList.contains(c))) prev = prev.previousSibling;
  return prev;
}

// Lets a new message arrive, once: moved later, it does not arrive again.
function arrive(node) {
  node.classList.add('enter');
  node.addEventListener('animationend', (event) => {
    if (event.target === node) node.classList.remove('enter');
  });
}

// Shows a text that mostly grows at its end: only the new part is added.
function grow(node, shown, text) {
  if (text === shown) return text;
  if (shown !== '' && text.startsWith(shown)) node.append(document.createTextNode(text.slice(shown.length)));
  else node.textContent = text;
  return text;
}

export function createConversationView(container, { onDecide, onOlder = () => {}, rewind = null } = {}) {
  const nodes = new Map();
  const open = new Set();
  let tick = null;
  let lastSnapshot = null;
  let lastEpoch = 0;
  let lastStore = null;
  let reviewNode = null;
  let olderNode = null; // "Show earlier messages", while some are hidden (older.js)
  let lastHidden = 0;

  // A line that opens and closes a part below it. fill() puts the content on
  // the page when it opens.
  function opens(line, body, id, fill = () => {}) {
    const show = () => {
      const isOpen = open.has(id);
      if (isOpen) fill();
      body.hidden = !isOpen;
      line.setAttribute('aria-expanded', String(isOpen));
    };
    line.addEventListener('click', () => {
      if (open.has(id)) open.delete(id);
      else open.add(id);
      show();
    });
    show();
  }

  // ---------------------------------------------------------------- items

  function buildAgent(first, now) {
    const root = el('div', 'msg-agent');
    const body = el('div', 'msg-agent-body');
    root.append(body);
    let item = first;
    let shownText = null;
    let thinking = null; // { box, label, body, shown }

    function fillThinking() {
      const atEnd = thinking.body.scrollHeight - thinking.body.scrollTop - thinking.body.clientHeight < 24;
      thinking.shown = grow(thinking.body, thinking.shown, item.thinking);
      if (atEnd && !item.thinkingDone) thinking.body.scrollTop = thinking.body.scrollHeight;
    }

    function addThinking() {
      const box = el('div', 'thinking');
      const toggle = button('thinking-toggle');
      const label = el('span', null);
      toggle.append(icon('down', 16), label);
      thinking = { box, label, body: el('div', 'thinking-body'), shown: '' };
      box.append(toggle, thinking.body);
      root.insertBefore(box, body);
      opens(toggle, thinking.body, item.id, fillThinking);
    }

    function tickThinking(time) {
      if (thinking === null) return;
      const timed = item.thinkingStartedAt !== null;
      const end = item.thinkingDone ? item.thinkingEndedAt : time;
      const seconds = timed && end !== null ? Math.max(1, Math.round((end - item.thinkingStartedAt) / 1000)) : null;
      const text = !item.thinkingDone ? `Thinking, ${seconds} s` : seconds !== null ? `Thought for ${seconds} s` : 'Thought';
      if (thinking.label.textContent !== text) thinking.label.textContent = text;
    }

    function update(next, time) {
      item = next;
      if (item.thinking && thinking === null) addThinking();
      if (thinking !== null && open.has(item.id)) fillThinking();
      tickThinking(time);
      if (item.text !== shownText) {
        shownText = item.text;
        renderMarkdown(body, item.text);
      }
    }
    update(first, now);
    return { root, update, tick: tickThinking };
  }

  function buildTool(first) {
    const root = el('div', 'tool');
    const line = button('tool-line');
    const label = el('span', 'tool-label');
    line.append(icon(TOOL_ICONS[first.name] || 'file', 16), label);
    const details = el('div', 'tool-details');
    root.append(line, details);
    let item = first;
    let failed = null;
    let output = null;
    let shown = '';

    function fill() {
      if (details.childNodes.length === 0) details.append(el('div', 'tool-args', JSON.stringify(item.args, null, 2)));
      if (item.output === '') return;
      if (output === null) {
        output = el('pre', 'tool-output');
        details.append(output);
      }
      shown = grow(output, shown, item.output);
    }

    function update(next) {
      item = next;
      const text = toolLabel(item.name, item.args, item);
      if (label.textContent !== text) label.textContent = text;
      root.classList.toggle('tool-running', item.status === 'running');
      if (item.status === 'failed' && failed === null) {
        failed = el('span', 'tool-state tool-state-failed', 'failed');
        line.append(failed);
      }
      if (open.has(item.id)) fill();
    }
    update(first);
    opens(line, details, first.id, fill);
    return { root, update };
  }

  function buildGroup(group) {
    const root = el('div', 'tool');
    const line = button('tool-line');
    line.append(icon('file', 16));
    line.append(el('span', 'tool-label', `Read ${group.items.length} files`));
    const details = el('div', 'tool-details');
    for (const item of group.items) {
      details.append(el('div', 'tool-args', toolLabel(item.name, item.args, item)));
    }
    opens(line, details, group.id);
    root.append(line, details);
    return root;
  }

  // ---------------------------------------------------------------- render

  function build(item, now) {
    if (item.kind === 'user') return { root: buildUserMessage(item, rewind) };
    if (item.kind === 'agent') return buildAgent(item, now);
    if (item.kind === 'tool') return buildTool(item);
    if (item.kind === 'tool-group') return { root: buildGroup(item) };
    if (item.kind === 'approval') return { root: buildApproval(item, onDecide) };
    return { root: el('div') };
  }

  function render(snapshot, now) {
    lastSnapshot = snapshot;
    // A reseeded conversation (loadTask) restarts the ids, so the elements
    // built for the old items would be reused for the wrong ones. The store
    // id changes when another task's conversation is shown, and its items
    // start at the same ids as this one.
    const reopened = snapshot.storeId !== lastStore || snapshot.epoch !== lastEpoch;
    // A message just sent reseeds the conversation; that message is new too.
    const sent = reopened && snapshot.running ? snapshot.items[snapshot.items.length - 1] : null;
    if (reopened) {
      if (lastStore !== null && snapshot.storeId !== lastStore) play(container, 'swap');
      lastStore = snapshot.storeId;
      lastEpoch = snapshot.epoch;
      for (const entry of nodes.values()) entry.el.remove();
      nodes.clear();
      open.clear();
    }
    const hidden = snapshot.hidden || 0;
    const revealing = hidden < lastHidden; // earlier messages were there all along
    lastHidden = hidden;
    if (hidden > 0 && olderNode === null) {
      olderNode = button('btn ghost older', 'Show earlier messages');
      olderNode.addEventListener('click', onOlder);
    }
    if (hidden > 0 && container.firstChild !== olderNode) container.insertBefore(olderNode, container.firstChild);
    else if (hidden === 0 && olderNode !== null) olderNode.remove();
    // The quiet line while the agent reviews its own work before finishing.
    if (snapshot.reviewing === true) {
      if (reviewNode === null) reviewNode = el('div', 'review-line', 'Reviewing the changes');
      if (reviewNode.parentNode !== container) container.append(reviewNode);
    } else if (reviewNode !== null) {
      reviewNode.remove();
      reviewNode = null;
    }
    const seen = new Set();
    let thinkingActive = false;
    for (const item of snapshot.items) {
      seen.add(item.id);
      let entry = nodes.get(item.id);
      if (entry && entry.update && entry.rev !== item.rev) {
        entry.update(item, now);
        entry.rev = item.rev;
      } else if (!entry || entry.rev !== item.rev) {
        const { root, update, tick: tickItem } = build(item, now);
        if (entry) entry.el.replaceWith(root);
        // A group replaces tool lines that were already there, so it stays still.
        else if (item.kind !== 'tool-group' && !revealing && (!reopened || (item === sent && item.kind === 'user'))) arrive(root);
        entry = { el: root, rev: item.rev, update, tick: tickItem };
        nodes.set(item.id, entry);
      } else if (entry.tick) {
        entry.tick(now);
      }
      if (item.kind === 'agent' && item.thinking && !item.thinkingDone && snapshot.running) {
        thinkingActive = true;
      }
      if (entry.el.parentNode !== container) container.append(entry.el);
    }
    for (const [id, entry] of nodes) {
      if (seen.has(id)) continue;
      if (id.startsWith('approval-')) foldAway(entry.el);
      else entry.el.remove();
      nodes.delete(id);
    }
    // The container must hold the items in snapshot order: a reused element
    // can sit where an older item left it, so every element is moved to its
    // place when it is not already there.
    let prev = null;
    let reviewAnchor = null;
    for (const item of snapshot.items) {
      const entry = nodes.get(item.id);
      if (!entry) continue;
      const node = entry.el;
      if (prev === null) {
        if (before(node) !== null) container.insertBefore(node, hidden > 0 ? olderNode.nextSibling : container.firstChild);
      } else if (node.parentNode !== container || before(node) !== prev) {
        prev.after(node);
      }
      prev = node;
      if (snapshot.reviewAfter === item.id) reviewAnchor = node;
    }
    // The quiet review line sits right after the message that was last when
    // the review started, so it stays between that message and the answer
    // that follows instead of drifting to the end of the conversation.
    if (reviewNode !== null && reviewNode.parentNode === container && reviewAnchor !== null
      && reviewNode.previousSibling !== reviewAnchor) {
      reviewAnchor.after(reviewNode);
    }
    if (thinkingActive && tick === null) {
      tick = setInterval(() => render(lastSnapshot, Date.now()), 1000);
    } else if (!thinkingActive && tick !== null) {
      clearInterval(tick);
      tick = null;
    }
  }

  return { render, nodeOf: (id) => (nodes.has(id) ? nodes.get(id).el : null) };
}
// home-view.js — the home screen: what is there while no task is open. Nekuro with a few
// ways to begin, the latest tasks, the to-do list, and the numbers (days, tokens and what
// they would have cost).
//
// render() runs at every redraw of the window, so each part keeps the key of what it shows
// and is drawn again only when that changed. The numbers and to-dos come from the PC
// (agent.home); on the phone, which has no agent.home, those two parts are left out.

import { icon } from './assets/icons.js';
import { createCharacter } from './character.js';
import { isMatrix } from './theme.js';
import {
  LOOK_INTO, PRICES, STARTERS, costOf, dayText, greeting, heroText, longDayText, moneyText, streakText, tokenText, whenText,
} from './home-text.js';

const RECENT = 5;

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

function iconButton(name, label, onClick) {
  const node = button('icon-btn');
  node.append(icon(name, 16));
  node.title = label;
  node.setAttribute('aria-label', label);
  node.addEventListener('click', onClick);
  return node;
}

// The part is drawn when its key is new. -> whether it was.
function changed(part, key) {
  const text = JSON.stringify(key);
  if (part.key === text) return false;
  part.key = text;
  return true;
}

export function createHome({ container, scroll, agent, onAddFolder, onOpenTask, onStart }) {
  const onPc = typeof agent.home === 'function';
  const root = el('div', 'home');
  const qwen = createCharacter(100);
  const hero = { node: el('section', 'home-hero') };
  const recent = { node: el('section', 'home-part') };
  const todo = { node: el('section', 'home-part') };
  const numbers = { node: el('section', 'home-part home-numbers') };
  const words = el('div', 'home-words');
  hero.node.append(qwen.node, words);
  const columns = el('div', 'home-columns');
  columns.append(recent.node, ...(onPc ? [todo.node] : []));
  root.append(hero.node, columns, ...(onPc ? [numbers.node] : []));

  let data = null; // { usage, todos }
  let asking = false;
  let error = null;

  // ---------------------------------------------------------------- the top

  function renderHero(folder, folders) {
    const title = greeting(new Date().getHours());
    const text = heroText(folder, folders);
    const starters = isMatrix() ? [LOOK_INTO, ...STARTERS] : STARTERS;
    if (!changed(hero, [title, text, starters.length])) return;
    words.textContent = '';
    const line = el('p', 'home-line', text.line);
    if (text.name) line.append(el('strong', null, text.name), '?');
    words.append(el('h1', 'home-title', title), line);
    if (text.add) {
      const add = button('btn primary', 'Add folder');
      add.append(icon('add', 16));
      add.addEventListener('click', onAddFolder);
      words.append(add);
    }
    if (text.starters) {
      const row = el('div', 'home-starters');
      for (const starter of starters) {
        const start = button('btn tonal', starter.label);
        start.addEventListener('click', () => onStart(starter.text));
        row.append(start);
      }
      words.append(row);
    }
  }

  // ---------------------------------------------------------------- latest tasks

  function renderRecent(state) {
    const tasks = state.tasks.slice(0, RECENT).map((task) => {
      const folder = state.folders.find((f) => f.id === task.folderId);
      const works = state.running.includes(task.id);
      return { id: task.id, title: task.title, mark: works ? 'running' : task.status, about: [folder && state.folders.length > 1 ? folder.name : '', works ? 'working now' : whenText(task.updatedAt)].filter(Boolean).join(' · ') };
    });
    if (!changed(recent, tasks)) return;
    recent.node.textContent = '';
    recent.node.append(el('h2', 'home-heading', 'Pick up where you left off'));
    if (tasks.length === 0) recent.node.append(el('p', 'home-none', 'Your tasks will be here.'));
    for (const task of tasks) {
      const row = button('home-row home-task');
      const name = el('span', 'home-task-name', task.title);
      name.title = task.title;
      row.append(el('span', `side-task-dot ${['running', 'done', 'error'].includes(task.mark) ? task.mark : ''}`), name, el('span', 'home-about', task.about));
      row.addEventListener('click', () => onOpenTask(task.id));
      recent.node.append(row);
    }
  }

  // ---------------------------------------------------------------- to-dos

  const input = el('input', 'home-input');
  input.type = 'text';
  input.maxLength = 300;
  input.placeholder = 'Add a to-do';
  input.setAttribute('aria-label', 'Add a to-do');
  const form = el('form', 'home-add');
  const addButton = iconButton('add', 'Add', () => {});
  addButton.type = 'submit';
  form.append(input, addButton);
  const list = el('ul', 'home-todos');
  const problem = el('p', 'home-problem');
  problem.hidden = true;
  const clear = button('btn ghost home-clear', 'Clear done');
  clear.addEventListener('click', () => change('clearDone', {}));
  const todoHead = el('div', 'home-head');
  todoHead.append(el('h2', 'home-heading', 'To do'), clear);
  todo.node.append(todoHead, form, list, problem);

  async function change(step, options) {
    const result = await agent.home(step, options).catch(() => ({ ok: false, reason: 'The to-do list could not be changed.' }));
    error = result.ok ? null : result.reason;
    if (result.ok && data !== null) data.todos = result.todos;
    renderTodos();
    return result.ok;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value;
    if (text.trim() === '') return;
    input.value = '';
    // What was typed is never lost.
    if (!(await change('addTodo', { text })) && input.value === '') input.value = text;
  });

  function todoRow(item) {
    const row = el('li', `home-row home-todo${item.done ? ' done' : ''}`);
    const label = el('label');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = item.done;
    box.addEventListener('change', () => change('checkTodo', { id: item.id, done: box.checked }));
    label.append(box, el('span', null, item.text));
    row.append(label);
    if (!item.done) row.append(iconButton('send', 'Give it to Nekuro', () => onStart(item.text)));
    row.append(iconButton('close', 'Remove', () => change('removeTodo', { id: item.id })));
    return row;
  }

  function renderTodos() {
    const todos = data === null ? [] : data.todos;
    if (!changed(todo, [todos, error])) return;
    const focused = list.contains(document.activeElement);
    list.textContent = '';
    for (const item of todos) list.append(todoRow(item));
    // The button that was pressed is gone with its row; the keyboard goes on in the box.
    if (focused) input.focus();
    clear.hidden = !todos.some((t) => t.done);
    problem.hidden = error === null;
    problem.textContent = error || '';
  }

  // ---------------------------------------------------------------- numbers

  function tile(name, value, about) {
    const node = el('div', 'home-tile');
    node.append(el('span', 'home-tile-name', name), el('span', 'home-tile-value', value), el('span', 'home-about', about));
    return node;
  }

  function chart(recentDays) {
    const node = el('div', 'home-chart');
    const top = Math.max(1, ...recentDays.map((d) => d.read + d.written));
    const said = el('p', 'home-about home-chart-said');
    const rest = 'Tokens a day, last 14 days';
    said.textContent = rest;
    const bars = el('div', 'home-bars');
    const say = (text) => { said.textContent = text; };
    for (const day of recentDays) {
      const sum = day.read + day.written;
      const text = `${longDayText(day.day)}: ${sum > 0 ? `${day.guessed ? 'about ' : ''}${tokenText(sum)} tokens` : day.used ? 'opened, no tokens' : 'not used'}`;
      const column = el('div', `home-bar${day.guessed ? ' guessed' : ''}`);
      column.tabIndex = 0;
      column.setAttribute('role', 'img');
      column.setAttribute('aria-label', text);
      const fill = el('span');
      fill.style.height = `${sum > 0 ? Math.max(4, (sum / top) * 100) : 0}%`;
      column.append(fill);
      for (const on of ['pointerenter', 'focus']) column.addEventListener(on, () => say(text));
      for (const off of ['pointerleave', 'blur']) column.addEventListener(off, () => say(rest));
      bars.append(column);
    }
    const ends = el('div', 'home-about home-ends');
    ends.append(el('span', null, dayText(recentDays[0].day)), el('span', null, 'Today'));
    node.append(said, bars, ends);
    return node;
  }

  function renderNumbers() {
    if (data === null || !changed(numbers, data.usage)) return;
    const { usage } = data;
    const { total, guessed } = usage;
    const about = guessed.replies > 0 ? 'about ' : '';
    const [own, ...others] = PRICES;
    numbers.node.textContent = '';
    const tiles = el('div', 'home-tiles');
    tiles.append(
      tile('Days used', String(usage.daysUsed), streakText(usage)),
      tile('Tokens', tokenText(total.read + total.written), `${tokenText(total.read)} read, ${tokenText(total.written)} written`),
      tile('As an API it would cost', moneyText(costOf(own, total)), `${own.name}. Here it is free.`),
    );
    numbers.node.append(el('h2', 'home-heading', 'Your numbers'), tiles);
    if (total.replies === 0) return; // an empty chart says nothing
    const compare = el('p', 'home-compare', 'The same tokens on ');
    others.forEach((price, i) => compare.append(i === 0 ? '' : ', on ', `${price.name}: `, el('strong', null, moneyText(costOf(price, total)))));
    compare.append('.');
    compare.title = `List prices from December 2026. ${tokenText(total.cached)} of the tokens read were still in memory, which costs less.`;
    numbers.node.append(chart(usage.recent), compare);
    if (about !== '') numbers.node.append(el('p', 'home-about', `Counting is new: ${about}${tokenText(guessed.read + guessed.written)} tokens from before are worked out from your saved chats.`));
  }

  // ---------------------------------------------------------------- together

  async function refresh() {
    if (!onPc || asking || root.parentNode === null) return;
    asking = true;
    try {
      const result = await agent.home('summary');
      if (result && result.ok) data = { usage: result.usage, todos: result.todos };
    } catch {
      // The next refresh asks again.
    } finally {
      asking = false;
    }
    renderTodos();
    renderNumbers();
  }

  function render({ shown, state, folder }) {
    if (!shown) {
      if (root.parentNode !== null) root.remove();
      return;
    }
    renderHero(folder, state.folders);
    renderRecent(state);
    if (root.parentNode === null) {
      container.append(root);
      scroll.scrollTop = 0;
      refresh();
    }
  }

  return {
    render,
    refresh,
    isShown: () => root.parentNode !== null,
    // Asleep, waking up or awake, by the model's status.
    renderMood: (model, hacker = false) => qwen.set({ doing: model === 'offline' ? 'sleep' : model === 'loading' ? 'wake' : 'idle', hacker }),
  };
}

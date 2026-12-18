// plan-view.test.js — the plan above the message box: it folds to one line, and
// remembers that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, findAll, FakeElement } from './helpers/fake-dom.js';
import { createPlanView, planSummary } from '../src/ui/plan-view.js';

installDom();

const steps = (active, count = 9) => Array.from({ length: count }, (_, i) => ({ text: `Step ${i + 1}`, status: i < active ? 'done' : i === active ? 'active' : 'pending' }));
const snap = (plan) => ({ running: true, plan });
const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const click = (node) => node.listeners.click.forEach((f) => f({}));
const one = (root, name) => findAll(root, name)[0];

test('the line says how far he is and, folded, what he is doing', () => {
  assert.deepEqual(planSummary(steps(3)), { count: '3 of 9 done', now: 'Step 4' });
  assert.deepEqual(planSummary(steps(9)), { count: '9 of 9 done', now: '' });
});

test('a click folds the steps away, another one brings them back', () => {
  const root = new FakeElement('div');
  const view = createPlanView({ root, memory: store() });
  view.render(snap(steps(3)));
  const head = one(root, 'plan-head');
  assert.equal(one(root, 'plan-list').hidden, false);
  assert.equal(one(root, 'plan-now').hidden, true);
  click(head);
  assert.equal(one(root, 'plan-list').hidden, true);
  assert.equal(one(root, 'plan-now').hidden, false);
  assert.equal(one(root, 'plan-now').textContent, 'Step 4');
  assert.equal(head.attributes['aria-expanded'], 'false');
  // He moves on while it is folded: the line follows, the same button stays.
  view.render(snap(steps(4)));
  assert.equal(one(root, 'plan-now').textContent, 'Step 5');
  assert.equal(one(root, 'plan-head'), head);
  assert.equal(one(root, 'plan-list').hidden, true);
  click(head);
  assert.equal(one(root, 'plan-list').hidden, false);
  assert.equal(findAll(root, 'plan-step').length, 9);
});

test('folded stays folded for the next task and after a restart', () => {
  const memory = store();
  const root = new FakeElement('div');
  const view = createPlanView({ root, memory });
  view.render(snap(steps(1)));
  click(one(root, 'plan-head'));
  view.render({ running: false, plan: null });
  assert.equal(root.hidden, true);
  view.render(snap(steps(0, 3)));
  assert.equal(one(root, 'plan-list').hidden, true);
  const later = new FakeElement('div');
  createPlanView({ root: later, memory }).render(snap(steps(2)));
  assert.equal(one(later, 'plan-list').hidden, true);
});

test('a long list follows the active step, but not while nothing changed', () => {
  const root = new FakeElement('div');
  const view = createPlanView({ root, memory: null });
  view.render(snap(steps(0)));
  const list = one(root, 'plan-list');
  Object.assign(list, { scrollHeight: 300, clientHeight: 150, offsetTop: 100 });
  findAll(root, 'plan-step').forEach((row, i) => Object.assign(row, { offsetTop: 100 + i * 30, offsetHeight: 26 }));
  view.render(snap(steps(6)));
  assert.equal(list.scrollTop, 180 - 62);
  list.scrollTop = 0; // the person scrolls up to read
  view.render(snap(steps(6)));
  assert.equal(list.scrollTop, 0);
});

// setup-view.js — the "Set up Qwen" page: the choice (model, picture input,
// folder), then the download and the first start. It covers the whole window
// and can be put aside; the top bar then shows how far it is.
//
// The numbers of a running download change in place; the page is drawn again
// only when the job comes to another state.

import { icon } from './assets/icons.js';
import { createCharacter } from './character.js';
import { barText, choiceSum, jobText, pcText, progressText, shareOf, sizeText, stepsOf } from './setup-text.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text, onClick) {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

export function createSetupView({ root, app, agent, onChanged = () => {} }) {
  let info = null;
  let job = null;
  let choice = { model: null, vision: true, folder: null };
  let error = null;
  let drawn = null; // what is on the page: its key and the nodes that change in place
  let offered = false; // the page opens by itself once
  const qwen = createCharacter(100);

  const isOpen = () => !root.hidden;
  const titleOf = (id) => ((info && info.models.find((m) => m.id === id)) || { title: 'Qwen4' }).title;

  async function load(folder) {
    if (typeof agent.setup !== 'function') return;
    const result = await agent.setup('info', folder ? { folder } : {});
    if (!result.ok) return;
    info = result;
    job = result.job;
    choice.folder = result.folder;
    if (choice.model === null) choice.model = (result.chosen && result.chosen.model) || null;
  }

  async function open() {
    error = null;
    if (job && job.state === 'done') await agent.setup('cancel');
    choice = { model: null, vision: true, folder: null };
    await load();
    root.hidden = false;
    app.inert = true;
    draw();
    const first = root.querySelector('input, .btn.primary, .btn');
    if (first) first.focus();
  }

  function close() {
    root.hidden = true;
    app.inert = false;
    drawn = null;
    root.textContent = '';
    onChanged();
  }

  // Runs one step; a refusal is shown on the page.
  async function act(step, options) {
    error = null;
    const result = await agent.setup(step, options);
    if (!result.ok) error = result.reason;
    else if (result.job !== undefined) job = result.job;
    if (isOpen()) draw(true);
    return result;
  }

  // ---------------------------------------------------------------- the choice

  function modelRow(m) {
    const row = el('label', 'setup-model');
    const radio = el('input');
    radio.type = 'radio';
    radio.name = 'setup-model';
    radio.value = m.id;
    radio.checked = choice.model === m.id;
    radio.addEventListener('change', () => { choice.model = m.id; error = null; draw(true); });
    const words = el('span', 'setup-words');
    words.append(el('span', 'setup-name', m.title), el('span', 'setup-about', m.about));
    row.append(radio, words, el('span', 'setup-size', sizeText(m)));
    return row;
  }

  function drawChoice(page) {
    page.append(el('h1', 'setup-title', 'Set up Qwen'));
    page.append(el('p', 'setup-line', `Qwen4 runs on this PC, so you need no account. ${pcText(info.pc)}`));
    for (const warning of info.pc.warnings) page.append(el('p', 'setup-notice butter', warning));

    const models = el('fieldset', 'setup-group');
    models.append(el('legend', 'setup-label', 'Model'));
    const card = el('div', 'setup-card');
    for (const m of info.models) card.append(modelRow(m));
    models.append(card);

    const extra = el('label', 'setup-card setup-model');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = choice.vision;
    box.addEventListener('change', () => { choice.vision = box.checked; draw(true); });
    const words = el('span', 'setup-words');
    words.append(el('span', 'setup-name', 'Picture input'), el('span', 'setup-about', 'Qwen can look at pictures you attach and at his own screenshots.'));
    extra.append(box, words, el('span', 'setup-size', sizeText(info.vision)));

    const place = el('div', 'setup-group');
    place.append(el('span', 'setup-label', 'Folder'));
    const row = el('div', 'setup-card setup-place');
    row.append(el('span', 'setup-path', choice.folder), button('btn tonal', 'Change', async () => {
      const result = await agent.setup('pickFolder');
      if (result.ok && result.folder) await load(result.folder);
      draw(true);
    }));
    place.append(row, el('p', 'setup-sum', choice.model ? choiceSum(info, choice) : 'Choose a model to see how much is downloaded.'));
    page.append(models, extra, place);
    if (error) page.append(el('p', 'setup-notice rose', error));

    const actions = el('div', 'setup-actions');
    const go = button('btn primary', 'Download and set up', async () => {
      go.disabled = true;
      await act('start', { ...choice });
    });
    go.disabled = choice.model === null;
    actions.append(go, button('btn ghost', 'I already have a Qwen4 folder', async () => {
      const result = await act('useExisting');
      if (result.ok && result.used) close();
    }), button('btn ghost', info.needed ? 'Not now' : 'Close', close));
    page.append(actions);
  }

  // ---------------------------------------------------------------- the job

  function drawJob(page) {
    const text = jobText(job, titleOf(job.plan.model));
    page.append(el('h1', 'setup-title', text.title));
    if (text.line) page.append(el('p', 'setup-line', text.line));
    if (text.notice) page.append(el('p', 'setup-notice rose', text.notice));
    if (error) page.append(el('p', 'setup-notice rose', error));

    if (job.stage !== 'done') {
      const bar = el('div', 'setup-bar');
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', 'Download');
      const fill = el('div', 'setup-fill');
      bar.append(fill);
      const captions = el('div', 'setup-captions');
      const left = el('span');
      const right = el('span');
      captions.append(left, right);
      const wrap = el('div', 'setup-progress');
      wrap.append(bar, captions);
      if (job.stage === 'files') page.append(wrap);
      const steps = el('ol', 'setup-steps');
      for (const step of stepsOf(job)) {
        const item = el('li', `setup-step ${step.state}`);
        const mark = el('span', 'setup-mark');
        if (step.state === 'done') mark.append(icon('check', 16));
        item.append(mark, el('span', null, step.text));
        if (step.state === 'active') item.setAttribute('aria-current', 'step');
        steps.append(item);
      }
      page.append(steps);
      Object.assign(drawn, { bar, fill, left, right });
      updateNumbers();
    }

    const actions = el('div', 'setup-actions');
    for (const b of text.buttons) {
      actions.append(button(`btn ${b.primary ? 'primary' : b.id === 'pause' ? 'tonal' : 'ghost'}`, b.text, async () => {
        if (b.id === 'hide') { close(); return; }
        await act(b.id);
        if (b.id === 'cancel') { job = null; await load(choice.folder); draw(true); }
      }));
    }
    page.append(actions);
  }

  function updateNumbers() {
    if (!drawn || !drawn.fill || !job) return;
    const share = shareOf(job);
    drawn.fill.style.transform = `scaleX(${share.toFixed(4)})`;
    drawn.bar.setAttribute('aria-valuenow', String(Math.round(share * 100)));
    const text = progressText(job);
    if (drawn.left.textContent !== text.left) drawn.left.textContent = text.left;
    if (drawn.right.textContent !== text.right) drawn.right.textContent = text.right;
  }

  // ---------------------------------------------------------------- drawing

  function draw(always = false) {
    if (!info) return;
    const key = job ? JSON.stringify([job.state, job.stage, job.reason, job.plan.model, error]) : 'choice';
    if (!always && drawn && drawn.key === key) { updateNumbers(); return; }
    const focused = drawn && document.activeElement && root.contains(document.activeElement) ? document.activeElement.value || document.activeElement.textContent : null;
    // The parts rise in when the page comes to something new, not at every step.
    const kind = !job ? 'choice' : job.stage === 'done' ? 'done' : 'job';
    const arriving = !drawn || drawn.kind !== kind;
    drawn = { key, kind };
    // He sleeps until he is started, wakes up, and is glad when all is done.
    const stage = job ? job.stage : null;
    qwen.set({ doing: stage === 'done' ? 'done' : job && job.state === 'failed' ? 'oops' : job && job.state === 'running' && (stage === 'start' || stage === 'test') ? 'wake' : 'sleep' });
    root.textContent = '';
    const page = el('div', arriving ? 'setup-page arriving' : 'setup-page');
    page.append(qwen.node);
    root.append(page);
    if (job) drawJob(page);
    else drawChoice(page);
    if (focused) {
      const again = [...root.querySelectorAll('input, button')].find((n) => (n.value && n.value === focused && n.type !== 'checkbox') || n.textContent === focused);
      if (again) again.focus();
    }
  }

  // ---------------------------------------------------------------- from app.js

  return {
    open,
    isOpen,
    // { type: 'setup', job } from the main process.
    onEvent(event) {
      const before = job ? `${job.state} ${job.stage}` : '';
      job = event.job;
      if (isOpen()) draw();
      else if (before !== (job ? `${job.state} ${job.stage}` : '')) onChanged();
      return !isOpen();
    },
    // A fresh install opens the page by itself, once. An unfinished job does too.
    async see(state) {
      if (offered || !state.settings || state.settings.ok === false) return;
      offered = true;
      if (typeof agent.setup !== 'function') return;
      const now = await agent.setup('current');
      job = now.ok ? now.job : null;
      if (state.needsModel || job) await open();
    },
    bar: (needsModel) => (job && job.state === 'done' ? null : barText(job, needsModel)),
  };
}

// stage.js — what the window shows around the conversation: the home screen while no
// task is open, the panel about the website Qwen looks into, and the falling signs of the
// hacker look. app.js calls render() with what is open at every redraw.

import { icon } from './assets/icons.js';
import { createHome } from './home-view.js';
import { readTarget } from './target.js';
import { createTargetView } from './target-view.js';
import { isMatrix, showRain } from './theme.js';

const $ = (id) => document.getElementById(id);

// onStart(text) puts a way to begin, or a to-do, into the message box.
export function createStage({ els, agent, onAddFolder, onOpenTask, onStart, onHome }) {
  const target = createTargetView({ root: $('target') });
  let given = null; // the last text put into the box: another choice takes its place, what was typed stays
  const start = (text) => {
    if (els.input.value === given) els.input.value = '';
    onStart(text);
    given = els.input.value;
  };
  const home = createHome({ container: els.conversation, scroll: els.scroll, agent, onAddFolder, onOpenTask, onStart: start });

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'side-row';
  button.title = 'Home, and a new task (Ctrl+N)';
  button.append(icon('home', 16), document.createTextNode('Home'));
  button.addEventListener('click', onHome);
  // Only the window on the PC has this row: the phone has its own way back.
  if ($('side-head')) $('side-head').append(button);

  // items: the whole conversation, also what is not on the page yet.
  // -> whether the cat wears his hood.
  function render({ ready, state, snapshot, items, folderId, taskId, running, model }) {
    const matrix = isMatrix();
    home.render({ shown: ready && snapshot.items.length === 0 && taskId === null, state, folder: state.folders.find((f) => f.id === folderId) });
    home.renderMood(model, matrix);
    showRain(home.isShown());
    button.classList.toggle('selected', taskId === null);
    const site = taskId === null ? null : readTarget(items);
    target.render(site, { store: snapshot.storeId, running, matrix, webOff: Boolean(state.preferences && state.preferences.webAccess === false) });
    return { hacker: matrix || (site !== null && site.security) };
  }

  return { render, isHome: () => home.isShown(), refresh: () => { if (home.isShown()) home.refresh(); } };
}

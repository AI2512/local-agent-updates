// settings-dialog.js — Settings: pages at the left, one page at a time at the
// right. Each switch is saved the moment it changes; a refused change shows its
// reason and the switch goes back. It always opens at the top of the first page.
//
// pages: [{ id, title, icon, build({ page, state, save, fail }) }]. A page is
// built when it is opened, so it always shows how things are now.

import { icon } from './assets/icons.js';
import { clearWhenClosed } from './motion.js';
import { button, el } from './settings-parts.js';

export function createSettingsDialog({ agent, backdrop, onChanged, pages }) {
  let close = () => {};

  async function open() {
    backdrop.textContent = '';
    const dialog = el('div', 'dialog settings-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Settings');

    const side = el('div', 'settings-side');
    const tabs = el('div', 'settings-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Settings');
    tabs.setAttribute('aria-orientation', 'vertical');
    side.append(el('h2', 'dialog-title', 'Settings'), tabs);

    const main = el('div', 'settings-main');
    const panel = el('div', 'settings-panel');
    panel.id = 'settings-panel';
    panel.setAttribute('role', 'tabpanel');
    const error = el('p', 'dialog-error');
    error.hidden = true;
    error.setAttribute('role', 'alert');
    const done = button('btn primary', 'Done', () => close());
    const foot = el('div', 'settings-foot');
    foot.append(error, done);
    main.append(panel, foot);
    dialog.append(side, main);

    function fail(result) {
      error.hidden = result === null;
      error.textContent = result === null ? '' : (result && result.reason) || 'That did not work.';
    }

    async function save(patch) {
      fail(null);
      const result = await agent.setPreferences(patch);
      if (!result || !result.ok) {
        fail(result || { reason: 'The setting could not be saved.' });
        return false;
      }
      if (typeof onChanged === 'function') onChanged(result.preferences);
      return true;
    }

    let shown = null;
    async function show(entry) {
      shown = entry;
      for (const p of pages) {
        const on = p === entry;
        p.tab.setAttribute('aria-selected', String(on));
        p.tab.tabIndex = on ? 0 : -1;
      }
      fail(null);
      const page = el('div', 'settings-page');
      try {
        await entry.build({ page, state: await agent.getState(), save, fail });
      } catch (err) {
        fail({ reason: `This page could not be shown: ${err && err.message ? err.message : err}` });
      }
      if (shown !== entry) return; // another page was chosen meanwhile
      panel.setAttribute('aria-labelledby', entry.tab.id);
      panel.textContent = '';
      panel.append(page);
      panel.scrollTop = 0;
    }

    for (const p of pages) {
      p.tab = button('settings-tab', undefined, () => show(p));
      p.tab.id = `settings-tab-${p.id}`;
      p.tab.setAttribute('role', 'tab');
      p.tab.setAttribute('aria-controls', 'settings-panel');
      p.tab.append(icon(p.icon, 16), el('span', null, p.title));
      tabs.append(p.tab);
    }
    tabs.addEventListener('keydown', (event) => {
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = pages[(pages.indexOf(shown) + step + pages.length) % pages.length];
      next.tab.focus();
      show(next);
    });

    await show(pages[0]);
    backdrop.append(dialog);
    backdrop.hidden = false;

    function onKey(event) {
      if (event.key === 'Escape') close();
    }
    document.addEventListener('keydown', onKey);
    close = () => {
      document.removeEventListener('keydown', onKey);
      backdrop.hidden = true;
      clearWhenClosed(backdrop);
      close = () => {};
    };
    // The focus stays at the top: on a button further down it would scroll there.
    pages[0].tab.focus();
  }

  return { open, close: () => close() };
}

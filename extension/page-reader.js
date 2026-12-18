// page-reader.js — reads a web page for Qwen and finds the elements he can use.
//
// Shared by Qwen's own browser (Nekuro injects it into an isolated world)
// and the extension in the person's browser (chrome.scripting, isolated world). It defines one
// function, qwenPage(op, arg); nothing runs when the file loads.
//
//   read  {part}          -> { title, url, text, part, parts, elements }
//   watchClick, sawClick  -> { ok } whether a real mouse press reached the page
//   target n              -> { ok, x, y, kind } the element's centre, scrolled into view
//   focus n               -> { ok, kind } focused, its content selected
//   choose {n, value}     -> { ok, chosen } picks an option of a <select>
//   scroll 'up' | 'down'  -> { ok, scrollY }
//   ddg                   -> { results: [{ title, url, snippet }] } DuckDuckGo HTML results
//
// Elements are numbered in page order as data-qwen-n; every read renumbers.

// eslint-disable-next-line no-unused-vars
function qwenPage(op, arg) {
  const MAX_TEXT = 12000;
  const MAX_ELEMENTS = 150;
  const SELECTOR = 'a[href], button, input:not([type=hidden]), textarea, select, summary, '
    + '[role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], '
    + '[role=option], [contenteditable=""], [contenteditable=true]';

  function clean(value, max) {
    const t = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
  }

  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0;
  }

  function kind(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'a' || el.getAttribute('role') === 'link') return 'link';
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
      if (type === 'checkbox' || type === 'radio') return type;
      return 'field';
    }
    if (tag === 'textarea' || el.isContentEditable) return 'field';
    if (tag === 'select') return 'select';
    return 'button';
  }

  function label(el) {
    const own = el.getAttribute('aria-label') || el.getAttribute('title') || '';
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      let forLabel = null;
      if (el.id && typeof CSS !== 'undefined' && CSS.escape) forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      const type = (el.getAttribute('type') || '').toLowerCase();
      const buttonText = ['button', 'submit', 'reset'].includes(type) ? el.value : '';
      return clean(own || (forLabel && forLabel.innerText) || buttonText || el.getAttribute('placeholder') || el.getAttribute('name') || '', 80);
    }
    const img = el.querySelector && el.querySelector('img[alt]');
    return clean(own || el.innerText || (img && img.getAttribute('alt')) || '', 80);
  }

  function byNumber(n) {
    return document.querySelector(`[data-qwen-n="${Number(n)}"]`);
  }

  if (op === 'read') {
    for (const old of document.querySelectorAll('[data-qwen-n]')) old.removeAttribute('data-qwen-n');
    const elements = [];
    let n = 0;
    for (const el of document.querySelectorAll(SELECTOR)) {
      if (n >= MAX_ELEMENTS) break;
      if (el.disabled || !visible(el)) continue;
      n += 1;
      el.setAttribute('data-qwen-n', String(n));
      const item = { n, kind: kind(el), label: label(el) };
      if (item.kind === 'link' && el.href) item.href = clean(el.href, 140);
      if (item.kind === 'field') {
        const type = (el.getAttribute('type') || '').toLowerCase();
        item.password = type === 'password';
        item.value = item.password ? '' : clean(el.isContentEditable ? el.innerText : el.value, 60);
      }
      if (item.kind === 'checkbox' || item.kind === 'radio') item.checked = Boolean(el.checked);
      if (item.kind === 'select') {
        const chosen = el.options[el.selectedIndex];
        item.value = clean(chosen ? chosen.text : '', 60);
        item.options = [...el.options].slice(0, 20).map((o) => clean(o.text, 40));
      }
      elements.push(item);
    }
    const body = document.body ? document.body.innerText : '';
    const all = String(body).replace(/[ \t ]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
    const parts = Math.max(1, Math.ceil(all.length / MAX_TEXT));
    const part = Math.min(Math.max(1, Number(arg && arg.part) || 1), parts);
    return {
      title: document.title,
      url: location.href,
      text: all.slice((part - 1) * MAX_TEXT, part * MAX_TEXT),
      part,
      parts,
      elements,
    };
  }

  if (op === 'target') {
    const el = byNumber(arg);
    if (!el) return { ok: false };
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { ok: true, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), kind: kind(el) };
  }

  // Did a real mouse press reach this page? watchClick starts listening, sawClick
  // answers { ok: true | false }, or { ok: null } on a page that is new since then.
  if (op === 'watchClick') {
    window.qwenSawClick = false;
    document.addEventListener('pointerdown', () => { window.qwenSawClick = true; }, { capture: true, once: true });
    return { ok: true };
  }
  if (op === 'sawClick') return { ok: window.qwenSawClick === undefined ? null : window.qwenSawClick };

  if (op === 'focus') {
    const el = byNumber(arg);
    if (!el) return { ok: false };
    el.scrollIntoView({ block: 'center' });
    el.focus();
    if (el.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } else if (typeof el.select === 'function') {
      try { el.select(); } catch { /* some inputs cannot select */ }
    }
    const type = (el.getAttribute('type') || '').toLowerCase();
    return { ok: true, kind: kind(el), password: type === 'password' };
  }

  if (op === 'choose') {
    const el = byNumber(arg && arg.n);
    if (!el || el.tagName.toLowerCase() !== 'select') return { ok: false };
    const want = String(arg.value || '').trim().toLowerCase();
    const option = [...el.options].find((o) => o.text.trim().toLowerCase() === want)
      || [...el.options].find((o) => o.text.trim().toLowerCase().includes(want));
    if (!option) return { ok: false };
    el.value = option.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, chosen: option.text.trim() };
  }

  // The browser extension cannot send real mouse and key events without the
  // debugger banner, so it clicks and types through the page's own events.
  if (op === 'clickDom') {
    const el = byNumber(arg);
    if (!el) return { ok: false };
    el.scrollIntoView({ block: 'center' });
    if (typeof el.focus === 'function') el.focus();
    // The link it follows, so a download it starts is known as Qwen's.
    const link = typeof el.closest === 'function' ? el.closest('a[href]') : null;
    el.click();
    return { ok: true, kind: kind(el), href: link ? link.href : '' };
  }

  if (op === 'typeDom') {
    const el = byNumber(arg && arg.n);
    if (!el) return { ok: false };
    const k = kind(el);
    if (k !== 'field') return { ok: false, kind: k };
    el.scrollIntoView({ block: 'center' });
    el.focus();
    const text = String(arg.text == null ? '' : arg.text);
    if (el.isContentEditable) {
      document.execCommand('selectAll', false);
      document.execCommand('insertText', false, text);
    } else {
      // The native setter, so frameworks that watch the value see the change.
      const proto = el.tagName.toLowerCase() === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (arg.submit) {
      const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
      const go = el.dispatchEvent(new KeyboardEvent('keydown', opts));
      el.dispatchEvent(new KeyboardEvent('keyup', opts));
      if (go && el.form) {
        if (typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
        else el.form.submit();
      }
    }
    return { ok: true, kind: k };
  }

  if (op === 'scroll') {
    window.scrollBy(0, (arg === 'up' ? -1 : 1) * Math.round(window.innerHeight * 0.8));
    return { ok: true, scrollY: Math.round(window.scrollY) };
  }

  if (op === 'ddg') {
    const results = [];
    for (const r of document.querySelectorAll('.result')) {
      const a = r.querySelector('.result__a');
      if (!a) continue;
      let url = a.getAttribute('href') || '';
      try {
        const u = new URL(url, location.href);
        url = u.searchParams.get('uddg') || u.href;
      } catch { /* keep the raw address */ }
      if (/duckduckgo\.com\/y\.js/.test(url)) continue; // ads
      const snippet = r.querySelector('.result__snippet');
      results.push({ title: clean(a.innerText, 120), url, snippet: clean(snippet ? snippet.innerText : '', 240) });
      if (results.length >= 8) break;
    }
    return { results };
  }

  return { ok: false, unknown: op };
}

// fake-dom.js — the smallest DOM the view modules need, so the conversation
// view and the panels can be tested without a browser. Only what the modules
// actually use: createElement/NS, text nodes, append, insertBefore,
// replaceWith, after, remove, firstChild, previousSibling, parentNode,
// textContent, className, hidden, setAttribute, addEventListener, plus the
// few things app.js touches: getElementById, focus/activeElement, style,
// scrollHeight/scrollTop/clientHeight and document-level key listeners.

export class FakeText {
  constructor(text) {
    this.textContent = String(text);
    this.parentNode = null;
  }
}

export class FakeElement {
  constructor(tag) {
    this.tagName = String(tag).toLowerCase();
    this.childNodes = [];
    this.parentNode = null;
    this.className = '';
    this.hidden = false;
    this.attributes = {};
    this.listeners = {};
    this.type = '';
    this.value = '';
    this.rows = 0;
    this.placeholder = '';
    this.title = '';
    this.style = {};
    this.scrollHeight = 0;
    this.scrollTop = 0;
    this.clientHeight = 0;
    const classes = () => this.className.split(' ').filter(Boolean);
    this.classList = {
      add: (c) => { if (!classes().includes(c)) this.className = [...classes(), c].join(' '); },
      remove: (c) => { this.className = classes().filter((x) => x !== c).join(' '); },
      toggle: (c, force) => {
        const has = classes().includes(c);
        const want = force === undefined ? !has : Boolean(force);
        if (want && !has) this.classList.add(c);
        else if (!want && has) this.classList.remove(c);
      },
      contains: (c) => classes().includes(c),
    };
  }

  get children() { return this.childNodes.filter((n) => n instanceof FakeElement); }

  get firstChild() { return this.childNodes.length > 0 ? this.childNodes[0] : null; }

  get previousSibling() {
    if (!this.parentNode) return null;
    const sibs = this.parentNode.childNodes;
    const i = sibs.indexOf(this);
    return i > 0 ? sibs[i - 1] : null;
  }

  get textContent() {
    let out = '';
    for (const n of this.childNodes) out += n.textContent;
    return out;
  }

  set textContent(value) {
    for (const n of this.childNodes) n.parentNode = null;
    this.childNodes = [];
    const s = value === undefined || value === null ? '' : String(value);
    if (s !== '') {
      const t = new FakeText(s);
      t.parentNode = this;
      this.childNodes.push(t);
    }
  }

  detach(node) {
    const i = node.parentNode.childNodes.indexOf(node);
    if (i >= 0) node.parentNode.childNodes.splice(i, 1);
    node.parentNode = null;
  }

  append(...nodes) {
    for (const n of nodes.map((n) => (typeof n === 'object' ? n : new FakeText(n)))) {
      if (n.parentNode) n.parentNode.detach(n);
      n.parentNode = this;
      this.childNodes.push(n);
    }
  }

  insertBefore(node, ref) {
    if (node.parentNode) node.parentNode.detach(node);
    node.parentNode = this;
    if (ref === null || ref === undefined) {
      this.childNodes.push(node);
    } else {
      const i = this.childNodes.indexOf(ref);
      this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, node);
    }
  }

  replaceWith(node) {
    const parent = this.parentNode;
    if (!parent) return;
    const i = parent.childNodes.indexOf(this);
    parent.childNodes.splice(i, 1, node);
    this.parentNode = null;
    node.parentNode = parent;
  }

  after(node) {
    const parent = this.parentNode;
    if (!parent) return;
    if (node.parentNode) node.parentNode.detach(node);
    const i = parent.childNodes.indexOf(this);
    parent.childNodes.splice(i + 1, 0, node);
    node.parentNode = parent;
  }

  remove() {
    if (this.parentNode) this.parentNode.detach(this);
  }

  setAttribute(name, value) { this.attributes[name] = String(value); }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }

  addEventListener(type, fn) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }

  click() {
    for (const fn of (this.listeners.click || []).slice()) fn({ type: 'click' });
  }

  focus() {
    if (globalThis.document) globalThis.document.activeElement = this;
  }
}

// Installs the shim and returns the by-id registry the document uses.
export function installDom() {
  const byId = new Map();
  const docListeners = {};
  globalThis.document = {
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
    createTextNode: (text) => new FakeText(text),
    getElementById: (id) => {
      if (!byId.has(id)) byId.set(id, new FakeElement('div'));
      return byId.get(id);
    },
    addEventListener: (type, fn) => {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener: (type, fn) => {
      docListeners[type] = (docListeners[type] || []).filter((f) => f !== fn);
    },
    activeElement: null,
    hidden: false,
    documentElement: new FakeElement('html'),
    head: new FakeElement('head'),
    querySelector: () => null,
  };
  return byId;
}

// Every element below root whose class list contains className.
export function findAll(root, className) {
  const out = [];
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child instanceof FakeElement) {
        if (child.classList.contains(className)) out.push(child);
        walk(child);
      }
    }
  };
  walk(root);
  return out;
}
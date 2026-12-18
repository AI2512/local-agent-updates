// motion.js — the few moves CSS cannot start by itself. The looks and the times
// are in motion.css; with reduced motion, or in a test without a real page,
// nothing moves and the result is the same.

export function calm() {
  return typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Plays a one-time CSS animation by class name, from its start each time.
export function play(node, className) {
  if (calm()) return;
  node.classList.remove(className);
  void node.offsetWidth; // the removal counts before the class comes back
  node.classList.add(className);
  node.addEventListener('animationend', (event) => {
    if (event.target === node) node.classList.remove(className);
  }, { once: true });
}

// Takes a node off the page by folding it up, so what is below moves up instead
// of jumping. It cannot be used while it goes.
export function foldAway(node) {
  const parent = node.parentNode;
  if (calm() || parent === null || node.offsetHeight === 0) {
    node.remove();
    return;
  }
  const gap = parseFloat(getComputedStyle(parent).rowGap) || 0;
  node.inert = true;
  node.classList.add('leaving');
  const going = node.animate([
    { height: `${node.offsetHeight}px`, marginBottom: '0px', opacity: 1, transform: 'none' },
    { opacity: 0, transform: 'scale(0.98)', offset: 0.5 },
    { height: '0px', paddingTop: '0px', paddingBottom: '0px', marginBottom: `-${gap}px`, opacity: 0, transform: 'scale(0.98)' },
  ], { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  const done = () => node.remove();
  going.finished.then(done, done);
  setTimeout(done, 600); // a window that is not drawn may never finish it
}

// Runs a change of layout and lets the nodes glide from where they were to
// where they are now, instead of jumping.
export function glide(nodes, change) {
  if (calm()) {
    change();
    return;
  }
  const before = nodes.map((node) => node.getBoundingClientRect());
  change();
  nodes.forEach((node, i) => {
    const now = node.getBoundingClientRect();
    const dx = before[i].left - now.left;
    if (before[i].width === 0 || now.width === 0 || Math.abs(dx) < 1) return;
    node.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }],
      { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  });
}

// Empties a closed overlay once it has faded out, unless it was opened again.
export function clearWhenClosed(node) {
  if (calm()) {
    node.textContent = '';
    return;
  }
  const last = [...node.childNodes];
  setTimeout(() => { for (const child of last) child.remove(); }, 200);
}

// older.js — a long conversation shows its last part; scrolling up brings the
// earlier messages, a part at a time, without moving what is being read.
//
// The page stays quick and the scrollbar useful even after days of work. The
// store keeps everything, and the search can ask for any message (include).

const PAGE = 60;
const NEAR_TOP = 600;

export function createOlder({ scroll, isFollowing, render }) {
  let key = null; // which conversation
  let start = 0; // the first item on the page
  let total = 0;
  let busy = false;

  // The snapshot with only its last part, and how many items are hidden.
  function cut(snapshot) {
    const next = `${snapshot.storeId} ${snapshot.epoch}`;
    const { items } = snapshot;
    if (next !== key) {
      key = next;
      start = Math.max(0, items.length - PAGE);
    } else if (isFollowing() && items.length - start > 3 * PAGE) {
      // He has worked on for long: the earliest of them leave, far above the screen.
      start = items.length - PAGE;
    }
    if (start > items.length) start = Math.max(0, items.length - PAGE);
    total = items.length;
    return start === 0 ? { ...snapshot, hidden: 0 } : { ...snapshot, items: items.slice(start), hidden: start };
  }

  // Shows more above and keeps the first message on the screen where it is.
  function reveal(from) {
    if (busy || from >= start) return;
    busy = true;
    const anchor = [...scroll.firstElementChild.children].find((n) => n.getBoundingClientRect().bottom > scroll.getBoundingClientRect().top && !n.classList.contains('older'));
    const before = anchor ? anchor.getBoundingClientRect().top : 0;
    start = Math.max(0, from);
    render();
    if (anchor) scroll.scrollTop += anchor.getBoundingClientRect().top - before;
    busy = false;
  }

  const more = () => reveal(start - PAGE);
  scroll.addEventListener('scroll', () => { if (start > 0 && scroll.scrollTop < NEAR_TOP) more(); }, { passive: true });

  return { cut, more, include: (index) => reveal(Math.max(0, index - 10)), hidden: () => start, total: () => total };
}

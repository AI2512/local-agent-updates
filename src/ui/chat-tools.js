// chat-tools.js — what helps with a long conversation: its last part first with
// the earlier messages on scrolling up (older.js), and the search (search-view.js).

import { icon } from './assets/icons.js';
import { createOlder } from './older.js';
import { createSearch } from './search-view.js';

export function createChatTools({ agent, els, manager, follow, view, render, openTask, getState }) {
  const older = createOlder({ scroll: els.scroll, isFollowing: follow.isOn, render });
  const search = createSearch({
    root: document.getElementById('search'), conversationEl: els.conversation, scroll: els.scroll, agent, getState, openTask,
    getItems: () => manager.activeEntry().store.snapshot().items,
    include: (index) => {
      follow.stop(); // the person looks at an earlier place
      older.include(index);
    },
    nodeOf: view.nodeOf,
  });
  const button = document.getElementById('search-btn');
  button.append(icon('search', 16));
  button.addEventListener('click', () => (search.isOpen() ? search.close() : search.open()));
  return { cut: older.cut, more: older.more, repaint: search.repaint };
}

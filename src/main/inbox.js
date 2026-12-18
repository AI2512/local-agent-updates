// inbox.js — what the person writes to a task while it runs.
//
// A message waits here until the agent asks for it, which is before each request
// to the model: after the step that is going on. "message-waiting" tells the
// window that it waits, "message-read" that it is part of the conversation now.
// What is still here when the run ends goes to the end of the conversation
// (rest()), so nothing the person wrote is lost.

import { randomUUID } from 'node:crypto';

// The content of a user message: plain text, or the text next to pictures.
export function userContent(text, images = []) {
  const urls = Array.isArray(images) ? images.filter((u) => typeof u === 'string' && u.startsWith('data:image/')) : [];
  if (urls.length === 0) return text;
  return [{ type: 'text', text }, ...urls.map((url) => ({ type: 'image_url', image_url: { url } }))];
}

export function createInbox({ emit }) {
  let list = []; // { id, text, images }
  let closed = false;

  function take() {
    const now = list;
    list = [];
    for (const m of now) emit({ type: 'message-read', id: m.id });
    return now.map((m) => userContent(m.text, m.images));
  }

  return {
    // False when the run is over: the message then starts a new one.
    add(text, images = []) {
      if (closed) return false;
      const message = { id: randomUUID(), text, images };
      list.push(message);
      emit({ type: 'message-waiting', message });
      return true;
    },
    take,
    waiting: () => list.length,
    list: () => list.map((m) => ({ ...m })),
    rest() {
      closed = true;
      return take();
    },
  };
}

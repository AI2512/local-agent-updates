// message-parts.js — the text of a saved message and the pictures the person
// attached to it.

export function messageParts(content) {
  if (!Array.isArray(content)) return { text: typeof content === 'string' ? content : '', images: [] };
  const texts = content.filter((p) => p && p.type === 'text' && typeof p.text === 'string');
  const pictures = content.filter((p) => p && p.type === 'image_url' && p.image_url && typeof p.image_url.url === 'string');
  return { text: texts.length > 0 ? texts[texts.length - 1].text : '', images: pictures.map((p) => p.image_url.url) };
}

// How the messages begin that the app itself writes to the model in the person's
// role (agent-texts.js, tool-pictures.js). The person never sees those as their own.
const APP_STARTS = [
  'Before you finish, review your work.',
  'Before you finish, decide whether your work needs a review.',
  'Your last reply was cut off because it was too long.',
  '[Screenshots from the tool calls above.',
];

// A message the person wrote. Also used by core/rewind.js.
export function isPersonMessage(message) {
  if (!message || message.role !== 'user') return false;
  const first = Array.isArray(message.content) ? (message.content.find((p) => p && p.type === 'text') || {}).text : message.content;
  return !APP_STARTS.some((start) => String(first || '').startsWith(start));
}

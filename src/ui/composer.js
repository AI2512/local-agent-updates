// composer.js — which face the Send button shows, without DOM, and the rules
// for the pictures the person attaches to a message.
//
// One ink button on the screen (DESIGN.md). Send is ink only when the screen
// has no other main action: the empty state is gone and nothing is running.
// While a task runs the button is Stop; Stop is ink unless an approval card
// waits, because then Accept or Run once is the ink action. With something in the
// box it is Send again: Qwen reads it after the step he is on.
//
// A message holds at most 4 pictures, each at most 5 MB, of the three kinds
// the model server can read: PNG, JPEG and WebP. imageProblem is the pure
// rule; the panel reads the files and shows the reasons.

export const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' };
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// The reason a picture is refused, or null when it may be attached.
export function imageProblem(file, count) {
  if (!file || typeof file !== 'object') return 'That is not a picture.';
  if (!Object.prototype.hasOwnProperty.call(IMAGE_TYPES, file.type)) {
    return 'Only PNG, JPEG and WebP pictures can be attached.';
  }
  if (typeof file.size !== 'number' || file.size > MAX_IMAGE_BYTES) {
    return 'A picture is at most 5 MB.';
  }
  if (count >= MAX_IMAGES) return 'A message holds at most 4 pictures.';
  return null;
}

export function composerMode({ running, waitingApproval, emptyVisible, written = false }) {
  if (running && written) return { mode: 'send', ink: !waitingApproval };
  if (running) return { mode: 'stop', ink: !waitingApproval };
  return { mode: 'send', ink: !emptyVisible };
}

// Whether the selected task is running. The store's own flag is the authority.
// The controller's running list is the fallback for after a restart, when the
// store has not seen task-start — but only until the store sees task-end,
// because that list can lag one refresh behind and would keep the button on
// Stop after the task finished.
export function taskIsRunning(snapshot, runningIds, taskId) {
  if (taskId === null || taskId === undefined) return false;
  if (snapshot.running) return true;
  return !snapshot.ended && Array.isArray(runningIds) && runningIds.includes(taskId);
}
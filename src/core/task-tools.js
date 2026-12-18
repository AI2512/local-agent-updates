// task-tools.js — the two tools that only touch the task itself: its plan and its
// notes (moved out of tools.js unchanged).

const NOTES_MAX = 6000;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(text) {
  return { text, failed: true };
}

export function createTaskTools({ emit }) {
  // ---------------------------------------------------------------- plan

  function updatePlan(args) {
    if (!Array.isArray(args.steps)) {
      return fail('The steps argument is missing. Give a list of steps, each with text and status ("pending", "active" or "done").');
    }
    for (let i = 0; i < args.steps.length; i++) {
      const step = args.steps[i];
      if (!isPlainObject(step) || typeof step.text !== 'string' || step.text === '') {
        return fail(`Step ${i + 1} is missing its text. Every step needs text and a status.`);
      }
      if (!['pending', 'active', 'done'].includes(step.status)) {
        return fail(`Step ${i + 1} has the status "${step.status}". The status is "pending", "active" or "done".`);
      }
    }
    emit({ type: 'plan', steps: args.steps });
    if (args.steps.length === 0) return { text: 'The plan is empty.', failed: false };
    const lines = args.steps.map((step, i) => `${i + 1}. [${step.status}] ${step.text}`);
    return { text: `The plan was updated:\n${lines.join('\n')}`, failed: false };
  }

  // ---------------------------------------------------------------- notes

  function saveNotes(args) {
    if (typeof args.text !== 'string' || args.text.trim() === '') {
      return fail('The text argument is missing. Give the notes as text.');
    }
    if (args.text.length > NOTES_MAX) {
      return fail(`The notes are ${args.text.length} characters. Notes hold at most ${NOTES_MAX.toLocaleString('en-US')} characters. Cut them down to what you still need.`);
    }
    emit({ type: 'notes', text: args.text });
    return {
      text: 'The notes were saved. They replace the earlier notes and are shown again when the conversation is shortened.',
      failed: false,
    };
  }

  return { updatePlan, saveNotes };
}

// ask.js — a plain "may I?" card for the web and computer tools.
//
// askAndWait puts one approval card in front of the person (kind "ask": a
// title, a line of detail, an optional picture) and waits for Allow or
// Don't allow. A stop while waiting answers it as not allowed.

const STOPPED_TEXT = 'Stopped by the person.';

export function waitDecision(pending, signal) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      resolve({ allowed: false, note: STOPPED_TEXT, stopped: true });
      return;
    }
    let settled = false;
    const finish = (decision) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(decision && typeof decision === 'object' ? decision : { allowed: false });
    };
    const onAbort = () => finish({ allowed: false, note: STOPPED_TEXT, stopped: true });
    if (signal) signal.addEventListener('abort', onAbort);
    Promise.resolve(pending).then(finish, () => finish({ allowed: false, note: STOPPED_TEXT, stopped: true }));
  });
}

// -> { allowed, note, stopped? }
export async function askAndWait({ askPerson, emit, callId, name, title, detail = '', image = null, signal }) {
  const request = { kind: 'ask', callId, name, title, detail };
  if (typeof image === 'string' && image !== '') request.image = image;
  const pending = askPerson(request);
  emit({ type: 'approval', approvalId: pending && pending.approvalId, callId, name, kind: 'ask', request });
  const decision = await waitDecision(pending, signal);
  emit({ type: 'approval-done', callId, allowed: decision.allowed });
  return decision;
}

export { STOPPED_TEXT };

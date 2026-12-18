// computer-tools.js — the computer-use tools, as an extension for the task
// runner (task-extras.js). On when the "Let Qwen use the mouse and keyboard"
// switch is on.
//
// Every action: the screen must not be locked; the window under the point (or
// the window with the focus, for typing) must not be Nekuro's own; a
// browser or terminal window is approved by the person once per task;
// typing into a password field is approved every time. After the action, a
// fresh screenshot goes back to the model. While a task uses the computer,
// the Stop bar is shown (stop-bar.js).

import { computerToolDefinitions, COMPUTER_RULE, windowKind } from '../../core/computer-format.js';
import { askAndWait } from '../../core/ask.js';

const LOCKED = "The screen is locked, so I can't see or use it. Ask the person to unlock the PC.";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function whole(value) {
  return Number.isInteger(value);
}

export function createComputerExtension({ desktop, appPid, onActive }) {
  const approved = new Map(); // taskId -> Set of window handles

  return {
    enabled: (prefs) => prefs.computerUse === true,
    definitions: () => computerToolDefinitions(),
    rule: () => COMPUTER_RULE,
    tools({ task, askPerson }) {
      const view = { scale: null, width: 0, height: 0 };

      async function shot() {
        const s = await desktop.request('screenshot', { maxWidth: 1280 });
        view.scale = s.width / s.screenWidth;
        view.width = s.width;
        view.height = s.height;
        return `data:image/jpeg;base64,${s.image}`;
      }

      async function scale() {
        if (view.scale === null) await shot();
        return view.scale;
      }

      async function toScreen(x, y) {
        if (!whole(x) || !whole(y)) throw new Error('x and y must be whole numbers: pixels in the latest screenshot.');
        const s = await scale();
        if (x < 0 || y < 0 || x >= view.width || y >= view.height) {
          throw new Error(`(${x}, ${y}) is outside the screenshot, which is ${view.width} by ${view.height} pixels.`);
        }
        return { x: Math.round(x / s), y: Math.round(y / s) };
      }

      async function guard(info, ctx, verb) {
        if (Number(info.pid) === appPid) {
          throw new Error("That is Nekuro's own window. You may not click or type in it; use another window.");
        }
        const kind = windowKind(info.process);
        if (!kind) return;
        let set = approved.get(task.id);
        if (!set) {
          set = new Set();
          approved.set(task.id, set);
        }
        if (set.has(String(info.hwnd))) return;
        const decision = await askAndWait({
          askPerson,
          emit: ctx.emit,
          callId: ctx.callId,
          name: 'computer-window',
          title: `Qwen wants to ${verb} in ${info.title || info.process} (${info.process})`,
          detail: kind === 'browser'
            ? 'This is a browser window, where you may be logged in. Allow Qwen to use this window for the rest of the task?'
            : 'This is a terminal window, where typed commands run on this PC. Allow Qwen to use this window for the rest of the task?',
          image: await shot(),
          signal: ctx.signal,
        });
        if (!decision.allowed) {
          throw new Error(decision.stopped ? 'Stopped by the person.' : `The person did not allow ${info.process} (${info.title}). Do not use that window in this task.`);
        }
        set.add(String(info.hwnd));
      }

      const act = (fn) => async ({ callId, args, signal, emit }) => {
        if (signal && signal.aborted) return { text: 'Stopped by the person.', failed: false };
        try {
          const locked = await desktop.request('locked');
          if (locked.locked) return { text: LOCKED, failed: true };
          if (typeof onActive === 'function') onActive(task.id);
          const text = await fn(args || {}, { callId, signal, emit });
          if (signal && signal.aborted) return { text: 'Stopped by the person.', failed: false };
          await sleep(500);
          return { text, failed: false, images: [await shot()] };
        } catch (err) {
          return { text: err && err.message ? err.message : String(err), failed: true };
        }
      };

      return new Map([
        ['computer_screenshot', act(async () => `The screen (${view.width || 'unknown'} by ${view.height || 'unknown'} pixels in the picture) follows.`)],
        ['computer_click', act(async (args, ctx) => {
          const p = await toScreen(args.x, args.y);
          await guard(await desktop.request('pointInfo', p), ctx, 'click');
          const button = ['left', 'right', 'middle'].includes(args.button) ? args.button : 'left';
          await desktop.request('click', { ...p, button, double: args.double === true });
          return `${args.double === true ? 'Double-clicked' : 'Clicked'} ${button} at (${args.x}, ${args.y}). The new screen follows.`;
        })],
        ['computer_type', act(async (args, ctx) => {
          if (typeof args.text !== 'string' || args.text === '') throw new Error('The text argument is missing. Give the text to type.');
          const focus = await desktop.request('focusInfo');
          await guard(focus, ctx, 'type');
          if (focus.password) {
            const decision = await askAndWait({
              askPerson, emit: ctx.emit, callId: ctx.callId, name: 'computer-password',
              title: `Qwen wants to type into a password field in ${focus.title || focus.process}`,
              detail: 'Allow this one time?', image: await shot(), signal: ctx.signal,
            });
            if (!decision.allowed) throw new Error(decision.stopped ? 'Stopped by the person.' : 'The person did not allow typing into the password field.');
          }
          await desktop.request('type', { text: args.text });
          return `Typed ${args.text.length} characters. The new screen follows.`;
        })],
        ['computer_key', act(async (args, ctx) => {
          if (typeof args.keys !== 'string' || args.keys.trim() === '') throw new Error('The keys argument is missing, for example "ctrl+s".');
          await guard(await desktop.request('focusInfo'), ctx, 'press keys');
          await desktop.request('key', { keys: args.keys });
          return `Pressed ${args.keys}. The new screen follows.`;
        })],
        ['computer_scroll', act(async (args, ctx) => {
          const p = await toScreen(args.x, args.y);
          if (args.direction !== 'up' && args.direction !== 'down') throw new Error('direction must be "up" or "down".');
          const amount = whole(args.amount) ? Math.min(Math.max(args.amount, 1), 20) : 5;
          await guard(await desktop.request('pointInfo', p), ctx, 'scroll');
          await desktop.request('scroll', { ...p, dy: args.direction === 'up' ? amount : -amount });
          return `Scrolled ${args.direction} ${amount} steps at (${args.x}, ${args.y}). The new screen follows.`;
        })],
        ['computer_drag', act(async (args, ctx) => {
          const a = await toScreen(args.x1, args.y1);
          const b = await toScreen(args.x2, args.y2);
          await guard(await desktop.request('pointInfo', a), ctx, 'drag');
          await desktop.request('drag', { x1: a.x, y1: a.y, x2: b.x, y2: b.y });
          return `Dragged from (${args.x1}, ${args.y1}) to (${args.x2}, ${args.y2}). The new screen follows.`;
        })],
      ]);
    },
    forgetTask: (taskId) => approved.delete(taskId),
  };
}

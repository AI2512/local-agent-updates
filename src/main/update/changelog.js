// changelog.js — what is new in each version, newest first, in words for the people
// who use the app. The window shows it once after an update (seen.js), Settings shows
// all of it, and scripts/release.mjs puts it into the update and on the release page.
//
// A version without an entry here cannot be released.

import { compareVersions } from './store.js';

export const CHANGELOG = [
  {
    version: '1.1.0',
    date: '2026-12-18',
    parts: [
      {
        title: 'New',
        items: [
          'The app is called Nekuro now and has a cat as its icon. Your tasks, your settings and the model stay as they are.',
          'A home screen: start a task, pick up where you left off, keep a to-do list and see how much Qwen has done. Ctrl+N brings you there.',
          'Change a message you have already sent, or go back to it. You can also undo the file changes Qwen made after it.',
          'A hacker look: type /matrix in the message box, or turn it on in Settings.',
          'When Qwen looks into a website, a panel shows what he has found out.',
          'After every update you see what has changed. You can read it again in Settings, under This app.',
        ],
      },
      {
        title: 'Better',
        items: [
          'Settings have four pages now and say in plain words what each switch does.',
          'Qwen skips the review when simple work is clearly finished. You can also turn the review off.',
          'The window has no title bar anymore, so there is more room for your work.',
          'The cat knows more tricks. Click him when he has nothing to do.',
          'The app calls your own browser by its real name.',
          'On the phone, the app opens on the home screen.',
        ],
      },
      {
        title: 'Fixed',
        items: [
          'Windows Defender could take one of the app\'s files for a virus and remove it. That file is written differently now.',
          'Setup asked some people to close the app although it was not open.',
          'If the window crashes, it loads again by itself.',
        ],
      },
      {
        title: 'Good to know',
        items: [
          'If Qwen uses your own browser: reload the extension once on the browser\'s extensions page. It is called Nekuro now too.',
          'The phone app is new as well. Send it to your phone from Settings, Phone, and install it over the old one.',
        ],
      },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-16',
    parts: [{ title: 'New', items: ['The app updates itself from now on.'] }],
  },
];

// Everything after the version from, up to the one that runs.
export function changesSince(from, version, log = CHANGELOG) {
  return log.filter((entry) => compareVersions(entry.version, from) > 0 && compareVersions(entry.version, version) <= 0);
}

// One line each, for the window that offers the update.
export const newsLines = (entry) => entry.parts.flatMap((part) => part.items);

// For the release page.
export const releaseText = (entry) => entry.parts.map((part) => `## ${part.title}\n\n${part.items.map((item) => `- ${item}`).join('\n')}`).join('\n\n');

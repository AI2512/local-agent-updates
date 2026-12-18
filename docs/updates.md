# Updates

## For everybody who has the app

The app looks for a new version when it opens and every six hours. When there is one, "Update to 1.1.0" appears in the top bar. A click shows what is new; "Update and restart" installs it in a few seconds. Tasks, settings and the model stay.

After the update the app opens with "Welcome to 1.1.0" and the list of what has changed. It comes once, until it is closed. Who skipped versions sees all of them, and who installs the app for the first time sees nothing. "What has changed" in Settings, under This app, shows every version again.

While Qwen works, nothing is interrupted: "Install it when he is done" waits for him. In Settings, "Updates" shows the version, looks right now, or stops looking by itself.

If a new version does not start, the one before comes back by itself and the app says so.

The app asks GitHub for the newest version. It sends nothing about the person or the PC; GitHub sees the internet address, like any web page does.

## For the maker: a new version

1. Write what is new into `src/main/update/changelog.js`, for the people who use the app. The window, the update and the GitHub page all take it from there.
2. `node scripts/release.mjs 1.1.0` makes the files in `dist-update\1.1.0` and gives the project this version.
3. `npm run setup` builds the Setup of this version.
4. `node scripts/release.mjs 1.1.0 --publish` uploads the Setup and the update.

It stops without an entry in the list, when it finds private data of this PC, when the version is not higher than the last one, or when the code was changed after the Setup was built.

- **The key.** Every update is signed with a key that lies outside the project (`KEY_FILE` in `scripts/release.mjs`). The apps accept nothing else. Never give it away and never put it on GitHub. Keep a copy on a USB stick: without it, the installed apps can never be updated again.
- **What is in an update:** the app's own code, about 0.4 MB. Not in it: the settings of a PC, Node, Electron. At the top there may only be what version 1.0.0 knows (`PARTS` in `bundle.js`): the apps out there refuse anything else. New files go into `src`.
- **A new Electron** needs a new Setup. The app then says so instead of offering the button.
- **People with a version before 1.0.0** run `Nekuro Update.exe` once (2.6 MB). It finds the installed app and keeps the tasks, the settings and the model. The new `Nekuro Setup.exe` over the old version does the same. `npm run setup` builds both. When the app lies in a folder only an administrator can change, both say so and ask for the rights.

## How it works

An update is a folder in the app's data (`%APPDATA%\local-agent\app\1.1.0`). `src/boot.js` starts the newest one that works; the installed version is always there as the last way back. `src/main/update/store.js` describes it.

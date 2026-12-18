# Nekuro

Nekuro is a desktop app for Windows that lets the Qwen4 model work in your project folders, on your own PC. You pick a folder and describe a task in plain words. Qwen reads files, proposes changes, runs commands and keeps going until the task is done. The model runs on your PC too, so your files and chats stay there unless you turn on something that uses the internet.

Up to version 1.0.0 it was called Local Agent.

## Install

Download [Nekuro-Setup.exe](https://github.com/AI2512/local-agent-updates/releases/latest/download/Nekuro-Setup.exe) and open it. When the app opens, it helps you download the model (about 35 GB).

Windows may say that it does not know the file, because it is not signed by a company. Choose "More info", then "Run anyway".

## Updates

You already have the app? Then you do not need to download anything here. It looks for new versions by itself and shows "Update to ..." when there is one. One click shows what is new, the next one installs it, and after that the app tells you what has changed. Tasks, settings and the model stay as they are.

Every update is signed. The app installs only what carries the right signature, and goes back to the version before if a new one does not start.

What is new in each version is under [Releases](https://github.com/AI2512/local-agent-updates/releases).

## What Qwen may do

- **Files:** only in folders you add yourself. You see every change before it is saved, unless you accept all changes in a task, and you can undo it.
- **Commands:** safe ones run by themselves, the others ask you first. You can let them run without asking; then Windows itself keeps them from changing anything outside the folder.
- **The whole PC, the web, the mouse and keyboard, your phone:** all off until you turn them on in Settings.

More about that is in [docs/phone-web-computer.md](docs/phone-web-computer.md).

## The source code

| Folder | What is in it |
|---|---|
| `src/core` | the agent itself: tools, the folder limit, the conversation with the model |
| `src/main` | the Electron side: tasks, commands, the browser, updates, remote control |
| `src/ui`, `src/remote-ui` | the window, and the same screens for the phone |
| `extension` | the browser extension |
| `android` | the phone app |
| `installer`, `scripts` | how the Setup, the updates and the phone app are built |
| `test` | the tests |

To run it from the source you need Windows, [Node 26](https://nodejs.org) and a running llama.cpp `llama-server`:

```
npm install
copy config\settings.example.json config\settings.json
npm start
```

Put your own paths into `config\settings.json` first: Node, Git, and the program or batch file that starts your model.

```
npm test
```

runs the tests. **Add to Start menu.cmd** builds the program and puts it into the Start menu. How the Setup is built is in [docs/setup.md](docs/setup.md), how a new version is made in [docs/updates.md](docs/updates.md), and the rules for the window are in [DESIGN.md](DESIGN.md).

The font is [Onest](src/ui/assets/fonts/Onest-OFL.txt) (SIL Open Font License), the icons are [Material icons](src/ui/assets/icons-license.txt) from Google (CC BY 4.0).

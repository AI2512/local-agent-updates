# Phone control, full access, web and computer use

Every switch is in Nekuro's **Settings** (the gear at the top right). All of them are off until you turn them on, and only the PC can change them.

## Full access
**Read the whole PC.** Qwen can list, read and search any file on the PC. Changes and commands still stay inside your folders.

He never reads:
- the Windows folder;
- browser passwords and cookies;
- SSH, GitHub, npm, AWS and Docker keys;
- Windows credentials;
- Telegram, Claude and wallet data;
- Nekuro's own data;
- `.env`, key, certificate and password-database files anywhere.

A "Full access" pill in the top bar shows while it is on.

## Commands and the folder lock
Every command Qwen runs is locked to his folder. Windows lets the command create, change and delete files only inside the task's folder (and a private temp folder of his). Anywhere else it gets "Access is denied", including your other files, your Documents and your Windows settings in the registry. It can still read files and use the internet.

What works under the lock:
- `curl`, `git` (also over HTTPS), `node`, `npm install` in the folder, `python`, `pip install` into a venv in the folder, and portable programs downloaded into the folder.

What does not:
- global installs (`npm -g`, installers that write to Program Files);
- Git's `bash`, `sh` and `ssh`, so `.sh` scripts, git hooks and git over SSH fail;
- changing a file you **moved** (not copied) into his folder from elsewhere on the same drive, because it keeps its old permissions. His commands can still read and copy it. Copy files in instead of moving them.

The lock can't cover USB sticks or network drives, so unplug those before leaving him alone. Changes made by commands are not in the Changes panel and can't be undone there.

**Run commands without asking** (Settings, Commands) runs every command without a card, and a task has no 60-step limit: it keeps going until it is done, gets stuck on the same failing call, or you press Stop. It is off by default. While it's on, a "Commands run without asking" pill shows in the top bar. If the lock ever fails to start, Settings says why, and commands ask first again.

**Allow all commands in this task**, on the command card, does the same for one task until you press **Stop** or Nekuro restarts.

Folders with read access still refuse commands.

### Leaving him alone for the night
1. Turn on **Run commands without asking**.
2. Turn **computer use** off: it controls your mouse and keyboard, so the folder lock can't contain it.
3. Unplug USB sticks.
4. If he may change files with his file tools, choose **Accept all in this task** on his first change card.
5. Keep the laptop plugged in with the lid **open**. Closing the lid or pressing the power button puts it to sleep, and that pauses Qwen.
6. Make the screen black: right-click the Nekuro icon in the tray and choose **Make the screen black (Qwen keeps working)**, or send `/screenoff` to the bot. A click or a key brings the screen back.

Why black instead of off: on a PC with modern standby, a screen that turns off puts Windows into a light sleep that pauses Qwen and breaks the phone link. So remote control keeps the screen on, and the black window keeps it dark. On an OLED panel black pixels are off, so it uses almost no power and nothing can burn in.

If Qwen's server crashes, `Start Qwen4.bat` starts it again by itself, up to 10 times, 30 seconds apart. With **Run commands without asking** on, the task then goes on by itself as soon as the model is ready, and the bot tells you. It gives up after 15 minutes without the model, or after 5 crashes in a row within 2 minutes each. **Don't continue** in the window calls it off.

His browser also works while other windows or the black screen cover it, and while it is minimized. (Before 2026-12-15 his clicks, typing and screenshots were lost then.)

He may give a command up to an hour (`timeout_seconds`); without that it stops after 2 minutes. He can look at .png and .jpg files in the folder, for example a screenshot of your game.

When Qwen4 does not start, the line above the message box says why.

The line above the message box says what he is doing right now, with the steps, the time, his writing speed and the graphics card's temperature. The temperature turns red at 87 °C or when the card slows down because of the heat.

## Web access
**Let Qwen use the web.** Choose one of two browsers.

**His own browser**
- A separate window you can watch, not logged in to anything.
- Downloads are saved into a `downloads` folder inside the task's folder, without asking (folders with edit access only).

**My browser** (the app shows its name, for example "My Chrome")
- Uses your own browser, where you are logged in, through the extension. It works in Chrome, Edge, Vivaldi, Brave, Opera and other browsers made from Chromium, not in Firefox.
- The app finds the name by itself: from the browser the extension is connected from, and before that from the default browser of Windows.
- Qwen works only in a window he opens, and asks you before he uses each site in a task.

To add the extension (once):
1. In your browser, open its extensions page (`chrome://extensions`, `edge://extensions`, `vivaldi://extensions`) and turn on **Developer mode**.
2. Choose **Load unpacked** and pick the folder shown in Settings (the `extension` folder of Nekuro).
3. Click the extension's icon and paste the key from Settings into it, then press **Save**. It says "Connected to Nekuro" when it works.

After a Nekuro update that changes the extension, press the extension's reload button on that page once.

Downloads Qwen starts in your browser are saved into `Downloads\Qwen\` first, then moved into the `downloads` folder inside the task's folder. Your own downloads are never touched.

## Computer use
**Let Qwen use the mouse and keyboard.**
- While he works, Nekuro minimizes itself and a bar at the top of the screen says "Qwen is using the computer".
- To stop him, use **Stop** on that bar, **Ctrl+Alt+Q**, or Stop on the phone.
- He asks you before he clicks or types in a browser or a terminal window, and every time he types into a password field.
- He can't touch Nekuro's own windows.
- The screen must be unlocked. With remote control on, the PC and its display stay awake, so it doesn't lock by itself. Closing the laptop lid still puts it to sleep.

## Phone control
### Set up the Telegram bot (once, 2 minutes)
1. In Telegram, open **@BotFather** and send `/newbot`. Give it a name, and a username that ends in `bot`.
2. BotFather sends a token like `123456789:AA…`. In Settings → Remote control, paste it and press **Connect**.
3. Open your new bot in Telegram and send `/start`. Settings shows "Telegram: connected to @yourbot".

### Install the app on your phone (once)
1. Turn on **Control Nekuro from my phone**.
2. Press **Send the app to my phone**. `Nekuro.apk` arrives in your Telegram chat.
3. Open it on the phone and install it. Android asks you to allow installing from Telegram the first time.

### Pair the phone (once)
- Press **Pair a phone** and scan the QR code with the phone's camera.
- Or press **Send pairing link to Telegram** and open the link on the phone.

The code works once, for 5 minutes.

### Bot commands (from your phone)
- `/link`: the address of your PC right now.
- `/pair`: a fresh pairing link (works once, 5 minutes). Use it for a new phone, or after "Remove".
- `/app`: the Android app file.

The bot answers only your own chat. The first private message anyone sends it becomes that chat.

### Daily use
- Each time remote control starts, the PC gets a new private address, and the bot sends it to you. Tap the link, or open the app: it remembers the last address.
- In the app you see your tasks with Qwen's live text. You can start tasks, send messages and pictures, approve or refuse his requests, look at changes, stop him, and start Qwen4.
- The bot also tells you when a task is done, and when he waits for your OK while the app is closed.

### Behind the scenes
- **No router changes:** the PC reaches the phone through a Cloudflare tunnel (`cloudflared`), so no ports are opened on your router.
- **Your PC proves who it is:** before the app sends its key, it checks that the address really is your PC, using the key it recorded at pairing.
- **Lockout:** wrong keys from one address lock that address out for 10 minutes.
- **Removing a phone:** remove it in Settings and it is refused at once.

## Later: fixed address
Today the address changes every time. To get a fixed one later, we can put a small page on a host. The PC posts its current address there, and the app looks it up by itself.

## While Qwen works

- **Write to him any time.** Type and press Enter: your message waits at the end of the chat and he reads it after the step he is on. He may read the conversation again first, which can take a minute or two in a long chat.
- **A second task waits in line.** Send it in another task and it starts by itself when Qwen is free. The left column shows its place. After Stop the line waits until you press "Start it".
- **Windows notifications** tell you when he is done, had to stop or needs your OK, unless the window is in front. Settings, Notifications.

## Night mode

The moon in the top bar (or the icon next to the clock) opens it. It looks at what could go wrong first: commands that would wait for you, the battery, Windows updates, the free space. Then Qwen works until the time you chose, with a black screen.

Every minute it looks at the heat, the model, the disk and whether anything still moves. Problems come to your Telegram at once. It never stops or starts a task. In the morning, or when all work is done, the app shows a summary; every summary is also kept in `%APPDATA%\local-agent\nights`.

## Long chats

A long chat opens with its last messages; scroll up and the earlier ones come. Ctrl+F finds words in the chat, newest first, and "All chats" searches every task.

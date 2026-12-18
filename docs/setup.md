# Installing Nekuro and Qwen4

There are two steps: the app, then the model.

## 1. The app

Open `Nekuro Setup.exe`. It asks for a folder and whether you want a desktop icon, then adds Nekuro to the Start menu. It needs no administrator rights and no other programs.

Windows may say "Windows protected your PC", because the installer has no paid certificate. Choose "More info", then "Run anyway".

## 2. The model

Nekuro opens the page "Set up Qwen" by itself.

1. **Model.** Uncensored rarely refuses a request. Original is Qwen4 35B A3B as its makers released it. Each is about 35 GB.
2. **Picture input** (0.9 GB) lets Qwen look at pictures and at his own screenshots. You can add it later.
3. **Folder.** It suggests the disk with the most room. When the folder already has other files, the model gets its own `Qwen4` folder in it.
4. **Download and set up.** It downloads llama.cpp (the program that runs the model) from GitHub and the model from Hugging Face, checks every file, connects Qwen to the app, starts him and waits for his first answer.

You can pause, close the app or lose the connection: the download goes on from where it was. While it runs you can put the page aside; the button in the top bar shows how far it is.

If you already have a folder with a `Start Qwen4.bat`, choose "I already have a Qwen4 folder". Nothing is downloaded then.

## What the PC needs

- Windows 10 (version 1809 or newer) or Windows 11, 64-bit.
- About 32 GB of RAM and an NVIDIA card with 8 GB. The page warns about less, but lets you try.
- AMD and Intel cards should work through Vulkan. This was never tested.
- About 40 GB of free space.

## Later

- **Another model or picture input:** Settings, then "Change the model or picture input". The two models share a file, so the second one downloads only 22 GB. Switching waits until no task is running.
- **A newer version of the app:** open the new `Nekuro Setup.exe`. Your tasks and the model stay.
- **Removing it:** Windows Settings, Installed apps. It asks whether the model and your tasks go too.

## Not included

- Git: used when it is installed.
- `cloudflared`: needed only for remote control from the phone.

## Building the installer

Install Inno Setup 6, then run `npm run setup` in the project folder. The result is `dist-setup\Nekuro Setup.exe`. The build stops when it finds a path, a name, a token or a phone link of this PC in the files.

The fixed versions and checksums of everything that is downloaded are in `src/main/setup/catalog.js`.

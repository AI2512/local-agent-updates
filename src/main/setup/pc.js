// pc.js — what this PC has, for "Set up Qwen": the graphics card, the memory,
// the processor and the disks, and what follows from them: which llama.cpp to
// download, how many processor threads to use and what to warn about.
//
// The app was tuned on 8 GB of graphics memory and 32 GB of RAM. Less is a
// warning, never a refusal: the person may know better.

import fs from 'node:fs/promises';
import path from 'node:path';

const win = path.win32;
const GB = 1024 ** 3;
const WANT_VRAM_MB = 7600; // a card sold as 8 GB shows a little less
const WANT_RAM = 30 * GB; // 32 GB minus what the PC keeps for itself
const ASK = [
  '$ErrorActionPreference="SilentlyContinue"',
  '$c=Get-CimInstance Win32_Processor',
  '$v=Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }',
  '@{ cores=[int](($c | Measure-Object NumberOfCores -Sum).Sum); cards=@($v) } | ConvertTo-Json -Compress',
].join('; ');

function run(execFile, file, args) {
  return new Promise((resolve) => {
    try {
      execFile(file, args, { windowsHide: true, timeout: 15000 }, (err, stdout) => resolve(err ? null : String(stdout)));
    } catch {
      resolve(null);
    }
  });
}

// "NVIDIA GeForce RTX 5060 Laptop GPU, 591.86, 8151" → its parts, or null.
export function parseNvidia(text) {
  const parts = String(text || '').split('\n')[0].split(',').map((p) => p.trim());
  if (parts.length < 3 || !(Number(parts[2]) > 0)) return null;
  return { name: parts[0], driver: parseFloat(parts[1]) || 0, memoryMb: Number(parts[2]) };
}

// The llama.cpp for this card. CUDA 13 needs driver 580, CUDA 12.4 needs 551.61.
// The RTX 50 cards are newer than CUDA 12.4: with an old driver they get Vulkan.
export function pickRuntime(nvidia) {
  if (!nvidia) return 'vulkan';
  if (nvidia.driver >= 580) return 'cuda13';
  if (nvidia.driver >= 551.61 && !/RTX (PRO )?50\d0/i.test(nvidia.name)) return 'cuda12';
  return 'vulkan';
}

// Big cores do the work; using every core makes the model slower, not faster.
export function pickThreads(cores) {
  if (!(cores > 0)) return 8;
  return cores <= 8 ? cores : Math.min(16, Math.round((cores * 2) / 3));
}

// With enough RAM the model is loaded completely, which is how this app was tuned.
// With less, Windows reads it from the disk as needed: slower, but it can start.
export const pickLoadMode = (ram) => (ram < 26 * GB ? 'auto' : 'none');

export function warningsFor({ nvidia, cards, ram }) {
  const list = [];
  if (!nvidia) {
    list.push(cards.length > 0
      ? `${cards[0]} is not an NVIDIA card. Qwen4 should run on it, but this was never tested and can be slow.`
      : 'No graphics card was found. Qwen4 will be very slow.');
  } else {
    if (nvidia.memoryMb < WANT_VRAM_MB) list.push(`The graphics card has ${Math.round(nvidia.memoryMb / 1024)} GB of memory. Qwen4 was tuned for 8 GB, so it will be slower.`);
    if (nvidia.driver < 580) list.push('The NVIDIA driver is old. Update it first: Qwen4 is much faster with a new one.');
  }
  if (ram < WANT_RAM) list.push(`This PC has ${Math.round(ram / GB)} GB of RAM. Qwen4 needs about 32 GB: with less it can be very slow or not start.`);
  return list;
}

export async function readPc({ execFile, totalmem, env = process.env }) {
  const powershell = win.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const [smi, cim] = await Promise.all([
    run(execFile, 'nvidia-smi.exe', ['--query-gpu=name,driver_version,memory.total', '--format=csv,noheader,nounits']),
    run(execFile, powershell, ['-NoProfile', '-NonInteractive', '-Command', ASK]),
  ]);
  const nvidia = parseNvidia(smi);
  let cores = 0;
  let cards = [];
  try {
    const data = JSON.parse(cim);
    cores = Number(data.cores) || 0;
    cards = [].concat(data.cards || []).filter((c) => typeof c === 'string' && c !== '' && !/basic (display|render)|remote|virtual|mirror/i.test(c));
  } catch {
    // No answer: the safe values below.
  }
  const ram = totalmem();
  return {
    card: nvidia ? nvidia.name : cards[0] || null,
    cardMemoryMb: nvidia ? nvidia.memoryMb : null,
    ram,
    runtime: pickRuntime(nvidia),
    threads: pickThreads(cores),
    loadMode: pickLoadMode(ram),
    warnings: warningsFor({ nvidia, cards, ram }),
  };
}

export async function freeSpace(folder) {
  // The folder may not exist yet: its nearest existing parent has the same disk.
  for (let dir = folder; ; dir = win.dirname(dir)) {
    try {
      const s = await fs.statfs(dir);
      return s.bavail * s.bsize;
    } catch {
      if (win.dirname(dir) === dir) return null;
    }
  }
}

// The drive with the most room. Network and USB drives are the person's choice,
// not the suggestion, but Windows does not say which is which without asking;
// the folder is shown and can be changed.
export async function suggestFolder(env = process.env) {
  let best = null;
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const free = await fs.statfs(`${letter}:\\`).then((s) => s.bavail * s.bsize, () => null);
    if (free !== null && (best === null || free > best.free)) best = { letter, free };
  }
  const system = (env.SystemDrive || 'C:').slice(0, 1).toUpperCase();
  if (best === null || best.letter === system) return win.join(env.USERPROFILE || 'C:\\', 'Qwen4');
  return `${best.letter}:\\Qwen4`;
}

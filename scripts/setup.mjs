// setup.mjs — builds "Nekuro Setup.exe" and "Nekuro Update.exe" into
// dist-setup\. The Update is the small one, for people who have the app already.
//
//   npm run setup
//
// It packs the app like scripts/package.mjs, but into its own folder, so the
// app in dist\ can stay open. Then it gives that copy what another PC
// needs: Node next to the app and settings without a path of this laptop. The
// copy is searched for private data before Inno Setup makes one .exe from it.

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { FOLDER_NAME, buildPackage } from './package.mjs';

const run = promisify(execFile);
// The Visual C++ runtime llama.cpp needs; a new Windows may not have it. Microsoft
// allows shipping these files next to a program.
export const LIBRARIES = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];
export const INSTALLED_SETTINGS = { installed: true, nodePath: 'runtime\\node.exe', nodeMajor: 26, modelUrl: 'http://127.0.0.1:8080' };

// What must never be in the installer. words: more to look for, such as the
// name of the person who builds it.
export function privatePatterns(words = []) {
  const literal = (w) => new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  return [
    /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/, // a Telegram bot token
    /https:\/\/[a-z0-9]+(-[a-z0-9]+){2,}\.trycloudflare\.com/, // a phone link
    /[A-Z]:\\{1,2}(Users\\{1,2}(?!Public|Default|me\b)[^\\"'<>|\s]+|LocalAI)/i, // a path of this PC
    ...words.filter((w) => w && w.length >= 4).map(literal),
  ];
}

// The files of the app (not Electron's own) that match, as "file: match".
export async function findPrivate(dir, patterns) {
  const found = [];
  for (const entry of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name === 'node.exe' || LIBRARIES.includes(entry.name)) continue;
    const file = path.join(entry.parentPath, entry.name);
    const text = await fs.readFile(file, 'latin1');
    for (const pattern of patterns) {
      const match = pattern.exec(text);
      if (match) found.push(`${path.relative(dir, file)}: ${match[0].slice(0, 60)}`);
    }
  }
  return found;
}

export async function prepareSource({ projectDir, outDir, electronDir, nodeExe, librariesDir, words = [], log = () => {} }) {
  const built = await buildPackage({ projectDir, distDir: outDir, electronDir, log });
  if (!built.ok) throw new Error(built.reason);
  const sourceDir = path.join(outDir, FOLDER_NAME);
  const appDir = path.join(sourceDir, 'resources', 'app');
  await fs.writeFile(path.join(appDir, 'config', 'settings.json'), `${JSON.stringify(INSTALLED_SETTINGS, null, 2)}\n`);
  await fs.mkdir(path.join(appDir, 'runtime'), { recursive: true });
  await fs.copyFile(nodeExe, path.join(appDir, 'runtime', 'node.exe'));
  await fs.copyFile(path.join(path.dirname(nodeExe), 'LICENSE'), path.join(appDir, 'runtime', 'LICENSE'));
  await fs.mkdir(path.join(appDir, 'runtime', 'msvc'), { recursive: true });
  for (const name of LIBRARIES) await fs.copyFile(path.join(librariesDir, name), path.join(appDir, 'runtime', 'msvc', name));
  const found = await findPrivate(appDir, privatePatterns(words));
  if (found.length > 0) throw new Error(`Private data would go into the installer:\n${found.join('\n')}`);
  return sourceDir;
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const projectDir = path.resolve(path.dirname(self), '..');
  const outDir = path.join(projectDir, 'dist-setup');
  try {
    const settings = JSON.parse(await fs.readFile(path.join(projectDir, 'config', 'settings.json'), 'utf8'));
    const { version } = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf8'));
    const iscc = [process.env.ISCC, path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe'), 'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe'].filter(Boolean);
    let compiler = null;
    for (const p of iscc) if (compiler === null && await fs.stat(p).then(() => true, () => false)) compiler = p;
    if (compiler === null) throw new Error('Inno Setup 6 was not found. Install it, or set ISCC to its ISCC.exe.');
    const at = Date.now();
    await fs.rm(path.join(outDir, 'setup.json'), { force: true });
    const sourceDir = await prepareSource({
      projectDir, outDir, nodeExe: settings.nodePath, librariesDir: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), electronDir: path.join(projectDir, 'node_modules', 'electron', 'dist'),
      words: [process.env.USERNAME], log: console.log,
    });
    const electron = (await fs.readFile(path.join(sourceDir, 'version'), 'utf8')).trim().replace(/^v/, '');
    for (const [script, result] of [['update.iss', 'Nekuro Update.exe'], ['local-agent.iss', 'Nekuro Setup.exe']]) {
      console.log(`Making ${result}...`);
      await run(compiler, ['/Qp', `/DAppVersion=${version}`, `/DElectronVersion=${electron}`, `/DSourceDir=${sourceDir}`, `/DOutputDir=${outDir}`, path.join(projectDir, 'installer', script)], { maxBuffer: 1 << 26 });
      console.log(path.join(outDir, result));
    }
    // scripts/release.mjs publishes only a Setup of the same version and code.
    await fs.writeFile(path.join(outDir, 'setup.json'), JSON.stringify({ version, at }));
  } catch (err) {
    console.error([err.message, err.stdout, err.stderr].filter(Boolean).join('\n'));
    process.exit(1);
  }
}

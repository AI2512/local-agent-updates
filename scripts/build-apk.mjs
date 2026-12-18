// build-apk.mjs — builds the Android app, dist\Nekuro.apk, from android\.
//
// No Gradle and no downloads: only the Android SDK and the JDK that came with
// Android Studio, both already on this PC.
//
//   1. icons     the launcher PNGs, drawn by make-icon.mjs, next to a copy of android\res
//   2. compile   aapt2 compile of the resources
//   3. link      aapt2 link: manifest and resources into an APK without code, plus R.java
//   4. javac     android\src and R.java against android.jar
//   5. d8        the classes into classes.dex
//   6. dex       classes.dex added to the APK (a small zip append, below)
//   7. zipalign  4-byte alignment, which Android requires
//   8. sign      apksigner, v2 and v3, with android\keystore\release.jks
//   9. verify    apksigner verify
//
// The keystore is made once by keytool, with a random password kept in
// android\keystore\password.txt, and reused after that: Android installs an
// update only when it is signed with the same key. Everything in between
// lives in android\build\, which each run starts afresh.
//
// node scripts/build-apk.mjs           writes dist\Nekuro.apk
// node scripts/build-apk.mjs --debug   writes dist\Nekuro-debug.apk, debuggable
//                                      (WebView remote debugging on)

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { drawIcon, encodePng, crc32 } from './make-icon.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID = path.join(ROOT, 'android');
const BUILD = path.join(ANDROID, 'build');
const KEYSTORE = path.join(ANDROID, 'keystore', 'release.jks');
const PASSWORD_FILE = path.join(ANDROID, 'keystore', 'password.txt');
const KEY_ALIAS = 'localagent';
const PASSWORD_ENV = 'LOCAL_AGENT_KEYSTORE_PASSWORD';

const JDK = 'C:\\Program Files\\Android\\Android Studio\\jbr';
const SDK = path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk');
const BUILD_TOOLS = path.join(SDK, 'build-tools', '35.0.0');
const ANDROID_JAR = path.join(SDK, 'platforms', 'android-35', 'android.jar');

const TOOLS = {
  java: path.join(JDK, 'bin', 'java.exe'),
  javac: path.join(JDK, 'bin', 'javac.exe'),
  keytool: path.join(JDK, 'bin', 'keytool.exe'),
  aapt2: path.join(BUILD_TOOLS, 'aapt2.exe'),
  zipalign: path.join(BUILD_TOOLS, 'zipalign.exe'),
  // d8.bat and apksigner.bat only start these jars; calling java directly
  // avoids running .bat files from Node.
  d8: path.join(BUILD_TOOLS, 'lib', 'd8.jar'),
  apksigner: path.join(BUILD_TOOLS, 'lib', 'apksigner.jar'),
  androidJar: ANDROID_JAR,
};

const APP = { minSdk: '26', targetSdk: '35', versionCode: '2', versionName: '1.1' };
const ICON_SIZES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const STEPS = 9;

class BuildError extends Error {
  constructor(message, output = '') {
    super(message);
    this.output = output;
  }
}

let stepNumber = 0;
function step(text) {
  stepNumber += 1;
  console.log(`[${stepNumber}/${STEPS}] ${text}`);
}

// run(file, args) — runs one tool and returns what it printed. A tool that
// fails throws, with everything it printed, so the reason is on screen.
function run(file, args, extraEnv = {}) {
  const result = spawnSync(file, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, JAVA_HOME: JDK, ...extraEnv },
    windowsHide: true,
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  const name = path.basename(file);
  if (result.error) throw new BuildError(`${name} did not start: ${result.error.message}`);
  if (result.status !== 0) throw new BuildError(`${name} ${args[0]} failed with exit code ${result.status}`, output);
  return output;
}

// Prints a tool's warnings, indented under its step.
function showOutput(output) {
  if (output) console.log(output.split(/\r?\n/).map((line) => `      ${line}`).join('\n'));
}

async function exists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

async function listFiles(dir, extension) {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

async function checkTools() {
  const missing = [];
  for (const file of Object.values(TOOLS)) if (!(await exists(file))) missing.push(file);
  if (missing.length) throw new BuildError(`These build tools are missing:\n  ${missing.join('\n  ')}`);
}

// ---------------------------------------------------------------- zip

// appendToZip(zip, name, data) — the zip with one more file, deflated. The
// existing entries and their offsets stay exactly as they are (aapt2 keeps
// resources.arsc stored, which Android 11 and later require); only the new
// entry goes between them and a rewritten central directory.
export function appendToZip(zip, name, data) {
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new BuildError('The linked APK is not a zip file.');
  const count = zip.readUInt16LE(end + 10);
  const directorySize = zip.readUInt32LE(end + 12);
  const directoryOffset = zip.readUInt32LE(end + 16);

  const fileName = Buffer.from(name, 'utf8');
  const packed = zlib.deflateRawSync(data, { level: 9 });
  const crc = crc32(data);
  const DOS_DATE = 0x21; // 1980-01-01, time 00:00

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version needed: 2.0
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt16LE(DOS_DATE, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(fileName.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4); // made by
  central.writeUInt16LE(20, 6); // needed
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(DOS_DATE, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  central.writeUInt32LE(directoryOffset, 42); // the new local header goes where the directory was

  const record = Buffer.from(zip.subarray(end, end + 22));
  record.writeUInt16LE(count + 1, 8);
  record.writeUInt16LE(count + 1, 10);
  record.writeUInt32LE(directorySize + central.length + fileName.length, 12);
  record.writeUInt32LE(directoryOffset + local.length + fileName.length + packed.length, 16);
  record.writeUInt16LE(0, 20); // no comment

  return Buffer.concat([
    zip.subarray(0, directoryOffset),
    local, fileName, packed,
    zip.subarray(directoryOffset, directoryOffset + directorySize),
    central, fileName,
    record,
  ]);
}

// ---------------------------------------------------------------- keystore

// The signing password: made once with the keystore, read back after that.
async function ensureKeystore() {
  let password = (await exists(PASSWORD_FILE)) ? (await fs.readFile(PASSWORD_FILE, 'utf8')).trim() : '';
  if (await exists(KEYSTORE)) {
    if (!password) {
      throw new BuildError(`${KEYSTORE} exists but ${PASSWORD_FILE} is missing or empty. ` +
        'Restore the password file. (A new keystore would mean uninstalling the app on every phone.)');
    }
    return password;
  }
  await fs.mkdir(path.dirname(KEYSTORE), { recursive: true });
  if (!password) {
    password = crypto.randomBytes(24).toString('base64url');
    await fs.writeFile(PASSWORD_FILE, `${password}\n`);
  }
  console.log(`      making the signing key, once: ${KEYSTORE}`);
  // PKCS12 keeps one password for the store and the key.
  run(TOOLS.keytool, [
    '-genkeypair', '-noprompt',
    '-keystore', KEYSTORE, '-storetype', 'PKCS12', '-storepass:env', PASSWORD_ENV,
    '-alias', KEY_ALIAS, '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
    '-dname', 'CN=Local Agent',
  ], { [PASSWORD_ENV]: password });
  return password;
}

// ---------------------------------------------------------------- build

async function build({ debug }) {
  const output = path.join(ROOT, 'dist', debug ? 'Nekuro-debug.apk' : 'Nekuro.apk');
  await checkTools();
  await fs.rm(BUILD, { recursive: true, force: true });
  const dirs = {
    res: path.join(BUILD, 'res'),
    gen: path.join(BUILD, 'gen'),
    classes: path.join(BUILD, 'classes'),
    dex: path.join(BUILD, 'dex'),
  };
  for (const dir of Object.values(dirs)) await fs.mkdir(dir, { recursive: true });

  step('Drawing the launcher icons');
  await fs.cp(path.join(ANDROID, 'res'), dirs.res, { recursive: true });
  for (const [density, size] of Object.entries(ICON_SIZES)) {
    const dir = path.join(dirs.res, `mipmap-${density}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'ic_launcher.png'), encodePng(size, size, drawIcon(size, { tile: true })));
  }

  step('Compiling resources (aapt2 compile)');
  const compiled = path.join(BUILD, 'resources.zip');
  showOutput(run(TOOLS.aapt2, ['compile', '--dir', dirs.res, '-o', compiled]));

  step('Linking manifest and resources (aapt2 link)');
  const linked = path.join(BUILD, 'app.linked.apk');
  showOutput(run(TOOLS.aapt2, [
    'link', '-o', linked,
    '-I', ANDROID_JAR,
    '--manifest', path.join(ANDROID, 'AndroidManifest.xml'),
    '--java', dirs.gen,
    '--min-sdk-version', APP.minSdk, '--target-sdk-version', APP.targetSdk,
    '--version-code', APP.versionCode, '--version-name', APP.versionName,
    ...(debug ? ['--debug-mode'] : []),
    compiled,
  ]));

  step('Compiling Java (javac)');
  const sources = [
    ...(await listFiles(path.join(ANDROID, 'src'), '.java')),
    ...(await listFiles(dirs.gen, '.java')),
  ];
  showOutput(run(TOOLS.javac, [
    '--release', '11', '-encoding', 'UTF-8', '-Xlint:-options',
    '-classpath', ANDROID_JAR, '-d', dirs.classes, ...sources,
  ]));

  step('Converting to dex (d8)');
  const classes = await listFiles(dirs.classes, '.class');
  showOutput(run(TOOLS.java, [
    '-Xmx1024M', '-cp', TOOLS.d8, 'com.android.tools.r8.D8',
    debug ? '--debug' : '--release', '--min-api', APP.minSdk, '--lib', ANDROID_JAR,
    '--output', dirs.dex, ...classes,
  ]));

  step('Adding classes.dex to the APK');
  const unaligned = path.join(BUILD, 'app.unaligned.apk');
  const dex = await fs.readFile(path.join(dirs.dex, 'classes.dex'));
  await fs.writeFile(unaligned, appendToZip(await fs.readFile(linked), 'classes.dex', dex));

  step('Aligning (zipalign)');
  const aligned = path.join(BUILD, 'app.aligned.apk');
  showOutput(run(TOOLS.zipalign, ['-p', '-f', '4', unaligned, aligned]));

  step('Signing (apksigner)');
  const password = await ensureKeystore();
  await fs.mkdir(path.dirname(output), { recursive: true });
  showOutput(run(TOOLS.java, [
    '-jar', TOOLS.apksigner, 'sign',
    '--ks', KEYSTORE, '--ks-key-alias', KEY_ALIAS,
    '--ks-pass', `env:${PASSWORD_ENV}`, '--key-pass', `env:${PASSWORD_ENV}`,
    '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true',
    '--v3-signing-enabled', 'true', '--v4-signing-enabled', 'false',
    '--out', output, aligned,
  ], { [PASSWORD_ENV]: password }));

  step('Verifying the signature (apksigner verify)');
  showOutput(run(TOOLS.java, ['-jar', TOOLS.apksigner, 'verify', output]));

  const { size } = await fs.stat(output);
  console.log(`Wrote ${output} (${Math.round(size / 1024)} KB)`);
  return output;
}

// ---------------------------------------------------------------- main

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  try {
    await build({ debug: process.argv.includes('--debug') });
  } catch (err) {
    console.error(`\nThe APK build failed: ${err.message}`);
    if (err.output) console.error(err.output);
    else if (!(err instanceof BuildError)) console.error(err.stack);
    process.exitCode = 1;
  }
}

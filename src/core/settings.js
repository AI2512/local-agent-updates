// settings.js — fixed paths and addresses the app needs.
//
// config/settings.json holds absolute paths for this laptop. loadSettings
// reads it, checks every value is present, has the right type and that the
// files it points at really exist. Expected problems come back as
// { ok: false, reason } so the window can show them.
//
// An installed app (Nekuro Setup.exe) has "installed": true there instead of
// this laptop's paths: its Node lies next to the app, Git is used when the PC has
// it, and the model starter is the one "Set up Qwen" connected (chosenStarter).
// Until there is one, the settings are fine but needsModel is true.

import fs from 'node:fs/promises';
import path from 'node:path';

const MODEL_URL = /^http:\/\/127\.0\.0\.1:([0-9]{1,5})$/;

async function isFile(p) {
  try {
    const stat = await fs.stat(p);
    return stat.isFile();
  } catch {
    return false;
  }
}

function isPath(value) {
  return typeof value === 'string' && value.length > 0 && path.win32.isAbsolute(value);
}

function modelUrlProblem(value) {
  if (typeof value !== 'string' || value.length === 0) return 'settings.modelUrl is missing or is not text.';
  const match = MODEL_URL.exec(value);
  if (!match) return 'settings.modelUrl must be http://127.0.0.1:<port>, for example http://127.0.0.1:8080.';
  const port = Number(match[1]);
  if (port < 1 || port > 65535) return `settings.modelUrl has the port ${match[1]}, which is not a port number.`;
  return null;
}

export async function loadSettings(file, { chosenStarter = null, findGit = async () => '' } = {}) {
  if (typeof file !== 'string' || file.length === 0) {
    return { ok: false, reason: 'No settings file was given.' };
  }

  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    const what = err && err.code === 'ENOENT' ? 'it does not exist' : err && err.message;
    return { ok: false, reason: `The settings file ${file} could not be read: ${what}.` };
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: `The settings file ${file} is not valid JSON.` };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, reason: `The settings file ${file} does not contain an object.` };
  }

  const installed = data.installed === true;
  if (installed) {
    const appDir = path.win32.dirname(path.win32.dirname(file));
    if (typeof data.nodePath === 'string') data.nodePath = path.win32.resolve(appDir, data.nodePath);
    data.gitPath = await findGit();
  }
  if (chosenStarter !== null) data.modelStarter = chosenStarter;
  const optional = installed ? ['gitPath', 'modelStarter'] : [];

  const settings = {};

  for (const key of ['nodePath', 'gitPath', 'modelStarter']) {
    const value = data[key];
    if (optional.includes(key) && !value) {
      settings[key] = '';
      continue;
    }
    if (typeof value !== 'string' || value.length === 0) {
      return { ok: false, reason: `settings.${key} is missing or is not a path.` };
    }
    if (!path.win32.isAbsolute(value)) {
      return { ok: false, reason: `settings.${key} must be an absolute path, but it is "${value}".` };
    }
    if (!(await isFile(value))) {
      return { ok: false, reason: `settings.${key} points at ${value}, and that file does not exist.` };
    }
    settings[key] = value;
  }

  const nodeMajor = data.nodeMajor;
  if (typeof nodeMajor !== 'number' || !Number.isInteger(nodeMajor) || nodeMajor < 1) {
    return { ok: false, reason: 'settings.nodeMajor is missing or is not a whole number.' };
  }
  settings.nodeMajor = nodeMajor;

  const urlProblem = modelUrlProblem(data.modelUrl);
  if (urlProblem) return { ok: false, reason: urlProblem };
  settings.modelUrl = data.modelUrl;

  return { ok: true, settings, needsModel: settings.modelStarter === '' };
}
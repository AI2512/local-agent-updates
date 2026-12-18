// links.js — a folder full of links for the tests of the folder limit, made fresh in the
// temporary folder: git cannot store junctions. After the tests it is removed.
//
//   root\inner\file.txt, root\.git\config   normal files
//   jin -> root\inner          jgit -> root\.git          jchain -> jdead
//   jout -> a folder outside the root with secret.txt     jdead, inner\jdead2 -> one that does not exist
//   loopa <-> loopb            jmid -> jout\sub           jmid2 -> jdead\sub

import { after } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const win = path.win32;

export async function makeLinks() {
  const base = await fs.realpath(await fs.mkdtemp(win.join(os.tmpdir(), 'la-links-')));
  after(() => fs.rm(base, { recursive: true, force: true }));
  const links = win.join(base, 'links');
  const root = win.join(links, 'root');
  const outside = win.join(base, 'outside');
  const missing = win.join(base, 'missing');
  for (const dir of [win.join(root, 'inner'), win.join(root, '.git'), outside]) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(win.join(root, 'inner', 'file.txt'), 'inner file\n');
  await fs.writeFile(win.join(root, '.git', 'config'), '[core]\n\tx = 1\n');
  await fs.writeFile(win.join(outside, 'secret.txt'), 'secret\n');
  const at = (...names) => win.join(root, ...names);
  for (const [link, target] of [
    [at('jin'), at('inner')], [at('jgit'), at('.git')], [at('jout'), outside], [at('jdead'), missing], [at('jchain'), at('jdead')],
    [at('inner', 'jdead2'), missing], [at('loopa'), at('loopb')], [at('loopb'), at('loopa')], [at('jmid'), at('jout', 'sub')], [at('jmid2'), at('jdead', 'sub')],
  ]) await fs.symlink(target, link, 'junction');
  return { links, root };
}

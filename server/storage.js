// Where events and the admin login are kept. By default this is a folder outside the app, so
// that putting a new version of the app in place can never delete them.
import os from 'node:os';
import path from 'node:path';
import { access, constants, copyFile, mkdir, readdir, stat } from 'node:fs/promises';

const OURS = /^(\d{6}|admin)\.json$/;
const list = async dir => { try { return (await readdir(dir)).filter(f => OURS.test(f)); } catch { return []; } };

async function usable(dir) {
  try { await mkdir(dir, { recursive: true, mode: 0o700 }); await access(dir, constants.R_OK | constants.W_OK); return true; } catch { return false; }
}

/** The first time the outside folder is used, bring along what the app saved in its own folder before. */
async function bringAlong(from, to) {
  if ((await list(to)).length) return 0;
  const files = await list(from);
  for (const f of files) await copyFile(path.join(from, f), path.join(to, f), constants.COPYFILE_EXCL);
  return files.length;
}

/** Returns { dir, moved, risk }. risk is a sentence when an update could still delete the events. */
export async function openStorage(root, env = process.env, { home = os.homedir, container = '/.dockerenv' } = {}) {
  const inside = path.join(root, 'data');
  let dir = env.DATA_DIR && path.resolve(env.DATA_DIR), moved = 0;
  if (dir) await mkdir(dir, { recursive: true }); // a folder that was asked for but cannot be used is an error
  else {
    let outside; try { outside = path.join(home(), '.sasmeter'); } catch {}
    if (outside && await usable(outside)) { dir = outside; moved = await bringAlong(inside, dir); }
    else { dir = inside; await mkdir(dir, { recursive: true }); }
  }
  let risk = '';
  const within = path.relative(path.resolve(root), dir);
  if (!within.startsWith('..') && !path.isAbsolute(within)) risk = 'Events are saved inside the app’s own folder, so updating the app can delete them. Set DATA_DIR to a folder outside it.';
  else if (await stat(container).catch(() => null) && (await stat(dir)).dev === (await stat('/')).dev) risk = 'Events are saved inside the container, so updating the app deletes them. Attach a volume and set DATA_DIR to it.';
  return { dir, moved, risk };
}

// Sets the username and password for the host pages.
// npm run admin
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { setAdmin } from '../server/auth.js';
import { openStorage } from '../server/storage.js';

const dir = (await openStorage(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))).dir;
const ask = createInterface({ input: process.stdin, output: process.stdout });
const lines = ask[Symbol.asyncIterator]();
const question = async text => { process.stdout.write(text); return (await lines.next()).value ?? ''; };
try {
  const user = (await question('Username (press Enter for admin): ')).trim() || 'admin';
  await setAdmin(dir, user, await question('New password: '));
  console.log(`Saved. Sign in as ${user} on the host page.`);
} catch (err) { console.error(err.message); process.exitCode = 1; }
ask.close();

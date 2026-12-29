import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { openStorage } from '../server/storage.js';

const temp = async t => { const d = await mkdtemp(path.join(os.tmpdir(), 'sas-')); t.after(() => rm(d, { recursive: true, force: true })); return d; };
const none = '/no/such/file';

test('events are kept outside the app, and ones saved inside it are brought along once', async t => {
  const d = await temp(t), app = path.join(d, 'app'), home = () => path.join(d, 'home');
  await mkdir(path.join(app, 'data'), { recursive: true });
  for (const f of ['123456.json', 'admin.json', 'notes.txt']) await writeFile(path.join(app, 'data', f), '{}');
  const a = await openStorage(app, {}, { home, container: none });
  assert.deepEqual([a.dir, a.moved, a.risk], [path.join(d, 'home', '.sasmeter'), 2, '']);
  assert.deepEqual((await readdir(a.dir)).sort(), ['123456.json', 'admin.json']);
  await writeFile(path.join(app, 'data', '654321.json'), '{}');
  assert.equal((await openStorage(app, {}, { home, container: none })).moved, 0);
});

test('the host is warned when an update could delete events', async t => {
  const d = await temp(t), app = path.join(d, 'app'), blocked = path.join(d, 'file');
  await mkdir(app); await writeFile(blocked, '');
  assert.match((await openStorage(app, { DATA_DIR: path.join(app, 'data') }, { container: none })).risk, /own folder/);
  const stuck = await openStorage(app, {}, { home: () => blocked, container: none }); // no home folder to write to
  assert.equal(stuck.dir, path.join(app, 'data')); assert.match(stuck.risk, /own folder/);
  assert.equal((await openStorage(app, { DATA_DIR: path.join(d, 'kept') }, { container: none })).risk, '');
});

test('replacing the whole app folder keeps every event and the login', async t => {
  const d = await temp(t), app = path.join(d, 'app'), from = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), port = 4700 + process.pid % 90;
  const at = `http://localhost:${port}`, env = { ...process.env, HOME: path.join(d, 'home'), PORT: port, DATA_DIR: '', ADMIN_PASSWORD: '' };
  const install = async () => {
    await rm(app, { recursive: true, force: true }); await mkdir(app);
    for (const f of ['package.json', 'public', 'server', 'shared']) await cp(path.join(from, f), path.join(app, f), { recursive: true });
    await symlink(path.join(from, 'node_modules'), path.join(app, 'node_modules'));
  };
  const run = async () => { const s = spawn(process.execPath, ['server/index.js'], { cwd: app, env }); await new Promise((ok, no) => { s.stdout.once('data', ok); s.once('exit', no); }); return () => new Promise(r => { s.once('exit', r); s.kill('SIGTERM'); }); };
  const login = JSON.stringify({ user: 'me', password: 'secret-1' });
  await install(); let stop = await run();
  const headers = { cookie: (await fetch(at + '/api/setup', { method: 'POST', body: login })).headers.get('set-cookie').split(';')[0] };
  const { code } = await (await fetch(at + '/api/events', { method: 'POST', headers })).json();
  await fetch(`${at}/api/events/${code}`, { method: 'PUT', headers, body: JSON.stringify({ title: 'Kept', deck: [{ type: 'words', text: 'W' }] }) });
  await stop();
  for (let i = 0; i < 3; i++) { // three updates in a row
    await install(); stop = await run();
    const list = await (await fetch(at + '/api/events', { headers })).json(); // still signed in as well
    assert.deepEqual(list.events.map(e => [e.code, e.title]), [[code, 'Kept']]);
    await stop();
  }
});

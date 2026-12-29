import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAuth, setAdmin } from '../server/auth.js';

const PORT = 3900 + process.pid % 90, B = `http://localhost:${PORT}`, PASSWORD = 'only-for-this-test';
const post = (url, body, headers = {}) => fetch(B + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('host pages need the admin login, phones do not', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sas-'));
  const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT, DATA_DIR: dir, ADMIN_USER: 'admin', ADMIN_PASSWORD: PASSWORD } });
  t.after(async () => { server.kill('SIGTERM'); await new Promise(r => server.once('exit', r)); await rm(dir, { recursive: true }); });
  await new Promise(r => server.stdout.once('data', r));

  assert.equal((await fetch(B + '/')).status, 200);
  assert.equal((await fetch(B + '/api/events')).status, 401);
  assert.equal((await post('/api/events', {})).status, 401);
  assert.equal((await post('/api/login', { user: 'admin', password: 'wrong-one' })).status, 401);
  assert.equal((await post('/api/login', { user: 'someone', password: PASSWORD })).status, 401);
  assert.equal((await post('/api/login', null)).status, 401);

  const ok = await post('/api/login', { user: 'Admin', password: PASSWORD }), set = ok.headers.get('set-cookie');
  assert.equal(ok.status, 200);
  assert.match(set, /HttpOnly; SameSite=Strict/);
  const cookie = set.split(';')[0], as = { headers: { cookie } };
  const { code } = await (await post('/api/events', {}, { cookie })).json();
  const { events } = await (await fetch(B + '/api/events', as)).json();
  assert.deepEqual(events.map(e => e.code), [code]);
  assert.ok((await (await fetch(`${B}/api/events/${code}`, as)).json()).key);

  assert.equal((await fetch(`${B}/api/events/${code}`)).status, 401);
  const forged = cookie.replace(/=\d+/, '=9999999999999');
  assert.equal((await fetch(B + '/api/events', { headers: { cookie: forged } })).status, 401);

  assert.ok(!(await readFile(path.join(dir, 'admin.json'), 'utf8')).includes(PASSWORD));
  await setAdmin(dir, 'admin', 'another-password');
  assert.equal((await fetch(B + '/api/events', as)).status, 401, 'a new password signs everyone out');
});

test('guessing is slowed down, and a new install gets a random password', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sas-'));
  t.after(() => rm(dir, { recursive: true }));
  const auth = await createAuth(dir, {});
  assert.match(auth.made.password, /^[a-z0-9]{12}$/);
  assert.ok((await auth.login('admin', auth.made.password, 'a')).cookie);
  for (let i = 0; i < 8; i++) assert.equal((await auth.login('admin', 'no', 'b')).status, 401);
  assert.equal((await auth.login('admin', auth.made.password, 'b')).status, 429);
  assert.ok((await auth.login('admin', auth.made.password, 'a')).cookie);
  assert.equal((await createAuth(dir, {})).made, null);
});

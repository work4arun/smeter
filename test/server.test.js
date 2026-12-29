import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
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

test('deleting an event removes only that one, for good, and tells its big screen', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sas-')), port = PORT + 285, at = `http://localhost:${port}`;
  const start = async () => { const s = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: port, DATA_DIR: dir, ADMIN_PASSWORD: PASSWORD } }); await new Promise(r => s.stdout.once('data', r)); return s; };
  const end = s => new Promise(r => { s.once('exit', r); s.kill('SIGTERM'); });
  let server = await start();
  t.after(async () => { await end(server); await rm(dir, { recursive: true }); });
  const headers = { cookie: (await fetch(at + '/api/login', { method: 'POST', body: JSON.stringify({ user: 'admin', password: PASSWORD }) })).headers.get('set-cookie').split(';')[0] };
  const make = async () => (await (await fetch(at + '/api/events', { method: 'POST', headers })).json()).code;
  const codes = async () => (await (await fetch(at + '/api/events', { headers })).json()).events.map(e => e.code);
  const keep = await make(), old = await make();
  const { key } = await (await fetch(`${at}/api/events/${old}`, { headers })).json();
  const ws = new WebSocket(at.replace('http', 'ws') + '/ws'), got = [];
  ws.on('message', m => got.push(JSON.parse(m)));
  await new Promise(r => ws.on('open', r)); ws.send(JSON.stringify({ t: 'hello', role: 'screen', code: old, key }));
  while (!got.length) await new Promise(r => setTimeout(r, 10));
  ws.send(JSON.stringify({ t: 'bots', count: 50 })); // still busy, and still being saved, when it is deleted
  await new Promise(r => setTimeout(r, 1100));

  assert.equal((await fetch(`${at}/api/events/${old}`, { method: 'DELETE' })).status, 401);
  assert.equal((await fetch(`${at}/api/events/${old}`, { method: 'DELETE', headers })).status, 200);
  assert.equal((await fetch(`${at}/api/events/${old}`, { method: 'DELETE', headers })).status, 404);
  assert.deepEqual(await codes(), [keep]);
  await new Promise(r => setTimeout(r, 1500));
  assert.match(got.at(-1).error, /deleted/); ws.close();
  await end(server); server = await start();
  assert.deepEqual(await codes(), [keep]);
  assert.deepEqual((await readdir(dir)).sort(), [`${keep}.json`, 'admin.json'].sort());
});

test('the first admin login can be created once, by one person', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sas-'));
  t.after(() => rm(dir, { recursive: true }));
  const auth = await createAuth(dir, {});
  assert.equal(await auth.needsSetup(), true);
  assert.equal((await auth.login('admin', '', 'a')).status, 401);
  assert.equal((await auth.setup('', PASSWORD)).status, 400);
  assert.equal((await auth.setup('me', 'short')).status, 400);
  const both = await Promise.all([auth.setup('me', PASSWORD), auth.setup('intruder', PASSWORD)]);
  assert.deepEqual(both.map(r => r.status ?? 'made').sort(), [409, 'made']);
  assert.equal(await auth.needsSetup(), false);
  assert.equal((await auth.setup('late', PASSWORD)).status, 409);
  assert.equal(await (await createAuth(dir, {})).needsSetup(), false);
});

test('a new site opens on its setup page until the login exists', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sas-')), port = PORT + 95, at = `http://localhost:${port}`;
  const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: port, DATA_DIR: dir, ADMIN_PASSWORD: '' } });
  t.after(async () => { server.kill('SIGTERM'); await new Promise(r => server.once('exit', r)); await rm(dir, { recursive: true }); });
  await new Promise(r => server.stdout.once('data', r));
  assert.equal((await fetch(at + '/', { redirect: 'manual' })).headers.get('location'), '/host');
  assert.equal((await (await fetch(at + '/api/events')).json()).setup, true);
  const made = await fetch(at + '/api/setup', { method: 'POST', body: JSON.stringify({ user: 'me', password: PASSWORD }) });
  assert.ok(made.headers.get('set-cookie'));
  assert.equal((await fetch(at + '/', { redirect: 'manual' })).status, 200);
  assert.equal((await (await fetch(at + '/api/events')).json()).setup, false);
});

test('a damaged login file does not reopen the setup page', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sas-'));
  t.after(() => rm(dir, { recursive: true }));
  await writeFile(path.join(dir, 'admin.json'), '{"user":');
  await assert.rejects(createAuth(dir, {}));
});

test('guessing is slowed down', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sas-'));
  t.after(() => rm(dir, { recursive: true }));
  const auth = await createAuth(dir, { ADMIN_PASSWORD: PASSWORD });
  for (let i = 0; i < 8; i++) assert.equal((await auth.login('admin', 'no', 'b')).status, 401);
  assert.equal((await auth.login('admin', PASSWORD, 'b')).status, 429);
  assert.ok((await auth.login('admin', PASSWORD, 'a')).cookie);
});

test('everything works under a path such as /meter, whether or not the web server in front removes it', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sas-')), port = PORT + 190, site = `http://localhost:${port}`;
  const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: port, DATA_DIR: dir, ADMIN_PASSWORD: PASSWORD, PUBLIC_URL: `${site}/meter/` } });
  t.after(async () => { server.kill('SIGTERM'); await new Promise(r => server.once('exit', r)); await rm(dir, { recursive: true }); });
  await new Promise(r => server.stdout.once('data', r));
  for (const at of [`${site}/meter`, site]) {
    const page = await (await fetch(at + '/host/123456')).text();
    assert.match(page, /src="\/meter\/host\.js"/);
    assert.ok(!/(href|src)="\/(?!meter\/)/.test(page));
    assert.equal((await fetch(at + '/host.js')).status, 200);
    const login = await fetch(at + '/api/login', { method: 'POST', body: JSON.stringify({ user: 'admin', password: PASSWORD }) });
    assert.match(login.headers.get('set-cookie'), /Path=\/meter;/);
    const headers = { cookie: login.headers.get('set-cookie').split(';')[0] };
    const { code } = await (await fetch(at + '/api/events', { method: 'POST', headers })).json();
    const saved = await fetch(`${at}/api/events/${code}`, { method: 'PUT', headers, body: JSON.stringify({ title: 'Saved', deck: [{ type: 'words', text: 'W' }] }) });
    assert.equal(saved.status, 200);
    assert.equal((await (await fetch(at + '/api/info')).json()).join, `${site}/meter`);
    const ws = new WebSocket(at.replace('http', 'ws') + '/ws');
    await new Promise((ok, no) => { ws.on('open', ok); ws.on('error', no); });
    ws.close();
  }
  assert.equal((await fetch(site + '/meterx/host')).status, 404);
});

import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room, sampleDeck } from '../shared/room.js';
import { createAuth } from './auth.js';
import { openStorage } from './storage.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(root, 'public');
const { dir: DATA, moved, risk } = await openStorage(root); // outside the app's folder, so an update cannot delete events
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_URL = (process.env.PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
if (PUBLIC_URL && !/^https?:\/\/[^/]/.test(PUBLIC_URL)) { console.error('PUBLIC_URL must be a full address, such as https://example.com/meter'); process.exit(1); }
const BASE = PUBLIC_URL ? new URL(PUBLIC_URL).pathname.replace(/\/+$/, '') : ''; // such as /meter when the app shares a site
const MAX_EVENTS = 500;

// ---- events, kept in memory and saved to <storage>/<code>.json -----------
const rooms = new Map();
const dirty = new Set();

function addRoom(data) {
  const room = new Room(data, { onDirty: () => dirty.add(room) });
  rooms.set(data.code, room);
  return room;
}

let saving = false;
async function save() {
  if (saving) return;
  saving = true;
  for (const room of [...dirty]) {
    dirty.delete(room);
    const file = path.join(DATA, `${room.d.code}.json`);
    try {
      await writeFile(file + '.tmp', JSON.stringify(room), { mode: 0o600 });
      await rename(file + '.tmp', file);
      if (rooms.get(room.d.code) !== room) await unlink(file); // deleted while it was being saved
    } catch (err) {
      dirty.add(room);
      console.error(`Could not save event ${room.d.code}: ${err.message}`);
      break;
    }
  }
  saving = false;
}

const auth = await createAuth(DATA, process.env, BASE), first = await auth.needsSetup();
for (const f of await readdir(DATA)) {
  if (!/^\d{6}\.json$/.test(f)) continue;
  try { addRoom(JSON.parse(await readFile(path.join(DATA, f), 'utf8'))); }
  catch (err) { console.error(`Skipped ${f}: ${err.message}`); }
}
setInterval(save, 1000).unref();

/** Deletes an event for good, answers included. Its file goes first, so a failure leaves the event as it was. */
async function deleteRoom(room) {
  try { await unlink(path.join(DATA, `${room.d.code}.json`)); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  rooms.delete(room.d.code); dirty.delete(room);
  for (const c of room.clients) c.send({ t: 'error', error: 'This event was deleted.', fatal: true });
  room.dispose(); room.onDirty = () => {};
}

const keyOk = (room, key) => {
  const a = Buffer.from(String(key ?? '')), b = Buffer.from(room.d.key);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Address phones should use. On a laptop that is its Wi-Fi address, not localhost. */
function joinBase(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const host = req.headers.host ?? '';
  if (!/^(localhost|127\.|\[::1\])/.test(host)) return `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${host}`;
  const nets = Object.entries(os.networkInterfaces()).filter(([name]) => !/^(utun|bridge|docker|veth|vmnet)/.test(name)).flatMap(([, a]) => a);
  const lan = nets.find(a => a.family === 'IPv4' && !a.internal);
  return `http://${lan ? lan.address : 'localhost'}:${PORT}`;
}

// ---- http -----------------------------------------------------------------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'",
};

const json = (res, status, body) => {
  res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

async function body(req) {
  const parts = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > 200_000) throw new Error('That is too much to save at once.');
    parts.push(c);
  }
  return JSON.parse(Buffer.concat(parts).toString() || '{}');
}

async function api(req, res, url) {
  if (url.pathname === '/api/info') return json(res, 200, { join: joinBase(req) });
  const secure = req.headers['x-forwarded-proto'] === 'https';
  if ((url.pathname === '/api/login' || url.pathname === '/api/setup') && req.method === 'POST') {
    const b = await body(req).catch(() => null);
    const r = url.pathname === '/api/setup' ? await auth.setup(b?.user, b?.password, secure) : await auth.login(b?.user, b?.password, req.socket.remoteAddress, secure);
    if (r.error) return json(res, r.status, { error: r.error });
    res.setHeader('Set-Cookie', r.cookie);
    return json(res, 200, {});
  }
  if (url.pathname === '/api/logout' && req.method === 'POST') { res.setHeader('Set-Cookie', auth.signOut(secure)); return json(res, 200, {}); }
  if (!await auth.signedIn(req)) return json(res, 401, { error: 'You are signed out. Reload this page to sign in again.', setup: await auth.needsSetup() });
  if (url.pathname === '/api/events' && req.method === 'GET') {
    const events = [...rooms.values()].map(({ d }) => ({ code: d.code, title: d.title, made: d.made ?? 0 }));
    return json(res, 200, { events: events.sort((a, b) => b.made - a.made), risk });
  }
  if (url.pathname === '/api/events' && req.method === 'POST') {
    if (rooms.size >= MAX_EVENTS) return json(res, 507, { error: 'This server is holding too many events. Delete old events first.' });
    let code;
    do code = String(randomInt(100000, 1000000)); while (rooms.has(code));
    const room = addRoom({ code, key: randomBytes(16).toString('hex'), title: 'Company event', made: Date.now(), deck: sampleDeck() });
    dirty.add(room);
    return json(res, 201, { code });
  }
  const m = url.pathname.match(/^\/api\/events\/(\d{6})$/);
  const room = m && rooms.get(m[1]);
  if (!room) return json(res, 404, { error: 'This event was not found.' });
  if (req.method === 'DELETE') { await deleteRoom(room); return json(res, 200, {}); }
  if (req.method === 'PUT') {
    try { const b = await body(req); room.setDeck(b.title, b.deck); }
    catch (err) { return json(res, 400, { error: err.message }); }
  } else if (req.method !== 'GET') return json(res, 405, { error: 'Not allowed.' });
  json(res, 200, { title: room.d.title, deck: room.d.deck, key: room.d.key });
}

/** The path inside the app. Some web servers in front remove BASE before passing a request on, some keep it. */
const inside = p => (BASE && (p === BASE || p.startsWith(BASE + '/')) ? p.slice(BASE.length) || '/' : p);

function pageFor(p) {
  if (p === '/' || /^\/j\/\d{6}$/.test(p)) return 'phone.html';
  if (p === '/host' || /^\/host\/\d{6}$/.test(p)) return 'host.html';
  if (/^\/screen\/\d{6}$/.test(p)) return 'screen.html';
  return /^\/(vendor\/)?[a-z0-9-]+\.(js|css|woff2|svg)$/.test(p) ? p.slice(1) : null;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    url.pathname = inside(url.pathname);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (url.pathname === '/' && await auth.needsSetup()) { res.writeHead(302, { ...HEADERS, Location: BASE + '/host', 'Cache-Control': 'no-store' }); return res.end(); } // a new site opens on its setup page
    const file = pageFor(url.pathname);
    if (!file) return json(res, 404, { error: 'Page not found.' });
    let data = await readFile(path.join(PUBLIC, file));
    if (BASE && file.endsWith('.html')) data = data.toString().replace(/(href|src)="\//g, `$1="${BASE}/`);
    res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': file.endsWith('.woff2') ? 'public, max-age=604800' : 'no-cache' });
    res.end(data);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(err);
    if (!res.headersSent) json(res, err.code === 'ENOENT' ? 404 : 500, { error: err.code === 'ENOENT' ? 'Page not found.' : 'Something went wrong on the server.' });
  }
});

// ---- live connections -------------------------------------------------------
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
server.on('upgrade', (req, socket, head) => {
  if (inside(req.url.split('?')[0]) !== '/ws') return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});

wss.on('connection', ws => {
  let room, client, budget = 20;
  ws.alive = true;
  ws.refill = () => { budget = 20; };
  // Screens share one message object, so it is turned into text only once.
  const send = m => { if (ws.readyState === 1) ws.send(textOf(m)); };
  const refuse = (error, fatal = true) => { send({ t: 'error', error, fatal }); };

  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('close', () => { if (client) room.detach(client); });
  ws.on('message', raw => {
    if (--budget < 0) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (!client) {
      if (m.t !== 'hello') return;
      room = rooms.get(String(m.code));
      if (!room) return refuse('No event has that code. Check the number on the big screen.');
      if (m.role === 'screen') {
        if (!keyOk(room, m.key)) return refuse('This link cannot control the event. Open it again from your host page.');
        client = { role: 'screen', send };
      } else {
        const token = String(m.token ?? '');
        if (!/^[0-9a-f]{32}$/.test(token)) return refuse('Reload the page and join again.');
        if (!m.name && !room.knows(token)) return send({ t: 'who', title: room.d.title });
        try { client = { role: 'phone', n: room.join(token, m.name).n, send }; }
        catch (err) { return refuse(err.message, false); }
      }
      return room.attach(client);
    }
    if (client.role === 'phone') {
      if (m.t === 'answer') send({ t: 'got', q: m.q, v: m.v, ok: room.answer(client.n, m.q, m.v) });
      else if (m.t === 'applaud') room.applaud();
    } else if (m.t === 'next') { if (m.phase === room.d.phase && m.index === room.d.index) room.next(); } // ignore double presses
    else if (m.t === 'reset') room.reset();
    else if (m.t === 'bots') room.addBots(m.count);
    else if (m.t === 'unword') room.hideWord(m.w);
    else if (m.t === 'graph') room.setGraph(m.graph);
  });
});

const texts = new WeakMap();
function textOf(m) {
  let s = texts.get(m);
  if (!s) texts.set(m, s = JSON.stringify(m));
  return s;
}

setInterval(() => { for (const ws of wss.clients) ws.refill(); }, 2000).unref();
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 25000).unref();

server.on('error', err => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Try: PORT=3001 npm start` : err.message);
  process.exit(1);
});
server.listen(PORT, () => {
  console.log(`SASMeter is running.\n  Host page:   http://localhost:${PORT}/host\n  Phones join: ${joinBase({ headers: { host: 'localhost' } })}`);
  console.log(`  Saved in:    ${DATA} (${rooms.size} ${rooms.size === 1 ? 'event' : 'events'}${moved ? ', brought over from the app folder' : ''})`);
  if (risk) console.warn(`\n  WARNING: ${risk}`);
  if (first) console.log('\n  Open the host page now to create your admin login. Whoever opens it first can create it.');
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { while (saving) await new Promise(r => setTimeout(r, 20)); await save(); process.exit(0); });

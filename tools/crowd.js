// Real connections from pretend phones, to see how a server copes.
// npm run crowd -- 123456 300 http://localhost:3000
import WebSocket from 'ws';
import { randomBytes } from 'node:crypto';

const [code, count = '200', base = 'http://localhost:3000'] = process.argv.slice(2);
if (!/^\d{6}$/.test(code ?? '')) { console.error('Usage: npm run crowd -- <code> [people] [address]'); process.exit(1); }
const stats = { joined: 0, sent: 0, counted: 0, dropped: 0, ms: [] };

for (let i = 0; i < Number(count); i++) setTimeout(() => {
  const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws');
  let at = 0;
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', role: 'phone', code, token: randomBytes(16).toString('hex'), name: `Guest ${i + 1}` })));
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.t === 'error') { console.error(m.error); process.exit(1); }
    if (m.t === 'got') { stats.ms.push(performance.now() - at); if (m.ok) stats.counted++; }
    if (m.t !== 'state') return;
    if (m.phase === 'lobby') stats.joined++;
    if (m.phase === 'open' && m.mine === null) setTimeout(() => {
      if (ws.readyState !== 1) return;
      at = performance.now(); stats.sent++;
      const v = m.q.type === 'words' ? ['great', 'busy', 'bold', 'fun', 'fast', 'calm'][Math.random() * 6 | 0] : Math.random() * m.q.options.length | 0;
      ws.send(JSON.stringify({ t: 'answer', q: m.q.id, v }));
    }, 200 + Math.random() * 3000);
  });
  ws.on('error', () => {});
  ws.on('close', () => { stats.dropped++; });
}, i * 5);

setInterval(() => {
  const ms = stats.ms.sort((a, b) => a - b), at = p => ms.length ? ms[Math.floor((ms.length - 1) * p)].toFixed(0) : '-';
  console.log(`joined ${stats.joined}, answers sent ${stats.sent}, counted ${stats.counted}, dropped ${stats.dropped}, reply ms: typical ${at(0.5)}, slowest 1% ${at(0.99)}`);
}, 3000);

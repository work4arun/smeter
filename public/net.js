// Where the app lives on its site: empty at the top, or something like /meter. This file
// sits next to the others, so its own address tells. Put it in front of every address.
export const base = new URL('.', import.meta.url).pathname.replace(/\/$/, '');

// A connection that comes back by itself. Waits are spread out so that hundreds of
// phones do not all return in the same instant.
export function connect(hello, onMessage, onStatus = () => {}) {
  let ws, tries = 0, stopped = false, timer;
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${base}/ws`);
    ws.onopen = () => { ws.send(JSON.stringify({ t: 'hello', ...hello() })); };
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.t === 'state') { tries = 0; onStatus(true); }
      onMessage(m);
    };
    ws.onclose = () => {
      if (stopped) return;
      onStatus(false);
      clearTimeout(timer);
      timer = setTimeout(open, Math.min(8000, 400 * 2 ** tries++) * (0.5 + Math.random()));
    };
  };
  open();
  const wake = () => { if (!document.hidden && !stopped && ws.readyState === 3) { clearTimeout(timer); tries = 0; open(); } };
  document.addEventListener('visibilitychange', wake);
  return {
    send(m) { if (ws.readyState !== 1) return false; ws.send(JSON.stringify(m)); return true; },
    close() { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', wake); ws.close(); },
  };
}

/** Small element builder. Text always goes in as text, never as HTML. */
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) e.style.setProperty(p, x);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
}

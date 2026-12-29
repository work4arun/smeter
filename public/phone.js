import { base, connect, el } from './net.js';

const root = document.getElementById('phone');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

let token = store.get('sas-token');
if (!/^[0-9a-f]{32}$/.test(token ?? '')) {
  token = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  store.set('sas-token', token);
}

let conn, code = location.pathname.match(/\/j\/(\d{6})$/)?.[1] ?? '', name = '', s = null, shown = '', fuseId;

const c = i => ({ '--c': `var(--c${i})` });
const alertBox = text => el('p', { className: 'alert', role: 'alert' }, text);

// ---- joining -------------------------------------------------------------------
function askCode(error) {
  shown = '';
  const input = el('input', { className: 'code', inputMode: 'numeric', autocomplete: 'off', maxLength: 7, placeholder: '123 456', value: code, required: true });
  root.replaceChildren(el('h1', {}, 'Join the event'),
    el('form', { onsubmit: e => { e.preventDefault(); code = input.value.replace(/\D/g, ''); code.length === 6 ? start() : askCode('The code has 6 digits. It is on the big screen.'); } },
      el('label', {}, 'Code on the big screen', input), error && alertBox(error), el('button', { className: 'go' }, 'Continue')),
    el('p', { style: { 'margin-top': 'auto' } }, 'Running the event? ', el('a', { href: `${base}/host`, style: { color: 'var(--c1)' } }, 'Open the host page')));
  input.focus();
}

function askName(title, error) {
  shown = '';
  const input = el('input', { autocomplete: 'given-name', maxLength: 24, value: name || store.get('sas-name') || '', required: true });
  root.replaceChildren(el('h1', {}, title), el('p', {}, 'Your name shows on the big screen.'),
    el('form', { onsubmit: e => { e.preventDefault(); name = input.value.trim(); if (!name) return; store.set('sas-name', name); start(); } },
      el('label', {}, 'Your name', input), error && alertBox(error), el('button', { className: 'go' }, 'Join')));
  input.focus();
}

let title = '';
function start() {
  conn?.close();
  conn = connect(() => ({ role: 'phone', code, token, name }), m => {
    if (m.t === 'who') { title = m.title; conn.close(); askName(title); }
    else if (m.t === 'error') { conn.close(); if (m.fatal) { code = ''; askCode(m.error); } else askName(title, m.error); }
    else if (m.t === 'state') { s = m; if (!location.pathname.endsWith(code)) history.replaceState(null, '', `${base}/j/${code}`); show(); awake(); }
    else if (m.t === 'got' && s?.q?.id === m.q) got(m);
  }, ok => { document.getElementById('lost')?.remove(); if (!ok && s) root.prepend(el('p', { id: 'lost', className: 'alert' }, 'Connection lost. Trying again.')); });
}

// ---- the dot -----------------------------------------------------------------------
function launch(from, color) {
  if (calm) return;
  const r = from.getBoundingClientRect(), y = r.top + r.height / 2;
  const dot = el('div', { className: 'fly', style: { ...c(color), left: r.left + r.width / 2 + 'px', top: y + 'px' }, 'aria-hidden': 'true' });
  document.body.append(dot);
  dot.animate([{ transform: 'none' }, { transform: `translateY(${-y - 40}px)` }], { duration: 650, easing: 'cubic-bezier(.6, 0, .8, .4)', fill: 'forwards' }).finished.finally(() => dot.remove());
}

let mine = null;
function answer(v, from, color) {
  if (!conn.send({ t: 'answer', q: s.q.id, v })) return false;
  launch(from, color);
  return true;
}
function got(m) {
  if (m.ok) {
    if (s.q.type === 'words') { mine = [...(mine ?? []), String(m.v)]; words(); } else { mine = m.v; options(); }
  } else if (s.q.type === 'words') words('That word is already in, or voting has closed.');
}

// ---- screens ------------------------------------------------------------------------
function show() {
  const key = s.phase + s.index;
  const fresh = key !== shown;
  shown = key;
  mine = s.mine ?? null;
  clearInterval(fuseId);
  const parts = [el('div', { className: 'me' }, el('span', {}, s.me.name), s.me.rank && el('span', { className: 'pts' }, `${s.me.score.toLocaleString()} points`))];
  const beacon = () => el('div', { className: 'beacon', 'aria-hidden': 'true' });
  const mid = (...kids) => el('section', { className: 'center' }, kids);

  if (s.phase === 'lobby') parts.push(mid(beacon(), el('h1', {}, 'You have joined'), el('p', {}, 'You are one of the dots on the big screen. The first question will appear here.')));
  else if (s.phase === 'board') parts.push(mid(el('p', {}, 'You are number'), el('div', { className: 'score' }, s.me.rank), el('p', {}, `of ${s.me.of}, with ${s.me.score.toLocaleString()} points`)));
  else if (s.phase === 'end') parts.push(mid(beacon(), el('h1', {}, s.hasQuiz && s.me.score ? `You finished number ${s.me.rank} of ${s.me.of}` : 'That was the last question'), el('p', {}, 'Thank you for taking part.')));
  else {
    const body = el('div', { id: 'body', style: { display: 'grid', gap: '14px' } });
    parts.push(el('h1', {}, s.q.text));
    if (s.phase === 'closed' && s.result) {
      const { pts } = s.result;
      parts.push(el('div', {}, pts ? el('div', { className: 'score' }, `+${pts}`) : null,
        el('p', {}, pts ? 'Correct.' : mine === null ? 'Time ran out before you answered.' : `Not this time. It was ${s.q.options[s.result.correct]}.`)));
    }
    parts.push(body);
    if (s.left) {
      const fuse = el('div', { className: 'time' }), end = performance.now() + s.left;
      parts.push(fuse);
      fuse.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: s.left, fill: 'forwards' });
      fuseId = setInterval(() => { if (performance.now() > end) { clearInterval(fuseId); body.querySelectorAll('button').forEach(b => { b.disabled = true; }); } }, 200);
    }
  }
  if (!(s.phase === 'open' && s.q.type !== 'poll')) parts.push(el('button', { className: 'applaud', onclick: () => conn.send({ t: 'applaud' }) }, 'Applaud'));
  root.replaceChildren(...parts.filter(Boolean));
  if (s.phase === 'open' || s.phase === 'closed') s.q.type === 'words' ? words() : options();
  if (fresh) scrollTo(0, 0);
}

function options() {
  const body = document.getElementById('body'), { q } = s, open = s.phase === 'open';
  const locked = !open || (q.type === 'quiz' && mine !== null);
  const kept = document.activeElement?.dataset?.i;
  const note = open
    ? mine === null ? null : q.type === 'quiz' ? 'Your answer is locked in.' : 'Your answer is in. Tap another to change it.'
    : q.type === 'quiz' ? null : 'Voting is closed. Results are on the big screen.';
  body.replaceChildren(el('div', { className: 'opts' }, q.options.map((o, i) => {
    const right = s.result?.correct === i;
    const b = el('button', { className: `opt${mine === i ? ' mine' : ''}${right ? ' right' : ''}`, disabled: locked, 'aria-pressed': String(mine === i), style: c(i), onclick: () => { if (mine !== i) answer(i, b, i); } }, el('span', {}, o), right && el('b', {}, 'Correct'));
    b.dataset.i = i;
    return b;
  })), ...(note ? [el('p', { role: 'status' }, note)] : []));
  if (kept !== undefined) body.querySelector(`[data-i="${kept}"]`)?.focus();
}

function words(error) {
  const body = document.getElementById('body'), sent = mine ?? [], left = 3 - sent.length, open = s.phase === 'open';
  const draft = error ? body.querySelector('input')?.value ?? '' : '';
  const input = el('input', { maxLength: 24, autocomplete: 'off', placeholder: 'One word or a short phrase', 'aria-label': 'Your word', value: draft });
  body.replaceChildren(
    ...(open && left > 0 ? [el('form', { onsubmit: e => { e.preventDefault(); const v = input.value.trim(); if (v) answer(v, input, 0); } }, input, error && alertBox(error), el('button', { className: 'go' }, 'Send'))] : []),
    ...(sent.length ? [el('div', { className: 'sent' }, sent.map(w => el('span', {}, w)))] : []),
    el('p', { role: 'status' }, !open ? 'This one is closed. See the big screen.' : left === 0 ? 'All three sent.' : left === 3 ? 'You can send up to three.' : `You can send ${left} more.`));
  if (open && sent.length && left) input.focus();
}

// Keep the phone from sleeping mid-event where the browser allows it.
let lock;
async function awake() { try { if (!lock || lock.released) lock = await navigator.wakeLock?.request('screen'); } catch {} }

code ? start() : askCode();

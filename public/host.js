import { base, connect, el } from './net.js';
import { mountScreen, nextLabel } from './screen.js';
import { GRAPHS, thumbnail } from './graphs.js';
import { COLORS } from './stage.js';

const root = document.getElementById('host');
const KINDS = { poll: 'Poll', words: 'Word cloud', quiz: 'Quiz question' };
/** Buttons with a small picture of every graph. */
const graphTiles = (chosen, pick) => el('div', { className: 'graphs' }, Object.entries(GRAPHS).map(([id, [name]]) => {
  const b = el('button', { type: 'button', 'aria-pressed': String(id === chosen), onclick: () => pick(id) }, thumbnail(id, COLORS), name);
  b.dataset.k = 'g' + id;
  return b;
}));
const KIND_COLOR = { poll: 0, words: 2, quiz: 4 };
const code = location.pathname.match(/\/host\/(\d{6})$/)?.[1];
try { localStorage.removeItem('sas-events'); } catch {} // older versions kept host links in the browser

const call = async (method, url, body) => {
  let r, b;
  try { r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); b = await r.json(); }
  catch { throw new Error('The server did not answer. Check that it is running.'); }
  if (!r.ok) throw Object.assign(new Error(b.error), { status: r.status, setup: b.setup });
  return b;
};
const open = () => (code ? event() : home());
const signOut = () => el('button', { className: 'btn', onclick: async () => { try { await call('POST', '/api/logout'); } finally { location.href = `${base}/host`; } } }, 'Sign out');
open();

/** Asks for the admin login. first: nobody has created it yet, so this creates it. */
function signIn(first) {
  const user = el('input', { name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, required: true });
  const secret = name => el('input', { name, type: 'password', autocomplete: first ? 'new-password' : 'current-password', required: true, ...(first && { minLength: 6 }) });
  const password = secret('password'), again = first && secret('again');
  const error = el('p', { className: 'error', role: 'alert', hidden: true }), go = el('button', { className: 'btn main' }, first ? 'Create admin login' : 'Sign in');
  const fail = (text, field) => { error.textContent = text; error.hidden = false; go.disabled = false; field.select(); };
  root.replaceChildren(el('form', { className: 'signin', onsubmit: async e => {
    e.preventDefault();
    if (first && again.value !== password.value) return fail('The two passwords are different.', again);
    go.disabled = true; error.hidden = true;
    try { await call('POST', first ? '/api/setup' : '/api/login', { user: user.value, password: password.value }); return open(); }
    catch (err) { fail(err.message, password); }
  } }, el('h1', {}, first ? 'Create your admin login' : 'Sign in to host'),
  first && el('p', {}, 'You only do this once. You will use it to create and run events.'),
  el('label', {}, 'Username', user), el('label', {}, 'Password', password, first && el('small', {}, 'At least 6 characters')), first && el('label', {}, 'Password again', again), error, go,
  !first && el('p', { className: 'aside' }, 'Joining an event? ', el('a', { href: `${base}/` }, 'Enter your code instead'))));
  user.focus();
}

async function home(error) {
  let events = [], risk = '';
  try { ({ events, risk } = await call('GET', '/api/events')); }
  catch (err) { if (err.status === 401) return signIn(err.setup); error = err.message; }
  root.replaceChildren(el('div', { className: 'head' }, el('h1', { className: 'grow' }, 'Your events'), signOut()), el('div', { className: 'stack' },
    el('p', {}, events.length ? 'Pick one to edit or run, or start a new one.' : 'Create an event to get a join code. It starts with a few sample questions you can change.'),
    error && el('p', { className: 'error', role: 'alert' }, error),
    risk && el('p', { className: 'error' }, risk),
    el('button', { className: 'btn main', onclick: async () => {
      try { location.href = `${base}/host/${(await call('POST', '/api/events', {})).code}`; } catch (err) { home(err.message); }
    } }, 'Create event'),
    events.length > 0 && el('ul', { className: 'events' }, events.map(e => el('li', {}, el('a', { href: `${base}/host/${e.code}` }, e.title, el('span', {}, e.code)),
      el('button', { className: 'btn', 'aria-label': `Delete ${e.title}, ${e.code}`, onclick: async () => {
        if (!confirm(`Delete "${e.title}" (${e.code})? Its questions and answers will be gone for good.`)) return;
        try { await call('DELETE', `/api/events/${e.code}`); home(); } catch (err) { home(err.message); }
      } }, 'Delete'))))));
}

async function event() {
  let data, join;
  try { [data, { join }] = await Promise.all([call('GET', `/api/events/${code}`), call('GET', '/api/info')]); }
  catch (err) { return err.status === 401 ? signIn(err.setup) : home(err.message); }
  const { key } = data;

  let deck = data.deck, at = 0, s = null, votes = new Map(), words = new Map(), voters = new Set(), people = 0;
  const title = el('input', { className: 't', value: data.title, 'aria-label': 'Event name', maxLength: 80, oninput: () => later() });
  const saved = el('span', { className: 'saved', role: 'status' });
  const livePane = el('section', { className: 'live' }), errorBox = el('p', { className: 'error', role: 'alert', hidden: true });
  const stageBox = el('div', { 'aria-label': 'Live preview of the big screen' });
  const listPane = el('div'), formPane = el('div'), edit = el('section', { className: 'edit' }, listPane, formPane);
  root.replaceChildren(el('div', { className: 'head' }, title, saved, el('a', { className: 'btn', href: `${base}/host` }, 'All events'), signOut()), el('section', { className: 'show' }, el('div', { className: 'preview' }, stageBox), livePane), errorBox, edit);

  // ---- saving, a moment after the last change --------------------------------
  let timer, pending = false;
  function later() { pending = true; saved.textContent = 'Saving'; clearTimeout(timer); timer = setTimeout(save, 600); drawLive(); }
  async function save() {
    clearTimeout(timer);
    const sent = JSON.stringify(deck);
    try {
      const b = await call('PUT', `/api/events/${code}`, { title: title.value, deck });
      if (sent === JSON.stringify(deck)) { deck.forEach((q, i) => { q.id = b.deck[i].id; }); pending = false; saved.textContent = 'Saved'; }
      errorBox.hidden = true;
    } catch (err) { saved.textContent = 'Not saved yet'; errorBox.textContent = err.message; errorBox.hidden = false; }
    drawLive();
    return !pending;
  }

  // ---- running the event -------------------------------------------------------
  const preview = mountScreen(stageBox, { send: () => {}, join, keys: false });
  const conn = connect(() => ({ role: 'screen', code, key }), m => {
    if (m.t === 'error') { errorBox.textContent = m.error; errorBox.hidden = false; if (m.fatal) conn.close(); return; }
    preview.receive(m);
    if (m.t === 'state') {
      s = m; people = m.people.length;
      votes = new Map(m.votes ?? []); words = new Map(m.words ?? []);
      voters = new Set(m.voters ?? votes.keys());
      edit.inert = m.phase !== 'lobby';
    } else if (m.t === 'live') {
      people += m.join.length;
      for (const [n, v] of m.votes) { votes.set(n, v); voters.add(n); }
      for (const [w, n] of m.words) { words.set(w, (words.get(w) ?? 0) + 1); voters.add(n); }
    } else if (m.t === 'unword') words.delete(m.w);
    else if (m.t === 'graph' && s?.q) { s.q.graph = m.graph; const mine = deck.find(q => q.id === s.q.id); if (mine) { mine.graph = m.graph; draw(); } }
    drawLive();
  }, ok => { preview.online(ok); livePane.inert = !ok; saved.textContent = ok ? '' : 'Connection lost. Trying again.'; });

  let queued = false;
  function drawLive() { if (!queued) { queued = true; setTimeout(() => { queued = false; paintLive(); }, 60); } }
  // Redrawing under a finger or mouse button would lose the press, so wait until it is let go.
  let pressing = false;
  livePane.addEventListener('pointerdown', () => { pressing = true; });
  for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => { if (pressing) setTimeout(() => { pressing = false; drawLive(); }); });
  let tiles, tilesFor;
  function paintLive() {
    if (!s || pressing) return;
    const focus = document.activeElement?.dataset?.k, hidden = votes.size > 0 && [...votes.values()][0] < 0;
    const label = nextLabel(s), lobby = s.phase === 'lobby', q = s.q;
    const btn = (k, text, onclick, cls = 'btn') => { const b = el('button', { className: cls, onclick }, text); b.dataset.k = k; return b; };
    const head = lobby ? `${people} ${people === 1 ? 'person' : 'people'} waiting` : s.phase === 'end' ? 'The event is over' : s.phase === 'board' ? 'Showing the scores' : q.text;
    const sub = lobby || s.phase === 'end' || s.phase === 'board' ? null : `Question ${s.index + 1} of ${s.total}. ${voters.size} of ${people} answered.`;
    let results = null;
    if (q && q.type !== 'words') {
      const n = q.options.map((_, i) => [...votes.values()].filter(v => v === i).length), sum = votes.size || 1;
      results = hidden ? el('p', {}, 'Answers stay hidden until you close this question.') : el('table', { className: 'counts' }, el('tbody', {}, q.options.map((o, i) => el('tr', { className: q.correct === i ? 'right' : '' }, el('td', {}, o + (q.correct === i ? ' (correct)' : '')), el('td', {}, String(n[i])), el('td', {}, `${Math.round(n[i] / sum * 100)}%`)))));
    } else if (q) results = words.size > 0 && el('div', { style: { display: 'grid', gap: '10px' } }, el('p', {}, 'Press a word to take it off the big screen.'), el('div', { className: 'chips' }, [...words].sort((a, b) => b[1] - a[1]).map(([w, c]) => btn('w' + w, `${w} ${c}`, () => conn.send({ t: 'unword', w }), ''))));
    if (!q?.options) tiles = tilesFor = null;
    else if (tilesFor !== q.graph) { tilesFor = q.graph; tiles = el('div', { className: 'pickgraph' }, el('p', {}, hidden ? 'Show the result as' : 'Show as'), graphTiles(q.graph, graph => conn.send({ t: 'graph', graph }))); }
    livePane.replaceChildren(...[
      el('div', { className: 'now' }, el('div', {}, el('h2', {}, head), sub && el('p', {}, sub),
        s.phase !== 'end' && el('p', { className: 'joincode' }, 'Join code ', el('b', {}, `${code.slice(0, 3)} ${code.slice(3)}`)),
        lobby && el('p', {}, 'Join link: ', el('a', { className: 'link', href: `${join}/j/${code}`, target: '_blank' }, `${join}/j/${code}`))),
        label && btn('next', label, async () => { if (lobby && pending && !await save()) return; conn.send({ t: 'next', phase: s.phase, index: s.index }); }, 'next')),
      results,
      tiles,
      el('div', { className: 'tools' },
        el('a', { className: 'btn', href: `${base}/screen/${code}#${key}`, target: 'sas-screen' }, 'Open the big screen'),
        preview.stage.calm && btn('motion', 'Turn on animation', () => { preview.stage.allowMotion(); drawLive(); }),
        lobby && btn('bots', 'Rehearse with 150 pretend people', () => conn.send({ t: 'bots', count: 150 })),
        !lobby && btn('reset', restartArmed ? 'Press again to clear all answers' : 'Restart event', () => {
          if (restartArmed) { restartArmed = false; conn.send({ t: 'reset' }); return; }
          restartArmed = true; drawLive(); setTimeout(() => { restartArmed = false; drawLive(); }, 4000);
        })),
      !lobby && el('p', {}, 'Restart the event to edit its questions.'),
    ].filter(Boolean));
    if (focus) [...livePane.querySelectorAll('button')].find(b => b.dataset.k === focus)?.focus();
  }
  let restartArmed = false;

  // ---- editing ---------------------------------------------------------------------
  function drawList() {
    listPane.replaceChildren(el('h2', { style: { 'margin-bottom': '12px' } }, 'Questions'),
      el('ol', { className: 'deck' }, deck.map((q, i) => el('li', {}, el('button', { className: i === at ? 'on' : '', 'aria-current': i === at ? 'true' : null, style: { '--c': `var(--c${KIND_COLOR[q.type]})` }, onclick: () => { at = i; draw(); } }, el('span', {}, q.text || 'New question', el('small', {}, KINDS[q.type])))))),
      el('div', { className: 'adds' }, Object.entries(KINDS).map(([type, label]) => el('button', { className: 'btn', onclick: () => {
        const q = { type, text: '' };
        if (type !== 'words') Object.assign(q, { options: ['', ''], graph: 'columns' });
        if (type === 'quiz') Object.assign(q, { correct: 0, seconds: 20 });
        at = deck.push(q) - 1;
        draw(); formPane.querySelector('textarea').focus();
      } }, `Add ${label.toLowerCase()}`))));
  }

  function drawForm() {
    const q = deck[at];
    if (!q) return formPane.replaceChildren(el('p', {}, 'Add a question to begin.'));
    const move = d => { [deck[at], deck[at + d]] = [deck[at + d], deck[at]]; at += d; draw(); later(); };
    const parts = [el('label', {}, KINDS[q.type], el('textarea', { rows: 2, maxLength: 160, value: q.text, placeholder: 'What do you want to ask?', oninput: e => { q.text = e.target.value; drawList(); later(); } }))];
    if (q.options) parts.push(el('fieldset', {}, el('legend', { style: { 'margin-bottom': '8px' } }, q.type === 'quiz' ? 'Answers. Mark the correct one.' : 'Answers'),
      q.options.map((o, i) => el('div', { className: 'line' },
        q.type === 'quiz' && el('input', { type: 'radio', name: 'correct', checked: q.correct === i, 'aria-label': `Answer ${i + 1} is correct`, onchange: () => { q.correct = i; later(); } }),
        el('input', { value: o, maxLength: 60, 'aria-label': `Answer ${i + 1}`, placeholder: `Answer ${i + 1}`, oninput: e => { q.options[i] = e.target.value; later(); } }),
        q.options.length > 2 && el('button', { type: 'button', className: 'btn', 'aria-label': `Remove answer ${i + 1}`, onclick: () => { q.options.splice(i, 1); if (q.correct > i || q.correct >= q.options.length) q.correct--; drawForm(); later(); } }, 'Remove'))),
      q.options.length < 6 && el('div', {}, el('button', { className: 'btn', onclick: () => { q.options.push(''); drawForm(); [...formPane.querySelectorAll('.line input:not([type=radio])')].pop().focus(); } }, 'Add answer'))));
    if (q.type === 'quiz') parts.push(el('label', { style: { 'max-width': '180px' } }, 'Seconds to answer', el('input', { type: 'number', min: 5, max: 120, value: q.seconds, onchange: e => { q.seconds = Math.min(120, Math.max(5, +e.target.value || 20)); e.target.value = q.seconds; later(); } })));
    if (q.type === 'poll') parts.push(el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: !!q.hide, onchange: e => { q.hide = e.target.checked; later(); } }), 'Hide results until voting closes'));
    if (q.options) parts.push(el('fieldset', {}, el('legend', { style: { 'margin-bottom': '8px' } }, 'Graph on the big screen'), graphTiles(q.graph ?? 'columns', id => { q.graph = id; drawForm(); later(); formPane.querySelector(`[data-k=g${id}]`)?.focus(); })));
    if (q.type === 'words') parts.push(el('p', {}, 'Each person can send up to three words. Repeated words grow.'));
    parts.push(el('div', { className: 'row' },
      el('button', { className: 'btn', disabled: at === 0, onclick: () => move(-1) }, 'Move up'),
      el('button', { className: 'btn', disabled: at === deck.length - 1, onclick: () => move(1) }, 'Move down'),
      el('button', { className: 'btn', onclick: () => { deck.splice(at, 1); at = Math.max(0, at - 1); draw(); later(); } }, 'Delete question')));
    formPane.replaceChildren(el('div', { className: 'form' }, parts));
  }
  function draw() { drawList(); drawForm(); }
  draw();
}

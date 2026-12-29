// The big screen: decides what each moment of the event looks like and drives the Stage.
import { GRAPHS, makeGraph } from './graphs.js';
import { ACCENT, COLORS, INK, Stage } from './stage.js';
import { el } from './net.js';
import qrcode from './vendor/qrcode.js';

export const nextLabel = s => {
  const last = s.index >= s.total - 1;
  if (s.phase === 'lobby') return s.total ? 'Start' : '';
  if (s.phase === 'open') return s.q?.type === 'quiz' ? 'Show the answer' : 'Close voting';
  if (s.phase === 'closed' && s.q?.type === 'quiz' && !last) return 'Show the scores';
  if (s.phase === 'end') return '';
  return last ? (s.hasQuiz ? 'Show the winners' : 'Finish') : 'Next question';
};

export function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const box = document.createElement('div');
  box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 14, scalable: true }); // made here from numbers only
  const svg = box.firstElementChild;
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code to join');
  return svg;
}

export function mountScreen(root, { send, join, close = () => {}, keys = true }) {
  const canvas = el('canvas', { className: 'dots' });
  const layer = el('div');
  const status = el('div', { className: 'sr', 'aria-live': 'polite' });
  const go = el('button', { className: 'go', onclick: () => next() });
  const full = el('button', { onclick: () => toggleFull() }, 'Full screen');
  const move = el('button', { onclick: () => { stage.allowMotion(); move.remove(); } }, 'Turn on animation');
  const pick = el('select', { 'aria-label': 'Graph', hidden: true, onchange: () => { send({ t: 'graph', graph: pick.value }); pick.blur(); } },
    ...Object.entries(GRAPHS).map(([id, [name]]) => el('option', { value: id }, name)));
  const bar = el('div', { className: 'bar' }, move, pick, full, go);
  const notice = el('div', { className: 'notice', hidden: true });
  root.classList.add('screen');
  root.replaceChildren(canvas, layer, status, bar, notice);
  const stage = new Stage(canvas);
  if (!stage.calm) move.remove();

  let s = null, scene = '', votes = new Map(), voters = new Set(), place = () => {}, everyFrame = () => {}, endsAt = 0;
  const joinShort = join.replace(/^https?:\/\//, '');

  function next() { if (s) send({ t: 'next', phase: s.phase, index: s.index }); }
  function toggleFull() { document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.().catch(() => {}); }

  const onKey = e => {
    if (e.target.closest?.('input, textarea, button, select') || e.metaKey || e.ctrlKey) return;
    if (['ArrowRight', ' ', 'PageDown', 'Enter'].includes(e.key)) { e.preventDefault(); if (!e.repeat) next(); }
    else if (e.key === 'f') toggleFull();
  };
  if (keys) addEventListener('keydown', onKey);
  let hideBar;
  root.addEventListener('pointermove', () => { bar.classList.add('show'); clearTimeout(hideBar); hideBar = setTimeout(() => bar.classList.remove('show'), 2200); });

  stage.onresize = () => { root.style.setProperty('--u', stage.u + 'px'); place(); };
  root.style.setProperty('--u', stage.u + 'px');
  document.fonts?.ready.then(() => { stage.wordsDirty = true; });

  const loop = () => { tickClock(); everyFrame(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);

  // ---- pieces ---------------------------------------------------------------
  let clock, sideCount;
  function tickClock() {
    if (!endsAt || !clock) return;
    const left = Math.max(0, endsAt - performance.now()), secs = Math.ceil(left / 1000), late = secs <= 5;
    if (stage.arc) Object.assign(stage.arc, { left: left / (s.q.seconds * 1000), late });
    if (clock.textContent !== String(secs)) { clock.textContent = secs; clock.classList.toggle('late', late); }
  }

  function header(text, swap = true) {
    const len = text.length;
    sideCount = el('div', { className: 'count' });
    return el('header', { className: 'over top' + (swap ? ' swap' : '') },
      el('h1', { style: { '--size': len < 34 ? 80 : len < 70 ? 64 : len < 110 ? 52 : 44 } }, text),
      el('div', { className: 'side' }, s.q ? sideCount : null, el('div', {}, joinShort ? `Join at ${joinShort} with ` : 'Sample code ', el('b', {}, `${s.code.slice(0, 3)} ${s.code.slice(3)}`))));
  }
  const joinedText = () => { const n = stage.dots.size; return n === 0 ? 'Waiting for the first person' : n === 1 ? '1 person has joined' : `${n} people have joined`; };
  function counts() {
    if (sideCount) sideCount.textContent = `${voters.size} of ${stage.dots.size} answered`;
    const c = layer.querySelector('.joined');
    if (c) c.textContent = joinedText();
    if (scene === 'hold' && mid && !clock) { mid.textContent = voters.size; mid.style.fontSize = stage.H * 0.205 * (voters.size > 99 ? 0.4 : 0.56) + 'px'; }
  }
  let mid;

  // ---- scenes -----------------------------------------------------------------
  function lobby() {
    stage.release(0.9, 0.12); // low on the screen, to leave room for a large code and QR code
    layer.replaceChildren(el('section', { className: 'over lobby' },
      el('h1', { style: { '--size': s.title.length < 44 ? 68 : 48 } }, s.title),
      el('div', { className: 'ways' }, el('div', {}, el('p', {}, joinShort ? `Go to ${joinShort} and enter` : 'Phones join with a code like'),
        el('div', { className: 'code', 'aria-label': s.code }, [...s.code].map(d => el('span', {}, d))),
        el('p', { className: 'joined' }, joinedText())),
      ...(join ? [qrSvg(`${join}/j/${s.code}`)] : []))));
    place = () => {};
  }

  /** Answers that must stay secret for now gather in one ring, around the clock or the count. */
  function hold() {
    const { q } = s, k = q.options.length;
    stage.release();
    scene = 'hold';
    const centre = () => ({ x: stage.W / 2, y: stage.H * 0.47, R: stage.H * 0.205 });
    const ring = hold.ring = stage.addRing(centre(), ACCENT, 0.56);
    const labels = q.options.map(o => el('div', { className: 'label' }, el('span', {}, o)));
    mid = el('div', { className: 'mid' });
    clock = q.type === 'quiz' ? mid : null;
    layer.replaceChildren(header(q.text), ...labels, mid);
    place = () => {
      const { W, H, u } = stage, c = Object.assign(ring, centre()), col = Math.min(W * 0.9 / k, 440 * u);
      mid.style.cssText = `left:${c.x}px;top:${c.y}px;font-size:${c.R * (voters.size > 99 && !clock ? 0.4 : 0.56)}px`;
      if (clock) stage.arc = { ...stage.arc, x: c.x, y: c.y, r: c.R * 0.56 * 0.86 };
      labels.forEach((l, i) => { l.style.cssText = `left:${W / 2 + (i - (k - 1) / 2) * col}px;top:${H * 0.705}px;width:${col - 24 * u}px`; });
    };
    place();
    let i = 0;
    for (const [n] of votes) throwVote(n, -1, 0.2 + i++ / votes.size * 0.8);
  }

  /** swap: the same votes in another graph, chosen by the host. */
  function result(swap = false) {
    const { q, phase } = s, closed = phase === 'closed', fromHold = scene === 'hold';
    if (scene === 'result' && !swap) { // the graph is already up and voting has just closed
      layer.querySelector('.top').replaceWith(header(q.text, false));
      stage.graph.closed = true;
      everyFrame = result.frame; // the last votes may still be on their way in
      return;
    }
    if (!fromHold && !swap) stage.release();
    scene = 'result';
    const graph = result.graph = makeGraph(q.graph, COLORS.slice(0, q.options.length));
    graph.id = q.graph;
    graph.setVotes([...votes]);
    graph.closed = closed;
    if (fromHold) { stage.arc = null; stage.scatter(hold.ring); }
    stage.setGraph(graph);
    const labels = q.options.map((o, i) => {
      const pct = el('b'), num = el('small'), node = el('div', { className: 'tip', style: { '--c': `var(--c${i})`, opacity: 0 } }, el('div', {}, pct, num), el('span', {}, o));
      return { pct, num, node };
    });
    layer.replaceChildren(swap ? layer.querySelector('.top') : header(q.text, !fromHold), ...labels.map(l => l.node));
    place = () => {
      const { W, H, u } = stage;
      graph.fit(W, H, u);
      for (const l of labels) { l.w = graph.labelW; l.node.style.width = l.w + 'px'; l.h = l.node.offsetHeight + 12 * u; }
      graph.labelH = Math.max(...labels.map(l => l.h));
    };
    place();
    document.fonts?.ready.then(() => place());

    const many = votes.size, span = stage.calm ? 0 : many < 2 ? 0.4 : fromHold ? 3.2 : swap ? 1.6 : 1, wait = fromHold ? 0.4 : 0;
    if (many && span) graph.replay(span);
    let i = 0;
    for (const [n, v] of votes) {
      const d = stage.dots.get(n);
      if (swap && d && d.pin?.r === 0) stage.settle(d, graph, v); // already part of the result
      else throwVote(n, v, wait + i / many * span);
      i++;
    }

    everyFrame = result.frame = () => {
      const { n, counts } = graph.tally();
      graph.place(labels);
      graph.leads = labels.flatMap((l, a) => {
        const f = !l.glide || stage.calm || !n || l.atX === undefined ? 1 : 0.14;
        l.atX = f === 1 ? l.x : l.atX + (l.x - l.atX) * f; l.atY = f === 1 ? l.y : l.atY + (l.y - l.atY) * f;
        if (l.was !== l.align) { l.was = l.align; l.node.dataset.align = l.align; }
        l.node.style.opacity = n ? 1 : 0;
        l.node.style.transform = `translate(${l.atX}px, ${l.atY}px) translateY(-50%)`;
        const c = counts[a], pct = graph.inside?.(a) ? '' : `${Math.round(n ? c / n * 100 : 0)}%`, num = `${c.toLocaleString()} ${c === 1 ? 'vote' : 'votes'}`;
        if (l.last !== pct + num) { l.last = pct + num; l.pct.textContent = pct; l.num.textContent = num; }
        return l.lead ? [l.lead(l.atX, l.atY)] : [];
      });
    };
    if (closed && q.type === 'quiz') stage.after(span + 0.7, () => {
      if (result.graph !== graph) return;
      graph.best = q.correct;
      labels.forEach((l, a) => l.node.classList.add(a === q.correct ? 'right' : 'wrong'));
      status.textContent = `The answer is ${q.options[q.correct]}`;
    });
  }

  function throwVote(n, v, delay = 0) {
    const d = stage.dots.get(n);
    if (!d) return;
    if (scene === 'hold' && v < 0) stage.enter(d, hold.ring, delay);
    else if (scene === 'result' && v >= 0) stage.feed(d, result.graph, v, delay);
  }

  function words() {
    const same = scene === 'words';
    if (!same) stage.release();
    scene = 'words';
    layer.replaceChildren(header(s.q.text, !same));
    if (!same) { for (const [w, c] of s.words) stage.addWord(w, c); for (const n of voters) { const d = stage.dots.get(n); if (d) d.mark = ACCENT; } }
    place = () => { const { W, H } = stage; stage.setWordArea({ x: W * 0.05, y: H * 0.25, w: W * 0.9, h: H * 0.56 }); };
    place();
  }

  function flyWord(text, n) {
    const d = stage.dots.get(n), at = stage.words.get(text), a = stage.area;
    const x = at?.gx ?? a.x + a.w * (0.3 + Math.random() * 0.4), y = at?.gy ?? a.y + a.h * (0.3 + Math.random() * 0.4);
    const land = () => { if (scene === 'words') stage.addWord(text); };
    d ? stage.carry(d, x, y, land) : land();
  }

  function board() {
    stage.release();
    layer.replaceChildren(header('Scores so far'));
    const rows = s.board;
    const items = rows.map((r, i) => {
      const who = el('div', { className: 'who' }, r.name), pts = el('div', { className: 'pts' }), row = el('div', { className: 'row' }, who, pts);
      layer.append(row);
      return { r, i, dot: stage.dots.get(r.n), who, pts, row, score: r.prev, y: null };
    }).filter(it => it.dot);
    // The line runs from just below the lowest score shown, so close scores still spread out.
    const top = Math.max(1, ...rows.map(r => r.score)), low = Math.min(...rows.map(r => r.score));
    const from = Math.max(0, low - Math.max((top - low) * 0.6, top * 0.02));
    const share = v => Math.max(0, (v - from) / (top - from));
    const lanes = items.map(() => { const l = { grow: 0 }; stage.lanes.push(l); return l; });
    let moved = false;
    place = () => {
      const { W, H, u } = stage, x0 = W * 0.3, x1 = W * 0.84, at = i => H * (0.265 + i * 0.094);
      lanes.forEach((l, i) => Object.assign(l, { x0, x1, y: at(i) }));
      items.forEach(it => {
        const off = !moved && (it.r.prevRank > 6 || !it.r.prev);
        if (!off) it.dot.pin = { x: x0 + (x1 - x0) * share(moved ? it.r.score : it.r.prev), y: at(moved ? it.i : it.r.prevRank - 1), r: (moved && it.i === 0 ? 17 : 12) * u, color: moved && it.i === 0 ? ACCENT : INK };
        it.row.style.visibility = off ? 'hidden' : '';
        it.who.style.cssText = `left:${W * 0.05}px;width:${W * 0.22}px`;
      });
    };
    place();
    stage.after(items.some(it => it.r.prev > 0) ? 1.6 : 0.5, () => { moved = true; place(); });
    everyFrame = () => {
      for (const it of items) {
        const pin = it.dot.pin;
        if (!pin) continue;
        it.y = it.y === null ? pin.y : it.y + (pin.y - it.y) * 0.09;
        it.row.style.top = it.y + 'px';
        it.score += ((moved ? it.r.score : it.r.prev) - it.score) * 0.07;
        it.pts.textContent = Math.round(it.score).toLocaleString();
        it.pts.style.left = stage.W * 0.87 + 'px';
      }
    };
  }

  function end() {
    stage.release();
    const winners = (s.board ?? []).filter(r => r.score > 0).slice(0, 3);
    layer.replaceChildren(header(winners.length ? 'Final result' : 'Thank you for taking part'));
    const all = [...stage.dots.values()];
    const groups = []; // each place gets a ring made of part of the crowd
    const add = (at, share, color, inside, name, note) => {
      const ring = stage.addRing(at(), color, 0.4);
      const num = el('div', { className: 'mid' }, inside), label = el('div', { className: 'label', style: { opacity: 0 } }, el('span', {}, name), el('small', {}, note));
      layer.append(num, label);
      groups.push(() => {
        const p = at();
        Object.assign(ring, p);
        num.style.cssText = `left:${p.x}px;top:${p.y}px;font-size:${p.R * 0.34}px`;
        Object.assign(label.style, { left: p.x + 'px', top: p.y + p.R + 26 * stage.u + 'px', width: 420 * stage.u + 'px', opacity: 1 });
      });
      groups.at(-1)();
      const crowd = all.splice(0, Math.ceil(stage.dots.size * share));
      crowd.forEach((d, i) => stage.enter(d, ring, 0.1 + i / crowd.length * 0.9));
      return ring;
    };
    place = () => groups.forEach(f => f());
    const { length: many } = winners;
    if (!many) {
      add(() => ({ x: stage.W / 2, y: stage.H * 0.5, R: stage.H * 0.24 }), 1, ACCENT, stage.dots.size.toLocaleString(), `${s.answers.toLocaleString()} answers across ${s.total} questions`, '');
      return;
    }
    const X = [0, -1, 1], R = [0.235, 0.16, 0.12], share = [0.6, 0.27, 0.13];
    winners.forEach((r, i) => stage.after([many > 1 ? 3.4 : 0.6, 1.9, 0.4][i], () => {
      const ring = add(() => ({ x: stage.W / 2 + X[i] * 490 * stage.u, y: stage.H * 0.47, R: stage.H * R[i] }), share[i], i ? INK : ACCENT, String(i + 1), r.name, `${r.score.toLocaleString()} points`);
      status.textContent = `Number ${i + 1}: ${r.name}`;
      if (!i) for (const t of [1.7, 2.4, 3.1]) stage.after(t, () => stage.pulse(ring));
    }));
  }

  // ---- messages ------------------------------------------------------------------
  function receive(m) {
    if (m.t === 'error') { notice.textContent = m.error; notice.hidden = false; if (m.fatal) close(); return; }
    if (m.t === 'state') {
      const again = s && s.phase === m.phase && s.index === m.index && scene; // a reconnect, not a new moment
      s = m;
      stage.sync(m.people);
      const label = nextLabel(m);
      go.textContent = label; go.hidden = !label;
      pick.hidden = !m.q?.options; if (m.q?.graph) pick.value = m.q.graph;
      endsAt = m.left ? performance.now() + m.left : 0;
      if (m.votes) { votes = new Map(m.votes); voters = new Set(votes.keys()); }
      else { votes = new Map(); voters = new Set(m.voters ?? []); }
      if (again && m.phase !== 'lobby') {
        if (scene === 'result' && stage.graph.id !== m.q.graph) result(true);
        if (m.phase === 'open') for (const [n, v] of votes) if (!stage.dots.get(n)?.goal) throwVote(n, v);
        if (scene === 'result') stage.graph.setVotes([...votes]);
        for (const [w, c] of m.words ?? []) { const have = stage.words.get(w)?.c ?? 0; if (c > have) stage.addWord(w, c - have); }
        return counts();
      }
      everyFrame = () => {};
      clock = mid = null;
      if (m.phase === 'lobby') { scene = 'lobby'; lobby(); }
      else if (m.phase === 'board') { scene = 'board'; board(); }
      else if (m.phase === 'end') { scene = 'end'; end(); }
      else {
        if (m.phase === 'open') scene = '';
        if (m.q.type === 'words') words();
        else if (m.phase === 'open' && (m.q.type === 'quiz' || m.q.hide)) hold();
        else result();
        status.textContent = m.q.text;
      }
      counts();
    } else if (m.t === 'live' && s) {
      for (const p of m.join) stage.add(p, scene === 'lobby');
      for (const [n, v] of m.votes) { votes.delete(n); votes.set(n, v); voters.add(n); throwVote(n, v, Math.random() * 0.08); }
      if (m.votes.length && scene === 'result') stage.graph.setVotes([...votes]);
      for (const [w, n] of m.words) { voters.add(n); flyWord(w, n); }
      for (let i = 0; i < m.react; i++) stage.ripple(Math.random() * stage.W);
      counts();
    } else if (m.t === 'graph' && s?.q) {
      s.q.graph = pick.value = m.graph;
      if (scene === 'result') result(true); // a hidden result changes when it is revealed
    } else if (m.t === 'unword') stage.dropWord(m.w);
  }

  return { receive, stage, online(ok) { if (ok) notice.hidden = true; else { notice.textContent = 'Connection lost. Trying again.'; notice.hidden = false; } } };
}

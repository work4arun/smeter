import test from 'node:test';
import assert from 'node:assert/strict';
import { GRAPHS, countsOverTime, makeGraph, soften, spread } from '../public/graphs.js';
import { GRAPHS as ALLOWED } from '../shared/room.js';

const COLORS = ['#112233', '#445566', '#778899'];
const run = (g, frames, people = 5) => { for (let i = 0; i < frames; i++) g.tick(0.016, people, false); };
const votes = list => list.map((v, i) => [i + 1, v]);

// Accepts any drawing call, and fails the test if one is given a number that is not real.
globalThis.Path2D ??= class { };
const check = args => { for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), 'drew with a number that is not real'); };
const pen = () => new Proxy({}, {
  get: (t, k) => k in t ? t[k] : (...a) => { check(a); if (k === 'arc') assert.ok(a[2] >= 0, 'negative radius'); return k === 'createLinearGradient' ? { addColorStop: (s) => assert.ok(s >= 0 && s <= 1) } : { width: 10 }; },
  set: (t, k, v) => { check([v]); t[k] = v; return true; },
});
for (const m of ['moveTo', 'lineTo', 'bezierCurveTo']) Path2D.prototype[m] = (...a) => check(a);

test('the server and the screen know the same graphs', () => assert.deepEqual(Object.keys(GRAPHS), ALLOWED));

test('counts follow the order votes came in', () => assert.deepEqual(countsOverTime([0, 1, 1], 2), [[0, 0], [1, 0], [1, 1], [1, 2]]));

test('smoothing never changes the final result', () => {
  const rows = countsOverTime(Array.from({ length: 300 }, (_, i) => (i * i) % 3), 3);
  assert.deepEqual(soften(rows, 20, 3).at(-1), rows.at(-1));
});

for (const id of Object.keys(GRAPHS)) test(`${id}: no votes, one vote, a changed vote, a replay and a revealed answer`, () => {
  const g = makeGraph(id, COLORS), cx = pen(), labels = COLORS.map(() => ({ w: 100, h: 40 }));
  const look = () => {
    g.place(labels); g.draw(cx, 'sans-serif');
    for (const l of labels) assert.ok(Number.isFinite(l.x) && Number.isFinite(l.y));
    for (let a = 0; a < 3; a++) assert.ok(Object.values(g.spot(a, 0.4)).every(Number.isFinite));
  };
  g.labelH = 40; g.fit(1280, 720, 2 / 3);
  look(); run(g, 1); look();
  g.setVotes(votes([1])); for (let i = 0; i < 60; i++) { run(g, 5); look(); }
  assert.deepEqual(g.tally(), { n: 1, counts: [0, 1, 0] });
  g.setVotes([[2, 0], [3, 0], [4, 0], [1, 2]]); run(g, 1); look();
  g.closed = true; g.replay(1); for (let i = 0; i < 40; i++) { run(g, 10); look(); }
  assert.deepEqual(g.tally(), { n: 4, counts: [3, 0, 1] });
  assert.ok(Math.abs(g.sh[0] - 0.75) < 0.01);
  g.best = 0; run(g, 200); look();
  assert.ok(g.dim[0] < 0.01 && g.dim[1] > 0.99);
});

test('the end of the lines and areas is the exact result', () => {
  for (const id of ['lines', 'area']) {
    const g = makeGraph(id, COLORS);
    g.setVotes(votes(Array.from({ length: 200 }, (_, i) => (i * i) % 3))); run(g, 600);
    assert.deepEqual(g.at(g.shown), g.counts.at(-1).map(c => c / 200));
  }
});

test('labels at the same height are moved apart inside the graph', () => {
  const l = spread([{ y: 50, h: 20 }, { y: 50, h: 20 }, { y: 99, h: 20 }], 0, 100).sort((a, b) => a.y - b.y);
  assert.ok(l[1].y - l[0].y > 19.5 && l[2].y - l[1].y > 19.5 && l[2].y <= 90);
});

test('bars line up by votes, and equal answers keep their order', () => {
  const g = makeGraph('bars', COLORS);
  g.setVotes(votes([2, 1, 2, 1, 2])); run(g, 400);
  assert.deepEqual(g.rank, [2, 1, 0]);
  g.setVotes(votes([0, 1, 2])); run(g, 400);
  assert.deepEqual(g.rank, [0, 1, 2]);
});

for (const id of Object.keys(GRAPHS)) test(`${id}: movement settles on the real result and the winner is celebrated once`, () => {
  const g = makeGraph(id, COLORS); let bursts = 0;
  g.burst = (a, many) => { if (many > 40) { bursts++; assert.equal(a, 1); } };
  g.setVotes(votes([1, 1, 0, 1])); g.closed = true; g.replay(1); run(g, 900);
  assert.equal(bursts, 1);
  [0.25, 0.75, 0].forEach((v, a) => assert.ok(Math.abs(g.len[a] - v) < 0.001 && Math.abs(g.sh[a] - v) < 0.001));
  assert.equal(g.rise(2), 1);
});

test('someone who asked for less motion gets the result with nothing moving', () => {
  const g = makeGraph('columns', COLORS);
  g.setVotes(votes([0, 1, 1])); g.closed = true; for (let i = 0; i < 100; i++) g.tick(0.016, 3, true);
  assert.equal(g.sparks.length + g.notes.length + Math.max(...g.hit), 0);
});

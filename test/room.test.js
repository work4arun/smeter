import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, cleanDeck, sampleDeck } from '../shared/room.js';

const deck = () => cleanDeck([
  { id: 'p', type: 'poll', text: 'Poll', options: ['A', 'B'] },
  { id: 'w', type: 'words', text: 'Words' },
  { id: 'q', type: 'quiz', text: 'Quiz', options: ['A', 'B', 'C'], correct: 2, seconds: 10 },
  { id: 'z', type: 'quiz', text: 'Quiz 2', options: ['A', 'B'], correct: 0, seconds: 10 },
]);
function setup(t) {
  const clock = { t: 1000 };
  const room = new Room({ code: '123456', key: 'k', deck: deck() }, { now: () => clock.t });
  t.after(() => room.dispose());
  const [a, b] = [room.join('ta', 'Ann'), room.join('tb', 'Bo')];
  return { room, clock, a: a.n, b: b.n };
}

test('deck checks', () => {
  assert.equal(sampleDeck().length, 5);
  assert.throws(() => cleanDeck([{ type: 'poll', text: 'x', options: ['a', ' '] }]), /two answers/);
  assert.throws(() => cleanDeck([{ type: 'quiz', text: 'x', options: ['a', 'b'] }]), /correct answer/);
  assert.throws(() => cleanDeck([{ type: 'quiz', text: 'x', options: ['a', '', 'b'], correct: 1 }]), /correct answer/);
  const [q] = cleanDeck([{ type: 'quiz', text: 'x', options: ['', 'a', 'b'], correct: 2 }]);
  assert.deepEqual([q.options, q.correct], [['a', 'b'], 1], 'correct answer follows its text when blanks go');
});

test('joining twice with one token is one person', t => {
  const { room, a } = setup(t);
  assert.equal(room.join('ta', 'Other').n, a);
  assert.equal(room.byN.size, 2);
  assert.throws(() => room.join('tc', '  '), /name/);
});

test('poll votes can change and count once', t => {
  const { room, a, b } = setup(t);
  room.next();
  assert.ok(room.answer(a, 'p', 0));
  assert.ok(room.answer(a, 'p', 1));
  assert.ok(room.answer(b, 'p', 1));
  assert.ok(!room.answer(b, 'p', 2) && !room.answer(b, 'q', 0) && !room.answer(b, 'p', '1'));
  assert.deepEqual(room.screenView().votes, [[a, 1], [b, 1]]);
  room.next();
  assert.ok(!room.answer(a, 'p', 0), 'closed');
});

test('votes are sent in the order they came, with a changed vote last', t => {
  const { room, clock, a, b } = setup(t);
  room.next();
  room.answer(b, 'p', 0); clock.t++;
  room.answer(a, 'p', 0); clock.t++;
  room.answer(b, 'p', 1);
  assert.deepEqual(room.screenView().votes, [[a, 0], [b, 1]]);
});

test('word cloud merges case, limits entries and hides words', t => {
  const { room, a, b } = setup(t);
  room.open(1);
  room.answer(a, 'w', ' Fun '); room.answer(b, 'w', 'fun');
  assert.ok(!room.answer(a, 'w', 'FUN'));
  room.answer(a, 'w', 'two'); room.answer(a, 'w', 'three');
  assert.ok(!room.answer(a, 'w', 'four'));
  assert.deepEqual(room.tally()[0], ['fun', 2]);
  room.hideWord('fun');
  assert.ok(!room.tally().some(([w]) => w === 'fun'));
});

test('quiz scores speed, keeps the answer secret and locks it', t => {
  const { room, clock, a, b } = setup(t);
  room.open(2);
  room.answer(a, 'q', 2);
  clock.t += 5000;
  room.answer(b, 'q', 2);
  assert.ok(!room.answer(a, 'q', 1));
  const view = JSON.stringify([room.screenView(), room.phoneView(a)]);
  assert.ok(!view.includes('correct'));
  assert.deepEqual(room.screenView().votes, [[a, -1], [b, -1]]);
  room.next();
  assert.equal(room.screenView().q.correct, 2);
  const [first, second] = room.ranking();
  assert.deepEqual([first.n, first.score, second.score], [a, 1000, 750]);
  assert.equal(room.phoneView(b).me.rank, 2);
});

test('a hidden poll shows nothing until it closes', t => {
  const { room, a } = setup(t);
  room.d.deck[0].hide = true;
  room.next();
  room.answer(a, 'p', 1);
  assert.deepEqual(room.screenView().votes, [[a, -1]]);
  room.next();
  assert.deepEqual(room.screenView().votes, [[a, 1]]);
});

test('the show runs in order and restart clears it', t => {
  const { room } = setup(t);
  const seen = [];
  for (let i = 0; i < 12; i++) { room.next(); seen.push(room.d.phase + room.d.index); }
  assert.deepEqual(seen.slice(0, 10), ['open0', 'closed0', 'open1', 'closed1', 'open2', 'closed2', 'board2', 'open3', 'closed3', 'end3']);
  assert.throws(() => room.setDeck('x', deck()), /Restart/);
  room.reset();
  assert.deepEqual([room.d.phase, room.byN.size, room.d.answers], ['lobby', 2, {}]);
});

test('an event survives being saved and loaded', t => {
  const { room, a } = setup(t);
  room.next(); room.answer(a, 'p', 1);
  const again = new Room(JSON.parse(JSON.stringify(room)));
  t.after(() => again.dispose());
  assert.deepEqual(again.screenView().votes, [[a, 1]]);
  assert.ok(again.knows('ta') && !again.knows('constructor'));
});

test('the host can change a graph while people vote, and only to one that exists', () => {
  const r = new Room({ code: '1', deck: cleanDeck([{ type: 'poll', text: 'Q', options: ['a', 'b'], graph: 'nope' }, { type: 'words', text: 'W' }]) });
  assert.equal(r.d.deck[0].graph, 'columns');
  const got = []; r.attach({ role: 'screen', send: m => got.push(m) });
  r.next(); r.setGraph('donut'); r.setGraph('nope');
  assert.deepEqual(got.at(-1), { t: 'graph', graph: 'donut' });
  r.close(); r.next(); r.setGraph('lines');
  assert.equal(r.q.graph, undefined);
  r.dispose();
});

test('events saved with a graph that no longer exists open with a chart that does', () => {
  const old = ['peaks', 'rings', 'threads', 'gauges', undefined, 'pie'].map((graph, i) => ({ id: 'q' + i, type: 'poll', text: 'Q', options: ['a', 'b'], graph }));
  const r = new Room({ code: '1', deck: old });
  assert.deepEqual(r.d.deck.map(q => q.graph), ['columns', 'donut', 'bars', 'columns', 'columns', 'pie']);
  r.dispose();
});

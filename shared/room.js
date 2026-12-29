// One live event: its questions, the people in it, their answers and what is on screen now.
// Pure JavaScript with no Node imports, so the same code can run in a browser demo.

export const COLORS = 6;
export const GRAPHS = ['columns', 'bars', 'pie', 'donut', 'lines', 'area']; // drawn in public/graphs.js
const RETIRED = { rings: 'donut', threads: 'bars', blocks: 'bars', squares: 'pie' }; // events saved with an older graph get the closest chart; the rest get columns
const graphOf = id => GRAPHS.includes(id) ? id : Object.hasOwn(RETIRED, id) ? RETIRED[id] : GRAPHS[0];
export const MAX_PEOPLE = 3000;
const WORDS_EACH = 3;
const FLUSH_MS = 80;
const GRACE_MS = 300; // answers sent just before the buzzer still count

export function clean(s, max) {
  const flat = String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, max).join('').trim();
}

const randomId = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');

/** Checks and tidies a list of questions. Throws an Error with a message the host can act on. */
export function cleanDeck(input) {
  if (!Array.isArray(input)) throw new Error('The questions could not be read.');
  if (input.length > 60) throw new Error('An event can hold up to 60 questions.');
  const ids = new Set();
  return input.map((q, i) => {
    const at = `Question ${i + 1}`;
    if (!['poll', 'words', 'quiz'].includes(q?.type)) throw new Error(`${at} has an unknown type.`);
    const text = clean(q.text, 160);
    if (!text) throw new Error(`${at} needs some question text.`);
    let id = clean(q.id, 32);
    if (!id || ids.has(id)) id = randomId();
    ids.add(id);
    const out = { id, type: q.type, text };
    if (q.type === 'words') return out;
    const raw = (Array.isArray(q.options) ? q.options : []).slice(0, COLORS).map(o => clean(o, 60));
    out.options = raw.filter(Boolean);
    if (out.options.length < 2) throw new Error(`${at} needs at least two answers.`);
    out.graph = graphOf(q.graph);
    if (q.type === 'poll') out.hide = !!q.hide;
    else {
      if (!Number.isInteger(q.correct) || !raw[q.correct]) throw new Error(`${at} needs a correct answer marked.`);
      out.correct = raw.slice(0, q.correct).filter(Boolean).length;
      out.seconds = Math.min(120, Math.max(5, Math.round(Number(q.seconds)) || 20));
    }
    return out;
  });
}

export function sampleDeck() {
  return cleanDeck([
    { type: 'poll', text: 'How did you get here today?', options: ['Drove', 'Train or bus', 'Walked or cycled', 'Joined from home'], graph: 'columns' },
    { type: 'words', text: 'Describe this year at work in one word' },
    { type: 'quiz', text: 'Which planet has the shortest day?', options: ['Earth', 'Jupiter', 'Mars', 'Venus'], correct: 1, seconds: 20, graph: 'donut' },
    { type: 'quiz', text: 'How many hearts does an octopus have?', options: ['One', 'Two', 'Three', 'Eight'], correct: 2, seconds: 20, graph: 'lines' },
    { type: 'poll', text: 'What should we do more of next year?', options: ['Team days', 'Learning time', 'Demos', 'Quiet focus days', 'Volunteering'], hide: true, graph: 'bars' },
  ]);
}

export class Room {
  constructor(data, { onDirty = () => {}, now = () => Date.now() } = {}) {
    this.d = {
      title: 'Untitled event', deck: [], people: {}, nextN: 1, answers: {}, hidden: {},
      phase: 'lobby', index: -1, openedAt: 0, deadline: 0, ...data,
    };
    for (const q of this.d.deck) if (q.options) q.graph = graphOf(q.graph);
    this.byN = new Map(Object.values(this.d.people).map(p => [p.n, p]));
    this.clients = new Set();
    this.onDirty = onDirty;
    this.now = now;
    this.timers = new Set();
    this.out = this.emptyOut();
    if (this.d.phase === 'open' && this.d.deadline) this.armDeadline();
  }

  get q() { return this.d.deck[this.d.index] ?? null; }
  get given() { return this.q ? (this.d.answers[this.q.id] ??= {}) : {}; }
  get secret() { const q = this.q; return !!q && this.d.phase === 'open' && (q.type === 'quiz' || !!q.hide); }

  // ---- people -----------------------------------------------------------
  join(token, name) {
    const known = this.d.people[token];
    if (known) return known;
    if (this.byN.size >= MAX_PEOPLE) throw new Error('This event is full.');
    name = clean(name, 24);
    if (!name) throw new Error('Type a name to join.');
    const n = this.d.nextN++;
    const p = { n, name, color: n % COLORS };
    this.d.people[token] = p;
    this.byN.set(n, p);
    this.out.join.push([n, p.name, p.color]);
    this.flushSoon();
    this.onDirty();
    return p;
  }

  knows(token) { return Object.hasOwn(this.d.people, token); }

  // ---- answers ----------------------------------------------------------
  /** Returns true when the answer counted. */
  answer(n, qid, v) {
    const q = this.q;
    if (this.d.phase !== 'open' || !q || q.id !== qid || !this.byN.has(n)) return false;
    const given = this.given;
    if (q.type === 'words') {
      const word = clean(v, 24).toLocaleLowerCase();
      const mine = given[n]?.v ?? [];
      if (!word || mine.length >= WORDS_EACH || mine.includes(word)) return false;
      given[n] = { v: [...mine, word] };
      if (!this.d.hidden[q.id]?.includes(word)) this.out.words.push([word, n]);
    } else {
      if (!Number.isInteger(v) || v < 0 || v >= q.options.length) return false;
      if (q.type === 'quiz') {
        if (given[n]) return false; // first answer is final
        const ms = this.now() - this.d.openedAt;
        const left = Math.max(0, 1 - ms / (q.seconds * 1000));
        given[n] = { v, pts: v === q.correct ? 500 + Math.round(500 * left) : 0 };
      } else given[n] = { v };
      given[n].at = this.now();
      this.out.votes.set(n, this.secret ? -1 : v);
    }
    this.flushSoon();
    this.onDirty();
    if (q.type === 'quiz' && this.everyoneIn()) this.after(700, () => { if (this.q === q && this.d.phase === 'open') this.close(); });
    return true;
  }

  everyoneIn() {
    const given = this.given;
    let live = 0;
    for (const c of this.clients) if (c.n) { live++; if (!given[c.n]) return false; }
    for (const p of this.byN.values()) if (p.bot) { live++; if (!given[p.n]) return false; }
    return live > 0;
  }

  tally() {
    const q = this.q;
    if (q?.type !== 'words') return [];
    const off = new Set(this.d.hidden[q.id] ?? []);
    const counts = new Map();
    for (const a of Object.values(this.given)) for (const w of a.v) if (!off.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 80);
  }

  /** Applause: each one sends a ripple through the crowd on the big screen. */
  applaud() {
    if (this.out.react >= 6) return;
    this.out.react++;
    this.flushSoon();
  }

  // ---- scores -----------------------------------------------------------
  /** Everyone ranked, with the score they had before the current question. */
  ranking() {
    const quiz = this.d.deck.filter(q => q.type === 'quiz');
    const now = this.q;
    const rows = [...this.byN.values()].map(p => {
      let score = 0, prev = 0;
      for (const q of quiz) {
        const pts = this.d.answers[q.id]?.[p.n]?.pts ?? 0;
        score += pts;
        if (q !== now) prev += pts;
      }
      return { n: p.n, name: p.name, color: p.color, score, prev };
    });
    [...rows].sort((a, b) => b.prev - a.prev || a.n - b.n).forEach((r, i) => { r.prevRank = i + 1; });
    rows.sort((a, b) => b.score - a.score || a.n - b.n);
    rows.forEach((r, i) => { r.rank = i && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1; });
    return rows;
  }

  // ---- running the show -------------------------------------------------
  next() {
    const { phase, index, deck } = this.d;
    if (phase === 'open') return this.close();
    if (phase === 'end') return;
    if (phase === 'closed' && this.q.type === 'quiz' && index < deck.length - 1) return this.go('board');
    if (index + 1 < deck.length) return this.open(index + 1);
    if (deck.length) this.go('end');
  }

  open(i) {
    const q = this.d.deck[i];
    if (!q) return;
    this.d.index = i;
    if (q.type === 'quiz') delete this.d.answers[q.id];
    this.d.openedAt = this.now();
    this.d.deadline = q.type === 'quiz' ? this.d.openedAt + q.seconds * 1000 : 0;
    this.go('open');
    if (this.d.deadline) this.armDeadline();
    this.runBots();
  }

  close() { if (this.d.phase === 'open') { this.d.deadline = 0; this.go('closed'); } }

  armDeadline() {
    const q = this.q;
    this.after(Math.max(0, this.d.deadline - this.now()) + GRACE_MS, () => { if (this.q === q) this.close(); });
  }

  go(phase) {
    this.flush();
    this.clearTimers();
    this.d.phase = phase;
    this.onDirty();
    this.sendAll();
  }

  /** Back to the lobby with no answers. Real people stay; pretend ones leave. */
  reset() {
    this.clearTimers();
    this.out = this.emptyOut();
    for (const [token, p] of Object.entries(this.d.people)) if (p.bot) { delete this.d.people[token]; this.byN.delete(p.n); }
    Object.assign(this.d, { answers: {}, hidden: {}, index: -1, openedAt: 0, deadline: 0 });
    this.go('lobby');
  }

  setDeck(title, deck) {
    if (this.d.phase !== 'lobby') throw new Error('Restart the event before you change its questions.');
    const tidy = cleanDeck(deck);
    this.d.title = clean(title, 80) || 'Untitled event';
    this.d.deck = tidy;
    this.onDirty();
    this.sendAll();
  }

  /** Show the current question's result as another graph. Works while people are voting. */
  setGraph(graph) {
    const q = this.q;
    if (!q?.options || !GRAPHS.includes(graph) || q.graph === graph) return;
    q.graph = graph;
    this.onDirty();
    this.sendScreens({ t: 'graph', graph });
  }

  hideWord(word) {
    const q = this.q;
    if (q?.type !== 'words') return;
    const list = (this.d.hidden[q.id] ??= []);
    if (typeof word !== 'string' || list.includes(word) || list.length > 500) return;
    list.push(word);
    this.onDirty();
    this.sendScreens({ t: 'unword', w: word });
  }

  // ---- pretend people, for rehearsing alone -------------------------------
  addBots(count) {
    const first = ['Asha', 'Ben', 'Chitra', 'Dev', 'Elena', 'Farid', 'Grace', 'Hari', 'Ines', 'Jon', 'Kavya', 'Liam', 'Meena', 'Noor', 'Omar', 'Priya', 'Quinn', 'Ravi', 'Sofia', 'Tom', 'Uma', 'Victor', 'Wei', 'Yusuf', 'Zoe'];
    count = Math.min(500, Math.max(0, count | 0), MAX_PEOPLE - this.byN.size);
    for (let i = 0; i < count; i++) {
      this.after(Math.random() * Math.min(6000, count * 60), () => {
        const token = 'bot-' + randomId();
        const p = this.join(token, first[Math.random() * first.length | 0] + ' ' + String.fromCharCode(65 + Math.random() * 26 | 0));
        p.bot = true;
        if (this.d.phase === 'open') this.botAnswers(p);
      }, true);
    }
  }

  runBots() { for (const p of this.byN.values()) if (p.bot) this.botAnswers(p); }

  botAnswers(p) {
    const q = this.q;
    const words = ['busy', 'exciting', 'growth', 'teamwork', 'fast', 'proud', 'challenging', 'fun', 'learning', 'chaotic', 'rewarding', 'bold', 'coffee', 'change', 'together', 'surprising', 'focused', 'creative', 'long', 'momentum', 'brave', 'curious', 'grateful', 'meetings'];
    const span = q.type === 'quiz' ? Math.min(9000, q.seconds * 800) : 8000;
    this.after(500 + span * Math.random() ** 1.4, () => {
      let v;
      if (q.type === 'words') v = words[Math.floor(words.length * Math.random() ** 2)];
      else if (q.type === 'quiz' && Math.random() < 0.45) v = q.correct;
      else v = Math.floor(q.options.length * Math.random() ** 1.35);
      this.answer(p.n, q.id, v);
      if (Math.random() < 0.06) this.applaud();
    });
  }

  // ---- timers: cleared whenever the screen changes, unless kept -----------
  after(ms, fn, keep = false) {
    const t = { keep };
    t.id = setTimeout(() => { this.timers.delete(t); fn(); }, ms);
    this.timers.add(t);
  }
  clearTimers(all = false) {
    for (const t of this.timers) if (all || !t.keep || this.d.phase === 'end') { clearTimeout(t.id); this.timers.delete(t); }
  }
  dispose() { this.clearTimers(true); clearTimeout(this.flushId); }

  // ---- sending ----------------------------------------------------------
  // A client is { role: 'phone' | 'screen', n?, send(obj) }. The host page is a 'screen' too.
  attach(c) { this.clients.add(c); c.send(this.viewFor(c)); }
  detach(c) { this.clients.delete(c); }

  sendAll() {
    this.ranked = null;
    let screen;
    for (const c of this.clients) c.send(c.role === 'screen' ? (screen ??= this.screenView()) : this.phoneView(c.n));
    this.ranked = null;
  }
  sendScreens(m) { for (const c of this.clients) if (c.role === 'screen') c.send(m); }
  viewFor(c) { this.ranked = null; return c.role === 'screen' ? this.screenView() : this.phoneView(c.n); }

  emptyOut() { return { join: [], votes: new Map(), words: [], react: 0 }; }
  flushSoon() { this.flushId ??= setTimeout(() => this.flush(), FLUSH_MS); }
  flush() {
    clearTimeout(this.flushId);
    this.flushId = null;
    const { join, votes, words, react } = this.out;
    if (!join.length && !votes.size && !words.length && !react) return;
    this.out = this.emptyOut();
    this.sendScreens({ t: 'live', join, votes: [...votes], words, react });
  }

  base() {
    const { phase, index, deck, title, deadline } = this.d;
    return {
      t: 'state', phase, index, total: deck.length, title,
      left: phase === 'open' && deadline ? Math.max(0, deadline - this.now()) : 0,
      hasQuiz: deck.some(q => q.type === 'quiz'),
    };
  }

  screenView() {
    const q = this.q, { phase } = this.d;
    const m = { ...this.base(), code: this.d.code, people: [...this.byN.values()].map(p => [p.n, p.name, p.color]) };
    if (q && (phase === 'open' || phase === 'closed')) {
      const { correct, ...open } = q;
      m.q = phase === 'closed' ? q : open;
      if (q.type === 'words') { m.words = this.tally(); m.voters = Object.keys(this.given).map(Number); }
      else m.votes = Object.entries(this.given).sort(([, a], [, b]) => (a.at ?? 0) - (b.at ?? 0)).map(([n, a]) => [+n, this.secret ? -1 : a.v]); // oldest first
    }
    if (phase === 'board' || (phase === 'end' && m.hasQuiz)) m.board = this.ranking().slice(0, 6);
    if (phase === 'end') m.answers = Object.values(this.d.answers).reduce((s, g) => s + Object.keys(g).length, 0);
    return m;
  }

  phoneView(n) {
    const q = this.q, { phase } = this.d, p = this.byN.get(n);
    const m = { ...this.base(), me: { name: p.name, color: p.color } };
    if (q && (phase === 'open' || phase === 'closed')) {
      const mine = this.given[n];
      m.q = { id: q.id, type: q.type, text: q.text, options: q.options };
      m.mine = mine?.v ?? null;
      if (phase === 'closed' && q.type === 'quiz') m.result = { correct: q.correct, pts: mine?.pts ?? 0 };
    }
    if (m.hasQuiz && phase !== 'lobby' && phase !== 'open') {
      this.ranked ??= new Map(this.ranking().map(r => [r.n, r]));
      const r = this.ranked.get(n);
      m.me.score = r.score; m.me.rank = r.rank; m.me.of = this.byN.size;
    }
    return m;
  }

  toJSON() { return this.d; }
}

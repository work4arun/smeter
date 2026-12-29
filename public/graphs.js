// The charts a result can be shown as. They all read the same votes, in the order they
// came in, and share one shape, so the host can swap one for another at any moment:
//   fit(W, H, u)       takes the space on the screen
//   tick(dt, ...)      moves everything towards the latest votes
//   place(labels)      says where each answer's label goes
//   spot(answer, f)    is where an arriving dot lands; f from 0 to 1 spreads dots out
//   tip(answer)        is where a new vote bursts
//   draw(cx, font)     paints it
// To add one, write the class, add it to GRAPHS below and to GRAPHS in shared/room.js.
// Movement never changes a printed number: percentages come from the votes alone.

const FADED = '#C3C9D5', INK = '#14161F', QUIET = '#737B8C', SOFT = '#565E70', PALE = '#E6E9F0', TRACK = '#F1F3F8', LINK = '#8790A3', TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sum = list => list.reduce((a, b) => a + b, 0);
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => { const p = hex(a), q = hex(b); return `rgb(${p.map((v, i) => Math.round(lerp(v, q[i], t))).join(' ')})`; };
/** Starts fast, goes a little past the end and settles. */
const backOut = t => 1 + 2.3 * (t - 1) ** 3 + 1.3 * (t - 1) ** 2;
/** Where a scale ends, so the longest bar or line fills most of it. */
const ceiling = max => max > 0.78 ? 1 : max > 0.56 ? 0.8 : max > 0.38 ? 0.6 : 0.4;
/** The same for bars, which leave more empty space when every answer is small. */
const barCeiling = max => max > 0 && max <= 0.28 ? 0.3 : ceiling(max);
const percent = v => `${Math.round(v * 100)}%`;

/** How many votes each answer had after every vote, in the order they came in. */
export function countsOverTime(order, k) {
  const counts = Array(k).fill(0), rows = [[...counts]];
  for (const v of order) { counts[v]++; rows.push([...counts]); }
  return rows;
}

/** Averages each row with its neighbours. Narrows to nothing at both ends, so the last row stays exact. */
export function soften(rows, reach, k, from = 0) {
  const n = rows.length - 1;
  return rows.map((row, i) => {
    const r = Math.min(reach, i - from, n - i);
    if (r <= 0) return row;
    const total = Array(k).fill(0);
    for (let j = i - r; j <= i + r; j++) for (let a = 0; a < k; a++) total[a] += rows[j][a];
    return total.map(x => x / (2 * r + 1));
  });
}

/** Moves labels apart so none overlap. Each is { y, h }; y is the centre. */
export function spread(labels, low, high) {
  const s = [...labels].sort((a, b) => a.y - b.y);
  for (let r = 0; r < 40; r++) {
    for (let i = 1; i < s.length; i++) {
      const over = (s[i].h + s[i - 1].h) / 2 - (s[i].y - s[i - 1].y);
      if (over > 0) { s[i].y += over / 2; s[i - 1].y -= over / 2; }
    }
    if (s.length) { s[0].y = Math.max(s[0].y, low + s[0].h / 2); const z = s.at(-1); z.y = Math.min(z.y, high - z.h / 2); }
  }
  return labels;
}

class Graph {
  constructor(colors) {
    this.colors = colors;
    this.k = colors.length;
    this.each = colors.map((_, a) => a);
    const zeros = () => this.each.map(() => 0);
    this.dim = zeros();
    this.sh = zeros(); // shares, gliding towards the real ones
    this.len = zeros(); this.speed = zeros(); // the same shares on a spring, for shapes
    this.hit = zeros(); // 1 when a vote lands, then fades
    this.lead = zeros(); // 1 for the answer in front
    this.due = zeros(); this.owed = zeros(); // votes not yet shown by a burst, and by a tag
    this.sparks = []; this.notes = [];
    this.best = -1; // set to an answer to grey out the others
    this.shown = 0; // how many votes the graph has reached, moving smoothly
    this.span = 0;
    this.grow = 0;
    this.age = 0;
    this.time = 0;
    this.labelH = 0;
    this.leads = []; // lines from the graph to its labels
    this.setVotes([]);
    this.fit(1280, 720, 2 / 3);
  }

  /** Votes are [person, answer], oldest first. */
  setVotes(votes) {
    this.votes = votes;
    this.n = votes.length;
    this.shown = Math.min(this.shown, this.n);
    this.counts = countsOverTime(votes.map(v => v[1]), this.k);
    this.rows = this.history(this.counts);
  }
  history() { return []; }

  fit(W, H, u) { Object.assign(this, { W, H, u }); this.shape(); this.move(); }
  shape() {}
  move() {}

  /** Start from the first vote again, taking this many seconds. */
  replay(seconds) { this.shown = 0; this.pace = this.n / seconds; this.had = null; this.done = false; this.still = 0; }

  tick(dt, people, calm) {
    this.calm = calm;
    this.time += dt;
    this.age = calm ? 9 : this.age + dt;
    this.grow = clamp(this.grow + (this.gone ? -dt * 4 : dt * 2), 0, 1);
    const f = this.f = calm ? 1 : 1 - Math.exp(-dt * 4);
    if (this.pace && !calm) { this.shown = Math.min(this.n, this.shown + this.pace * dt); if (this.shown >= this.n) this.pace = 0; }
    else { this.shown += (this.n - this.shown) * f; if (Math.abs(this.n - this.shown) < 0.02) this.shown = this.n; }
    // Room for everyone while voting is open, then only for the votes that came in.
    const span = Math.max(1, this.closed ? this.n : Math.max(people, this.n));
    this.span = this.span ? lerp(this.span, span, f * 0.7) : span;
    const { n, counts } = this.tally(), real = counts.map(c => n ? c / n : 0);
    this.sh = this.sh.map((v, a) => Math.abs(real[a] - v) < 0.002 ? real[a] : lerp(v, real[a], f)); // lands exactly, so the printed number is the true one
    for (const a of this.each) {
      if (calm) { this.len[a] = real[a]; this.speed[a] = 0; continue; }
      this.speed[a] += ((real[a] - this.len[a]) * 85 - this.speed[a] * 11) * dt;
      this.len[a] = clamp(this.len[a] + this.speed[a] * dt, 0, 1.02);
    }
    this.dim = this.dim.map((d, a) => lerp(d, this.best >= 0 && a !== this.best ? 1 : 0, f));
    this.feel(dt, n, counts);
    this.move(f);
  }

  /** Everything that reacts to votes: bursts, the leader's glow and the finish. */
  feel(dt, n, counts) {
    const most = Math.max(...counts), front = this.each.filter(a => n && counts[a] === most);
    this.lead = this.lead.map((v, a) => lerp(v, (this.best >= 0 ? a === this.best : front.length === 1 && front[0] === a) ? 1 : 0, this.f));
    if (this.calm) { this.hit.fill(0); this.due.fill(0); this.sparks = []; this.notes = []; this.had = counts; return; }
    for (const a of this.each) {
      this.hit[a] *= Math.exp(-dt * 3.4);
      if (this.had && counts[a] > this.had[a]) this.due[a] += counts[a] - this.had[a];
      if (!this.due[a] || this.hit[a] > 0.45) continue;
      this.hit[a] = 1;
      this.burst(a, this.pace ? 4 : 9);
      this.owed[a] = this.pace ? 0 : this.owed[a] + this.due[a];
      this.due[a] = 0;
    }
    // One tag per answer at a time. The next one counts every vote since.
    for (const a of this.each) if (this.owed[a] && !this.notes.some(m => m.a === a)) { this.notes.push({ a, many: this.owed[a], t: 0 }); this.owed[a] = 0; }
    this.had = counts;
    if (this.closed && n && this.shown >= this.n) { // a moment after the last vote, celebrate the answer in front
      this.still = (this.still ?? 0) + dt;
      if (this.still > 1.1 && !this.done) { this.done = true; for (const a of this.best >= 0 ? [this.best] : front) { this.hit[a] = 1; this.burst(a, 46, 1.9); } }
    }
    for (const s of this.sparks) { s.t += dt; s.vy += 900 * this.u * dt; s.vx *= Math.exp(-dt * 1.6); s.x += s.vx * dt; s.y += s.vy * dt; s.turn += s.spin * dt; }
    this.sparks = this.sparks.filter(s => s.t < s.life);
    for (const m of this.notes) m.t += dt;
    this.notes = this.notes.filter(m => m.t < 1);
  }

  tip(a) { return this.spot(a, 0.5); }
  note(a) { const p = this.tip(a); return { x: p.x, y: p.y - 34 * this.u }; }
  burst(a, many, force = 1) {
    if (this.mini) return;
    const { x, y } = this.tip(a), { u } = this;
    for (let i = 0; i < many && this.sparks.length < 220; i++) {
      const th = Math.random() * TAU, v = (110 + Math.random() * 300) * u * force;
      this.sparks.push({ a, x, y, vx: Math.cos(th) * v, vy: Math.sin(th) * v - 190 * u * force, t: 0, life: 0.55 + Math.random() * 0.5 * force, size: (5 + Math.random() * 7) * u, turn: th, spin: (Math.random() - 0.5) * 14, pale: Math.random() * 0.45 });
    }
  }
  /** Sparks and +1s, over everything else. */
  extras(cx, font) {
    if (this.mini) return;
    for (const s of this.sparks) {
      cx.globalAlpha = this.grow * clamp((1 - s.t / s.life) * 1.8, 0, 1); cx.fillStyle = this.color(s.a, s.pale);
      const c = Math.cos(s.turn) * s.size / 2, d = Math.sin(s.turn) * s.size / 2;
      cx.beginPath(); cx.moveTo(s.x + c, s.y + d); cx.lineTo(s.x - d, s.y + c); cx.lineTo(s.x - c, s.y - d); cx.lineTo(s.x + d, s.y - c); cx.closePath(); cx.fill();
    }
    cx.lineJoin = 'round';
    for (const m of this.notes) {
      const at = this.note(m.a), y = at.y - 30 * this.u * (1 - (1 - m.t) ** 3), text = `+${m.many}`, size = 38 * this.u * backOut(clamp(m.t / 0.25, 0, 1));
      cx.globalAlpha = this.grow * clamp((1 - m.t) * 2.5, 0, 1); cx.textAlign = 'center'; cx.textBaseline = 'alphabetic';
      cx.font = `700 ${size}px ${font}`; cx.strokeStyle = '#fff'; cx.lineWidth = 8 * this.u; cx.strokeText(text, at.x, y);
      cx.fillStyle = this.color(m.a); cx.fillText(text, at.x, y);
    }
    cx.globalAlpha = 1;
  }

  /** Real counts for labels, never softened. */
  tally() { const n = Math.round(this.shown); return { n, counts: this.counts[n] }; }

  /** Drawn shares after i votes, where i may fall between two votes. */
  at(i) {
    const lo = Math.min(Math.floor(i), this.n), t = i - lo, a = this.rows[lo], b = this.rows[Math.min(lo + 1, this.n)];
    return a.map((v, k) => lerp(v, b[k], t * t * (3 - 2 * t)));
  }

  /** How far the i-th piece has come in. They follow one another. */
  rise(i, gap = 0.1) { return Math.max(0, backOut(clamp((this.age - i * gap) / 0.75, 0, 1))); }
  /** 0 to 1 and back, slowly: the leader breathes. */
  breath() { return this.calm ? 0.5 : 0.5 + 0.5 * Math.sin(this.time * 2.6); }

  color(a, light = 0) { const p = hex(this.colors[a]), q = hex(FADED); return `rgb(${p.map((v, i) => Math.round(lerp(lerp(v, q[i], this.dim[a]), 255, light))).join(' ')})`; }
  fade(cx, a, x0, y0, x1, y1) { const g = cx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, this.color(a)); g.addColorStop(1, this.color(a, 0.26)); return g; }
  glow(cx, a, more = 0) { const v = this.mini || this.calm ? 0 : Math.max(this.lead[a] * (0.35 + 0.65 * this.breath()), this.hit[a]) * (1 - this.dim[a]) + more; cx.shadowColor = this.color(a, 0.15); cx.shadowBlur = v * 38 * this.u * this.d2; }
  noGlow(cx) { cx.shadowBlur = 0; cx.shadowColor = 'transparent'; }
  get d2() { return globalThis.devicePixelRatio > 1 ? 2 : 1; } // shadows ignore the canvas scale
  write(cx, font, text, x, y, size, { weight = 500, color = SOFT, align = 'center' } = {}) {
    cx.font = `${weight} ${size}px ${font}`; cx.fillStyle = color; cx.textAlign = align; cx.textBaseline = 'alphabetic'; cx.fillText(text, x, y);
  }
  /** A big percentage that jumps when a vote lands. White edges keep grid lines off it. */
  figure(cx, font, a, x, y, align) {
    const size = 54 * this.u * (1 + 0.24 * this.hit[a] + 0.1 * this.lead[a]), text = percent(this.sh[a]);
    cx.lineJoin = 'round'; cx.strokeStyle = '#fff'; cx.lineWidth = 10 * this.u; cx.font = `700 ${size}px ${font}`; cx.textAlign = align; cx.textBaseline = 'alphabetic'; cx.strokeText(text, x, y);
    this.write(cx, font, text, x, y, size, { weight: 700, align, color: this.lead[a] > 0.5 ? this.color(a) : mix(INK, QUIET, this.dim[a]) });
  }
  /** How visible the grid line at i times 10% is. Every second one goes when the scale is long. */
  tick10(i) { return clamp((this.top + 0.02 - i / 10) / 0.02, 0, 1) * (i % 2 ? clamp((0.45 - this.top) / 0.05, 0, 1) : 1); }
  /** Light sweeps through a shape. */
  sheen(cx, a, x, y, w, h, r) {
    if (this.calm || this.mini || w < 1) return;
    const { u } = this, f = (this.time * 0.3 - a * 0.09 + 1) % 1, s = x + (w + 260 * u) * f - 130 * u, g = cx.createLinearGradient(s - 90 * u, 0, s + 90 * u, 0);
    g.addColorStop(0, 'rgb(255 255 255 / 0)'); g.addColorStop(0.5, 'rgb(255 255 255 / .34)'); g.addColorStop(1, 'rgb(255 255 255 / 0)');
    cx.fillStyle = g; cx.beginPath(); cx.roundRect(x, y, w, h, r); cx.fill();
  }
  /** A ring that spreads out from a point when a vote lands there. */
  ping(cx, a, x, y, r) {
    if (this.calm || this.mini || this.hit[a] < 0.04) return;
    cx.globalAlpha = this.grow * this.hit[a] * 0.6; cx.strokeStyle = this.color(a); cx.lineWidth = 4 * this.u;
    cx.beginPath(); cx.arc(x, y, r + (1 - this.hit[a]) * 46 * this.u, 0, TAU); cx.stroke(); cx.globalAlpha = this.grow;
  }
  drawLeads(cx) {
    cx.strokeStyle = LINK; cx.lineWidth = Math.max(1, 1.5 * this.u);
    for (const l of this.leads) { cx.beginPath(); cx.moveTo(l[0], l[1]); cx.lineTo(l[2], l[3]); cx.stroke(); }
  }

  /** Labels on both sides of a disc. angle(a) is the middle of an answer, clockwise from the top. */
  around(labels, x, y, R, angle) {
    const { u, H } = this;
    labels.forEach((l, a) => {
      l.th = angle(a);
      const right = Math.sin(l.th); // a label changes side only when its answer is clearly past the middle
      if (!l.side || Math.abs(right) > 0.15) l.side = right >= 0 ? 1 : -1;
      l.y = y - (R + 40 * u) * Math.cos(l.th);
    });
    for (const side of [1, -1]) spread(labels.filter(l => l.side === side), H * 0.19, H * 0.885);
    for (const l of labels) {
      const off = Math.max(0, Math.abs(l.y - y) - l.h / 2), clear = R + 44 * u;
      const out = Math.max(Math.sqrt(Math.max(0, clear * clear - off * off)), Math.abs(Math.sin(l.th)) * clear);
      l.x = l.side > 0 ? x + out : x - out - l.w;
      l.align = l.side > 0 ? 'left' : 'right';
      l.glide = true;
      l.lead = (lx, ly) => [x + (R + 8 * u) * Math.sin(l.th), y - (R + 8 * u) * Math.cos(l.th), l.side > 0 ? lx - 12 * u : lx + l.w + 12 * u, ly - l.h / 2 + 34 * u];
    }
  }
}

// One bar per answer on a scale that starts at zero. Bars change places as answers overtake each other.
class Bars extends Graph {
  shape() {
    const { W, H, k, u, mini } = this;
    Object.assign(this, mini ? { x0: W * 0.1, x1: W * 0.88, y0: H * 0.21, y1: H * 0.86 } : { x0: W * 0.35, x1: W * 0.86, y0: H * 0.205, y1: H * 0.835 });
    this.slot = (this.y1 - this.y0) / k; this.thick = Math.min(this.slot * (mini ? 0.66 : 0.52), 92 * u);
    this.labelW = this.x0 - W * 0.05 - 26 * u;
  }
  move(f = 1) {
    const top = barCeiling(Math.max(...this.sh)), { counts } = this.tally();
    this.top = lerp(this.top ?? top, top, f * 0.6);
    [...this.each].sort((a, b) => counts[b] - counts[a] || a - b).forEach((a, i) => { (this.rank ??= [])[a] = i; });
    this.lane = this.each.map(a => lerp(this.lane?.[a] ?? this.rank[a], this.rank[a], f));
  }
  mid(a) { return this.y0 + this.slot * (this.lane[a] + 0.5); }
  end(a) { return this.x0 + (this.x1 - this.x0) * Math.min(1.03, this.len[a] / this.top) * this.rise(a); }
  inside() { return true; } // the percentage is at the end of the bar, not in the label
  spot(a, f) { return { x: this.end(a), y: this.mid(a) + (f - 0.5) * this.thick }; }
  note(a) { return { x: this.end(a) + 205 * this.u, y: this.mid(a) + 22 * this.u }; }
  place(labels) {
    const to = spread(labels.map((l, a) => ({ a, h: l.h, y: this.y0 + this.slot * (this.rank[a] + 0.5) })), this.H * 0.18, this.H * 0.89);
    this.row = this.each.map(a => lerp(this.row?.[a] ?? to[a].y, to[a].y, this.f ?? 1));
    labels.forEach((l, a) => { l.x = this.x0 - 26 * this.u - l.w; l.y = this.row[a]; l.align = 'right'; });
  }
  draw(cx, font) {
    const { x0, x1, y0, y1, u, mini } = this, on = this.tally().n;
    cx.globalAlpha = this.grow;
    if (!mini) for (const a of this.each) { // empty tracks slide in first
      const t = this.thick, w = (x1 - x0) * Math.min(1, this.rise(a, 0.07));
      if (w > 1) { cx.fillStyle = TRACK; cx.beginPath(); cx.roundRect(x0, this.mid(a) - t / 2, w, t, [0, 10 * u, 10 * u, 0]); cx.fill(); }
    }
    cx.lineWidth = Math.max(1, 1.5 * u);
    if (!mini) for (let i = 0; i <= 10; i++) {
      const g = i / 10, x = x0 + (x1 - x0) * g / this.top, a = this.tick10(i);
      if (!a) continue;
      cx.globalAlpha = this.grow * a; cx.strokeStyle = g ? PALE : '#B9C0CF';
      cx.beginPath(); cx.moveTo(x, y0); cx.lineTo(x, y1); cx.stroke();
      this.write(cx, font, percent(g), x, y1 + 30 * u, 24 * u);
    }
    cx.globalAlpha = this.grow;
    for (const a of [...this.each].sort((a, b) => this.lead[a] - this.lead[b])) {
      const x = this.end(a), w = x - x0, t = this.thick * (1 + 0.13 * this.hit[a]), y = this.mid(a) - t / 2, r = [0, Math.min(10 * u, w), Math.min(10 * u, w), 0];
      if (w > 0.5) {
        this.glow(cx, a); cx.fillStyle = this.fade(cx, a, x0, 0, x, 0); cx.beginPath(); cx.roundRect(x0, y, w, t, r); cx.fill(); this.noGlow(cx);
        this.sheen(cx, a, x0, y, w, t, r);
        if (!mini && this.hit[a] > 0.03) { cx.globalAlpha = this.grow * this.hit[a] * 0.7; cx.fillStyle = '#fff'; cx.fillRect(Math.max(x0, x - 9 * u), y, Math.min(w, 9 * u), t); cx.globalAlpha = this.grow; } // the end lights up
      }
      if (!mini && on) this.figure(cx, font, a, x + 18 * u, this.mid(a) + 19 * u, 'left');
    }
    this.extras(cx, font);
    cx.globalAlpha = 1;
  }
}

// The same, standing up. Columns keep their places.
class Columns extends Graph {
  shape() {
    const { W, H, k, u, mini } = this;
    Object.assign(this, mini ? { x0: W * 0.1, x1: W * 0.9, y0: H * 0.21, y1: H * 0.86 } : { x0: W * 0.05 + 70 * u, x1: W * 0.95, y0: H * 0.275, y1: H * 0.66 });
    this.slot = (this.x1 - this.x0) / k; this.thick = Math.min(this.slot * (mini ? 0.7 : 0.56), 230 * u);
    this.labelW = this.slot - 20 * u;
  }
  move(f = 1) {
    if (!this.mini) this.y1 = Math.min(this.H * 0.7, this.H * 0.885 - this.labelH);
    const top = barCeiling(Math.max(...this.sh)); this.top = lerp(this.top ?? top, top, f * 0.6);
  }
  mid(a) { return this.x0 + this.slot * (a + 0.5); }
  end(a) { return this.y1 - (this.y1 - this.y0) * Math.min(1.03, this.len[a] / this.top) * this.rise(a); }
  inside() { return true; } // the percentage is on top of the column
  spot(a, f) { return { x: this.mid(a) + (f - 0.5) * this.thick, y: this.end(a) }; }
  note(a) { return { x: this.mid(a) + 128 * this.u, y: this.end(a) - 6 * this.u }; }
  place(labels) { labels.forEach((l, a) => { l.x = this.mid(a) - l.w / 2; l.y = this.y1 + 6 * this.u + l.h / 2; l.align = 'mid'; }); }
  draw(cx, font) {
    const { x0, x1, y0, y1, u, mini } = this, e = 1 - (1 - this.grow) ** 3, on = this.tally().n;
    cx.globalAlpha = this.grow;
    if (!mini) for (const a of this.each) {
      const h = (y1 - y0) * Math.min(1, this.rise(a, 0.07));
      if (h > 1) { cx.fillStyle = TRACK; cx.beginPath(); cx.roundRect(this.mid(a) - this.thick / 2, y1 - h, this.thick, h, [10 * u, 10 * u, 0, 0]); cx.fill(); }
    }
    cx.lineWidth = Math.max(1, 1.5 * u);
    if (!mini) for (let i = 0; i <= 10; i++) {
      const g = i / 10, y = y1 - (y1 - y0) * g / this.top, a = this.tick10(i);
      if (!a) continue;
      cx.globalAlpha = this.grow * a; cx.strokeStyle = g ? PALE : '#B9C0CF';
      cx.beginPath(); cx.moveTo(x0, y); cx.lineTo(lerp(x0, x1, e), y); cx.stroke();
      this.write(cx, font, percent(g), x0 - 16 * u, y + 8 * u, 24 * u, { align: 'right' });
    }
    cx.globalAlpha = this.grow;
    for (const a of this.each) {
      const y = this.end(a), h = y1 - y, t = this.thick * (1 + 0.09 * this.hit[a]), x = this.mid(a) - t / 2, r = [Math.min(10 * u, h), Math.min(10 * u, h), 0, 0];
      if (h > 0.5) {
        this.glow(cx, a); cx.fillStyle = this.fade(cx, a, 0, y1, 0, y); cx.beginPath(); cx.roundRect(x, y, t, h, r); cx.fill(); this.noGlow(cx);
        this.sheen(cx, a, x, y, t, h, r);
        if (!mini && this.hit[a] > 0.03) { cx.globalAlpha = this.grow * this.hit[a] * 0.7; cx.fillStyle = '#fff'; cx.fillRect(x, y, t, Math.min(h, 9 * u)); cx.globalAlpha = this.grow; }
      }
      if (!mini && on) this.figure(cx, font, a, this.mid(a), y - 16 * u, 'center');
    }
    this.extras(cx, font);
    cx.globalAlpha = 1;
  }
}

// A ring divided by answer, with the number of votes in the middle. The answer in front slides out a little.
class Donut extends Graph {
  hollow() { return 0.62; }
  shape() {
    const { W, H, u } = this;
    this.x = W / 2; this.y = H * 0.545; this.R = H * 0.285;
    this.labelW = Math.min(430 * u, W * 0.45 - this.R - 60 * u);
  }
  move() {
    const total = sum(this.sh);
    let s = 0;
    this.rim = [0, ...this.sh.map(v => s += total > 0.01 ? v / total : 1 / this.k)].map(v => v * TAU);
  }
  /** The pieces fan out from the top while the chart turns into place. */
  open() { const t = clamp(this.age / 1.1, 0, 1); return { e: 1 - (1 - t) ** 3, turn: -1.9 * (1 - t) ** 3, size: 0.6 + 0.4 * backOut(clamp(this.age / 0.8, 0, 1)) }; }
  middle(a) { return (this.rim[a] + this.rim[a + 1]) / 2; }
  /** How far a piece has slid out. */
  out(a) { return this.rim[a + 1] - this.rim[a] > TAU - 0.05 ? 0 : (this.lead[a] * (12 + 7 * this.breath()) + this.hit[a] * 9) * this.u; }
  spot(a, f) { const th = lerp(this.rim[a], this.rim[a + 1], f), r = this.R * (1 + this.hollow()) / 2; return { x: this.x + r * Math.sin(th), y: this.y - r * Math.cos(th) }; }
  tip(a) { const th = this.middle(a); return { x: this.x + this.R * Math.sin(th), y: this.y - this.R * Math.cos(th) }; }
  note(a) { const p = this.spot(a, 0.5); return { x: p.x, y: p.y + 14 * this.u }; }
  place(labels) { this.around(labels, this.x, this.y, this.R + 16 * this.u, a => this.middle(a)); }
  draw(cx, font) {
    const { x, y, u } = this, up = Math.PI / 2, { n } = this.tally(), { e, turn, size } = this.open(), hollow = this.hollow();
    const ring = (px, py, R, from, to) => { const whole = to - from > TAU - 0.002; cx.beginPath(); if (!hollow && !whole) cx.moveTo(px, py); cx.arc(px, py, R, from - up, to - up); if (hollow) cx.arc(px, py, R * hollow, to - up, from - up, true); cx.closePath(); };
    cx.globalAlpha = this.grow; cx.lineJoin = 'round';
    if (!n) { // waiting for the first vote: light runs round an empty ring
      cx.fillStyle = PALE; ring(x, y, this.R * size, turn, turn + TAU * Math.max(0.001, e)); cx.fill();
      if (!this.calm) { cx.globalAlpha = this.grow * 0.5; cx.fillStyle = this.color(0, 0.55); ring(x, y, this.R * size, this.time * 1.8, this.time * 1.8 + 0.7); cx.fill(); }
      cx.globalAlpha = 1; return;
    }
    for (const a of [...this.each].sort((a, b) => this.lead[a] - this.lead[b])) {
      const from = this.rim[a] * e + turn, to = this.rim[a + 1] * e + turn;
      if (to - from < 0.004) continue;
      const m = (from + to) / 2, d = this.mini ? 0 : this.out(a), px = x + d * Math.sin(m), py = y - d * Math.cos(m), R = this.R * size * (1 + 0.035 * this.hit[a]);
      this.glow(cx, a); cx.fillStyle = this.fade(cx, a, x - R, y - R, x + R, y + R); ring(px, py, R, from, to); cx.fill(); this.noGlow(cx);
      cx.strokeStyle = '#fff'; cx.lineWidth = 5 * u; cx.stroke();
      if (!this.mini && !hollow && this.inside(a)) this.write(cx, font, percent(this.sh[a]), px + R * 0.64 * Math.sin(m), py - R * 0.64 * Math.cos(m) + 17 * u, 48 * u * (1 + 0.22 * this.hit[a]), { weight: 700, color: mix('#FFFFFF', INK, this.dim[a]) });
    }
    if (!this.mini) {
      if (!this.calm) { // a glint travels around
        const th = this.time * 1.1 % TAU, R = this.R * size;
        for (let i = 0; i < 12; i++) { cx.fillStyle = `rgb(255 255 255 / ${(0.24 * Math.sin((i + 0.5) / 12 * Math.PI)).toFixed(3)})`; ring(x, y, R, th + i * 0.05, th + (i + 1) * 0.05); cx.fill(); }
      }
      if (this.age > 0.9) this.drawLeads(cx);
      if (hollow) {
        const r = this.R * hollow, text = n.toLocaleString(), pop = 1 + 0.12 * Math.max(...this.hit);
        this.write(cx, font, text, x, y + r * 0.12, r * (text.length > 3 ? 0.5 : 0.66) * pop, { weight: 700, color: INK });
        this.write(cx, font, n === 1 ? 'vote' : 'votes', x, y + r * 0.45, r * 0.24);
      }
    }
    this.extras(cx, font);
    cx.globalAlpha = 1;
  }
}

// The same without the hole. Big slices carry their own percentage.
class Pie extends Donut {
  hollow() { return 0; }
  inside(a) { return this.rim[a + 1] - this.rim[a] > 0.42; } // big enough to hold its own percentage
  spot(a, f) { const th = lerp(this.rim[a], this.rim[a + 1], f), r = this.R * 0.7; return { x: this.x + r * Math.sin(th), y: this.y - r * Math.cos(th) }; }
  note(a) { const th = this.middle(a), r = this.R * (this.inside(a) ? 0.64 : 1.1); return { x: this.x + r * Math.sin(th), y: this.y - r * Math.cos(th) + 84 * this.u * this.inside(a) }; }
}

// Left to right is votes received, bottom to top is each answer's share of them.
class Lines extends Graph {
  /** Early shares swing wildly (one vote is 100%), so the lines start a little way in. */
  history(counts) {
    const { n, k } = this;
    this.from = Math.max(1, Math.min(25, Math.round(n * 0.1)));
    return soften(counts.map((row, i) => row.map(c => i ? c / i : 0)), Math.floor(n / 28), k, this.from);
  }
  shape() {
    const { W, H, u } = this;
    Object.assign(this, { x0: W * 0.05 + 70 * u, x1: W * 0.76, y0: H * 0.235, y1: H * 0.77 });
    this.labelW = W * 0.95 - this.x1 - 30 * u;
  }
  move(f = 1) {
    let max = 0;
    for (let i = this.from; i <= Math.ceil(this.shown); i++) for (const v of this.rows[i] ?? []) max = Math.max(max, v);
    const top = max ? ceiling(max) : this.top ?? 1;
    this.top = lerp(this.top ?? top, top, f * 0.6);
    const now = this.at(Math.max(this.shown, Math.min(1, this.n)));
    this.ends = this.each.map(a => ({ x: this.X(this.shown), y: this.Y(now[a]) }));
  }
  X(i) { return this.x0 + (this.x1 - this.x0) * i / (this.span || 1); }
  Y(v) { return this.y1 - (this.y1 - this.y0) * v / this.top; }
  spot(a) { return this.ends[a]; }
  note(a) { return { x: this.ends[a].x - 52 * this.u, y: this.ends[a].y - 20 * this.u }; }
  place(labels) { labels.forEach((l, a) => { l.x = this.ends[a].x + 30 * this.u; l.y = this.ends[a].y; l.align = 'left'; }); spread(labels, this.y0 - 36 * this.u, this.y1 + 40 * this.u); }
  draw(cx, font) {
    const { x0, x1, y1, u, n, from } = this, e = 1 - (1 - this.grow) ** 3;
    cx.lineWidth = Math.max(1, 1.5 * u);
    for (let g = 0; g <= 1.001; g += 0.2) {
      const y = this.Y(g), a = clamp((this.top + 0.02 - g) / 0.02, 0, 1);
      if (!a) continue;
      cx.globalAlpha = this.grow * a; cx.strokeStyle = g ? PALE : '#B9C0CF';
      cx.beginPath(); cx.moveTo(x0, y); cx.lineTo(lerp(x0, x1, e), y); cx.stroke();
      if (!this.mini) this.write(cx, font, percent(g), x0 - 16 * u, y + 8 * u, 24 * u, { align: 'right' });
    }
    cx.globalAlpha = this.grow;
    if (!this.mini) {
      this.write(cx, font, 'Votes received', x0, y1 + 36 * u, 24 * u, { align: 'left' });
      this.write(cx, font, Math.round(this.span).toLocaleString(), x1, y1 + 36 * u, 24 * u, { align: 'right' });
    }
    const last = Math.floor(this.shown), step = Math.max(1, Math.floor(n / 400)), long = last > from;
    const trace = a => { cx.moveTo(this.X(from), this.Y(this.rows[from][a])); for (let i = from + step; i < last; i += step) cx.lineTo(this.X(i), this.Y(this.rows[i][a])); cx.lineTo(this.ends[a].x, this.ends[a].y); };
    cx.lineJoin = cx.lineCap = 'round';
    if (this.tally().n) for (const a of [...this.each].sort((a, b) => this.lead[a] - this.lead[b] || this.dim[b] - this.dim[a])) {
      const end = this.ends[a];
      if (long) {
        if (!this.mini && this.lead[a] > 0.02) { // colour rises under the line in front
          const g = cx.createLinearGradient(0, this.y0, 0, y1); g.addColorStop(0, this.color(a, 0.55)); g.addColorStop(1, this.color(a, 0.98));
          cx.globalAlpha = this.grow * this.lead[a] * (0.4 + 0.22 * this.breath()); cx.fillStyle = g;
          cx.beginPath(); trace(a); cx.lineTo(end.x, y1); cx.lineTo(this.X(from), y1); cx.closePath(); cx.fill(); cx.globalAlpha = this.grow;
        }
        this.glow(cx, a); cx.strokeStyle = this.color(a); cx.lineWidth = (6 + 3 * this.lead[a]) * u; cx.beginPath(); trace(a); cx.stroke(); this.noGlow(cx);
        if (!this.calm && !this.mini) for (let j = 0; j < 9; j++) { // a comet runs along each line
          const i = lerp(from, this.shown, (this.time * 0.34 + a * 0.23) % 1) - j * this.shown * 0.007;
          if (i <= from) break;
          cx.globalAlpha = this.grow * (1 - j / 9) * 0.95; cx.fillStyle = this.color(a, 0.72); cx.beginPath(); cx.arc(this.X(i), this.Y(this.at(i)[a]), (5 - j * 0.4) * u, 0, TAU); cx.fill();
        }
        cx.globalAlpha = this.grow;
      }
      this.ping(cx, a, end.x, end.y, 12 * u);
      const r = (10 + 5 * this.hit[a] + 2.5 * this.lead[a] * this.breath()) * u;
      cx.beginPath(); cx.arc(end.x, end.y, r + 4 * u, 0, TAU); cx.fillStyle = '#fff'; cx.fill();
      cx.beginPath(); cx.arc(end.x, end.y, r, 0, TAU); cx.fillStyle = this.color(a); cx.fill();
    }
    this.extras(cx, font);
    cx.globalAlpha = 1;
  }
}

// Every answer's share stacked to 100%, from the first votes to the latest.
class Area extends Lines {
  shape() {
    super.shape();
    const { W, H } = this;
    if (this.mini) Object.assign(this, { x0: W * 0.1, x1: W * 0.9, y0: H * 0.21, y1: H * 0.86 });
  }
  /** Where each answer's band starts and stops, from the top down, after i votes. The first few votes count as one group. */
  bands(i) { let s = 0; return [0, ...this.at(Math.max(i, Math.min(this.from, this.shown), Math.min(1, this.n))).map(v => s += v)].map(v => this.y0 + (this.y1 - this.y0) * v); }
  move() {
    this.top = 1;
    this.edge = this.bands(this.shown);
    this.ends = this.each.map(a => ({ x: this.X(this.shown), y: (this.edge[a] + this.edge[a + 1]) / 2 }));
  }
  spot(a, f) { return { x: this.ends[a].x, y: lerp(this.edge[a], this.edge[a + 1], f) }; }
  draw(cx, font) {
    const { x0, x1, y0, y1, u, n, from } = this, last = Math.floor(this.shown), step = Math.max(1, Math.floor(n / 300)), cols = [[x0, this.bands(0)]], e = 1 - (1 - this.grow) ** 3;
    cx.lineWidth = Math.max(1, 1.5 * u); cx.globalAlpha = this.grow;
    if (!this.mini) for (const g of [0, 0.25, 0.5, 0.75, 1]) {
      cx.strokeStyle = g ? PALE : '#B9C0CF'; cx.beginPath(); cx.moveTo(x0, this.Y(g)); cx.lineTo(lerp(x0, x1, e), this.Y(g)); cx.stroke();
      this.write(cx, font, percent(g), x0 - 16 * u, this.Y(g) + 8 * u, 24 * u, { align: 'right' });
    }
    if (this.tally().n) {
      for (let i = from; i < last; i += step) cols.push([this.X(i), this.bands(i)]);
      const edge = this.X(this.shown);
      cols.push([edge, this.edge]);
      cx.lineJoin = 'round';
      for (const a of this.each) {
        if (!cols.some(([, b]) => b[a + 1] - b[a] > 0.3)) continue;
        cx.beginPath();
        for (const [x, b] of cols) cx.lineTo(x, b[a]);
        for (let i = cols.length - 1; i >= 0; i--) cx.lineTo(cols[i][0], cols[i][1][a + 1]);
        cx.closePath();
        const g = cx.createLinearGradient(x0, 0, Math.max(x0 + 1, edge), 0), lit = 0.3 - 0.18 * this.lead[a] * this.breath(); g.addColorStop(0, this.color(a, lit)); g.addColorStop(1, this.color(a));
        cx.fillStyle = g; cx.fill(); cx.strokeStyle = '#fff'; cx.lineWidth = Math.max(1, 4 * u); cx.stroke();
      }
      if (!this.mini) {
        this.sheen(cx, 0, x0, y0, edge - x0, y1 - y0, 0);
        for (const a of this.each) { // the newest edge lights up where votes land
          const top = this.edge[a], h = this.edge[a + 1] - top;
          if (h < 1) continue;
          const w = (7 + 9 * this.hit[a]) * u;
          this.glow(cx, a, this.hit[a] * 0.4); cx.fillStyle = this.color(a, 0.12 * this.hit[a]); cx.beginPath(); cx.roundRect(edge - w / 2, top + 2 * u, w, Math.max(1, h - 4 * u), Math.min(w / 2, h / 2)); cx.fill(); this.noGlow(cx);
          this.ping(cx, a, edge, top + h / 2, 10 * u);
        }
        this.drawLeads(cx);
      }
    }
    if (!this.mini) {
      this.write(cx, font, 'Votes received', x0, y1 + 36 * u, 24 * u, { align: 'left' });
      this.write(cx, font, Math.round(this.span).toLocaleString(), x1, y1 + 36 * u, 24 * u, { align: 'right' });
    }
    this.extras(cx, font);
    cx.globalAlpha = 1;
  }
}

export const GRAPHS = {
  columns: ['Column chart', Columns], bars: ['Bar chart', Bars], pie: ['Pie chart', Pie], donut: ['Donut chart', Donut], lines: ['Line chart', Lines], area: ['Area chart', Area],
};
export const makeGraph = (id, colors) => new (GRAPHS[id]?.[1] ?? Columns)(colors);

/** A small still picture of a graph, for choosing one. */
export function thumbnail(id, colors, w = 128, h = 72) {
  const cv = document.createElement('canvas'), d = 2, cx = cv.getContext('2d'), g = makeGraph(id, colors.slice(0, 4)), lines = id === 'lines';
  cv.width = w * d; cv.height = h * d; cv.setAttribute('aria-hidden', 'true');
  const W = w * (lines ? 1.4 : 1.12), H = h / 0.72; // the drawing leaves space for a title and labels, so crop to the graph
  g.mini = true; g.fit(W, H, H / 1080 * 3);
  g.setVotes(Array.from({ length: 60 }, (_, i) => [i, [1, 0, 3, 1, 0, 2, 0, 1, 3, 0][(i * 7 + (i / 9 | 0)) % 10]]));
  g.closed = true;
  for (let i = 0; i < 3; i++) g.tick(1, 60, true);
  cx.scale(d, d); cx.translate(lines ? -w * 0.04 : (w - W) / 2, -H * 0.175);
  g.draw(cx, 'sans-serif');
  return cv;
}

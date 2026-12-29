// The graphs a result can be shown as. They all read the same votes, in the order they
// came in, and share one shape, so the host can swap one for another at any moment:
//   fit(W, H, u)       takes the space on the screen
//   tick(dt, ...)      moves everything towards the latest votes
//   place(labels)      says where each answer's label goes
//   spot(answer, f)    is where an arriving dot lands; f from 0 to 1 spreads dots out
//   draw(cx, font)     paints it
// To add one, write the class, add it to GRAPHS below and to GRAPHS in shared/room.js.

const FADED = '#C3C9D5', INK = '#14161F', SOFT = '#565E70', PALE = '#E6E9F0', LINK = '#8790A3', TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sum = list => list.reduce((a, b) => a + b, 0);
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => { const p = hex(a), q = hex(b); return `rgb(${p.map((v, i) => Math.round(lerp(v, q[i], t))).join(' ')})`; };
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
    this.dim = this.each.map(() => 0);
    this.sh = this.each.map(() => 0); // shares, gliding towards the real ones
    this.best = -1; // set to an answer to grey out the others
    this.shown = 0; // how many votes the graph has reached, moving smoothly
    this.span = 0;
    this.grow = 0;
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
  replay(seconds) { this.shown = 0; this.pace = this.n / seconds; }

  tick(dt, people, calm) {
    this.calm = calm;
    this.time += dt;
    this.grow = clamp(this.grow + (this.gone ? -dt * 4 : dt * 2), 0, 1);
    const f = calm ? 1 : 1 - Math.exp(-dt * 4);
    if (this.pace && !calm) { this.shown = Math.min(this.n, this.shown + this.pace * dt); if (this.shown >= this.n) this.pace = 0; }
    else { this.shown += (this.n - this.shown) * f; if (Math.abs(this.n - this.shown) < 0.02) this.shown = this.n; }
    // Room for everyone while voting is open, then only for the votes that came in.
    const span = Math.max(1, this.closed ? this.n : Math.max(people, this.n));
    this.span = this.span ? lerp(this.span, span, f * 0.7) : span;
    const { n, counts } = this.tally();
    this.sh = this.sh.map((v, a) => lerp(v, n ? counts[a] / n : 0, f));
    this.dim = this.dim.map((d, a) => lerp(d, this.best >= 0 && a !== this.best ? 1 : 0, f));
    this.move(f);
  }

  /** Real counts for labels, never softened. */
  tally() { const n = Math.round(this.shown); return { n, counts: this.counts[n] }; }

  /** Drawn shares after i votes, where i may fall between two votes. */
  at(i) {
    const lo = Math.min(Math.floor(i), this.n), t = i - lo, a = this.rows[lo], b = this.rows[Math.min(lo + 1, this.n)];
    return a.map((v, k) => lerp(v, b[k], t * t * (3 - 2 * t)));
  }

  color(a) { return mix(this.colors[a], FADED, this.dim[a]); }
  write(cx, font, text, x, y, size, { weight = 500, color = SOFT, align = 'center' } = {}) {
    cx.font = `${weight} ${size}px ${font}`; cx.fillStyle = color; cx.textAlign = align; cx.textBaseline = 'alphabetic'; cx.fillText(text, x, y);
  }
  /** How visible the grid line at i times 10% is. Every second one goes when the scale is long. */
  tick10(i) { return clamp((this.top + 0.02 - i / 10) / 0.02, 0, 1) * (i % 2 ? clamp((0.45 - this.top) / 0.05, 0, 1) : 1); }
  /** Light passes slowly through a shape. */
  sheen(cx, a, x, y, w, h, r) {
    if (this.calm || w < 1) return;
    const f = (this.time * 0.14 - a * 0.06 + 1) % 1, s = x + (w + 120 * this.u) * f - 60 * this.u, g = cx.createLinearGradient(s - 60 * this.u, 0, s + 60 * this.u, 0);
    g.addColorStop(0, 'rgb(255 255 255 / 0)'); g.addColorStop(0.5, 'rgb(255 255 255 / .13)'); g.addColorStop(1, 'rgb(255 255 255 / 0)');
    cx.fillStyle = g; cx.beginPath(); cx.roundRect(x, y, w, h, r); cx.fill();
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

// A line landscape with a summit for each answer. Every summit stands at the same depth, so heights compare fairly.
class Peaks extends Graph {
  shape() {
    const { W, H, k } = this;
    this.y0 = H * 0.6; this.depth = H * 0.25;
    this.foot = this.y0 + this.depth * 0.42;
    this.labelW = W * 0.92 / k - 10 * this.u;
    this.bumps ??= []; this.seen ??= 0;
  }
  left(v) { return this.W * (0.1 - 0.08 * v); }
  wide(v) { return this.W * (0.8 + 0.16 * v); }
  px(a) { return this.left(0.42) + this.wide(0.42) * (a + 0.5) / this.k; }
  move(f = 1) {
    const high = Math.max(0.42, ...this.sh);
    this.most = Math.max(high, lerp(this.most ?? high, high, f)); // makes room at once, gives it back slowly
    this.tall = (this.foot - this.H * 0.2 - this.labelH - 14 * this.u) / this.most;
    const now = Math.floor(this.shown);
    for (let i = Math.max(this.seen, now - 3); i < now; i++) this.bumps.push({ a: this.votes[i][1], t: this.time });
    this.seen = now;
    this.bumps = this.bumps.filter(b => this.time - b.t < 1.6).slice(-10);
  }
  spot(a, f) { const d = (f - 0.5) * 1.6; return { x: this.px(a) + d * this.wide(0.42) * 0.2 / this.k, y: this.foot - this.sh[a] * this.tall * Math.exp(-d * d / 2) }; }
  place(labels) { labels.forEach((l, a) => { l.x = this.px(a) - l.w / 2; l.y = this.foot - this.sh[a] * this.tall - 14 * this.u - l.h / 2; l.align = 'mid'; }); }
  draw(cx) {
    const { k, H, u, time: t, calm, tall, y0, depth, each } = this, rows = this.mini ? 16 : 40, cols = this.mini ? 60 : 130, sig = 0.2 / k, grey = hex('#B7BECC');
    const mid = a => (a + 0.5) / k, plain = [201, 206, 217], tone = each.map(a => hex(this.colors[a]).map((v, i) => lerp(v, grey[i], this.dim[a])));
    cx.globalAlpha = this.grow; cx.lineJoin = 'round';
    for (let r = 0; r < rows; r++) {
      const v = r / (rows - 1), base = y0 + depth * v, dz = (v - 0.42) / 0.19, ridge = Math.exp(-dz * dz / 2), x0 = this.left(v), w = this.wide(v), pts = [];
      for (let i = 0; i <= cols; i++) {
        const s = i / cols;
        let h = 0, near = 0, q = calm ? 0 : Math.sin(s * 17 + t * 0.9 + v * 5) * Math.sin(v * 9 - t * 0.6) * H * 0.006;
        for (const a of each) { const d = (s - mid(a)) / sig; if (d > 5 || d < -5) continue; const g = Math.exp(-d * d / 2); near = Math.max(near, g); h += this.sh[a] * g; }
        // New votes send ripples over the plain. They fade out near a summit, so its height stays true.
        if (!calm) for (const b of this.bumps) { const age = t - b.t, z = (Math.hypot((s - mid(b.a)) * 1.7, v - 0.42) - age * 0.55) / 0.05; if (z < 3 && z > -3) q += Math.exp(-z * z) * (1 - age / 1.6) * H * 0.012; }
        const x = x0 + w * s, y = base - h * ridge * tall - q * (1 - near * ridge);
        pts.push([x, y]);
      }
      cx.beginPath(); for (const p of pts) cx.lineTo(...p); cx.lineTo(x0 + w, base + H * 0.02); cx.lineTo(x0, base + H * 0.02);
      cx.fillStyle = '#fff'; cx.fill(); // hides the slopes behind
      // Short pieces of flat colour: much quicker to paint than a gradient along the line.
      const m = clamp(ridge * 1.25, 0, 1);
      cx.lineCap = 'round'; cx.lineWidth = Math.max(this.mini ? 0 : 0.8, 2.4 * u);
      for (let i = 0; i < cols; i += 3) {
        const s = (i + 1.5) / cols, a = Math.min(k - 1, Math.floor(s * k)), d = Math.abs(s - mid(a)) * k;
        const lit = m * clamp((0.42 - d) / 0.22, 0, 1) * clamp(this.sh[a] * 14, 0, 1), edge = clamp(Math.min(s, 1 - s) / 0.03, 0, 1);
        cx.strokeStyle = `rgb(${plain.map((x, j) => Math.round(lerp(255, lerp(x, tone[a][j], lit), edge))).join(' ')})`;
        cx.beginPath(); cx.moveTo(...pts[i]);
        for (let j = i + 1; j <= Math.min(cols, i + 3); j++) cx.lineTo(...pts[j]);
        cx.stroke();
      }
    }
    cx.globalAlpha = 1;
  }
}

// A disc that grows like a tree trunk: first votes at the centre, latest at the edge. At any distance from
// the centre each answer takes up its share of the votes so far, so a bent edge is the room changing its mind.
class Rings extends Graph {
  /** One early vote would be 100%, so shares start out even, and that head start fades to nothing by the last vote. */
  history(counts) {
    const { n, k } = this;
    const rows = counts.map((row, i) => { const even = n ? 1.5 * (1 - i / n) : 1; return row.map(c => (c + even) / (i + even * k)); });
    return soften(rows, Math.ceil(n / 16) + (n > 5 ? 1 : 0), k);
  }
  shape() {
    const { W, H, u } = this;
    this.x = W / 2; this.y = H * 0.53; this.full = H * 0.315; this.hole = this.full * 0.2;
    this.labelW = Math.min(430 * u, W * 0.45 - this.full - 40 * u);
  }
  move() {
    this.R = lerp(this.hole, this.full, this.span ? Math.sqrt(Math.min(1, this.shown / this.span)) : 0);
    this.rim = this.edges(1);
  }
  /** Angles between answers. f runs from the centre, 0, to the edge, 1. */
  edges(f) {
    const twist = (1.15 + (this.calm ? 0 : Math.sin(this.time * 0.35) * 0.22)) * (1 - f) ** 1.5; // none at the edge, where shares are read
    let s = 0;
    return [0, ...this.at(this.shown * f).map(v => s += v)].map(v => v * TAU - twist);
  }
  spot(a, f) { const th = lerp(this.rim[a], this.rim[a + 1], f); return { x: this.x + this.R * Math.sin(th), y: this.y - this.R * Math.cos(th) }; }
  place(labels) { this.around(labels, this.x, this.y, this.R, a => (this.rim[a] + this.rim[a + 1]) / 2); }
  draw(cx, font) {
    const { x, y, hole, R, u } = this, S = this.mini ? 40 : 120, rows = [], up = Math.PI / 2, { n } = this.tally();
    if (!n) return;
    for (let s = 0; s <= S; s++) rows.push(this.edges(s / S));
    const point = (s, th) => { const r = lerp(hole, R, s / S); return [x + r * Math.sin(th), y - r * Math.cos(th)]; };
    cx.globalAlpha = this.grow; cx.lineJoin = 'round'; cx.lineCap = 'butt';
    for (const a of this.each) {
      if (!rows.some(r => r[a + 1] - r[a] > 0.002)) continue;
      cx.beginPath();
      for (let s = 0; s <= S; s++) cx.lineTo(...point(s, rows[s][a]));
      cx.arc(x, y, R, rows[S][a] - up, rows[S][a + 1] - up);
      for (let s = S; s >= 0; s--) cx.lineTo(...point(s, rows[s][a + 1]));
      cx.arc(x, y, hole, rows[0][a + 1] - up, rows[0][a] - up, true);
      cx.closePath();
      cx.fillStyle = this.color(a); cx.fill();
      cx.strokeStyle = '#fff'; cx.lineWidth = this.mini ? 4 * u : Math.max(1.5, 4 * u); cx.stroke();
    }
    // Fine rings mark equal numbers of votes. As they crowd together every second one fades out.
    const ideal = Math.max(1, this.shown / 12), step = 2 ** Math.ceil(Math.log2(ideal)), odd = step === 1 ? 1 : clamp(step / ideal - 1, 0, 1);
    cx.lineWidth = Math.max(0.8, 1.8 * u); cx.strokeStyle = '#fff';
    if (!this.mini) for (let i = step, j = 1; i < this.shown - 0.3; i += step, j++) {
      cx.globalAlpha = this.grow * 0.42 * (j % 2 ? odd : 1);
      cx.beginPath(); cx.arc(x, y, lerp(hole, R, i / this.shown), 0, TAU); cx.stroke();
    }
    if (!this.calm) { // a slow pulse from the centre outwards
      const f = (this.time * 0.3) % 1, s = Math.sin(f * Math.PI);
      cx.globalAlpha = this.grow * 0.38 * s; cx.lineWidth = 14 * u * s;
      cx.beginPath(); cx.arc(x, y, lerp(hole, R, f), 0, TAU); cx.stroke();
    }
    cx.globalAlpha = this.grow;
    if (!this.mini) { this.drawLeads(cx); this.total(cx, font, n, x, y, hole); }
    cx.globalAlpha = 1;
  }
  total(cx, font, n, x, y, r) {
    const text = n.toLocaleString();
    this.write(cx, font, text, x, y + r * 0.12, r * (text.length > 3 ? 0.5 : 0.66), { weight: 700, color: INK });
    this.write(cx, font, n === 1 ? 'vote' : 'votes', x, y + r * 0.48, r * 0.29);
  }
}

// One line per person, from the moment they answered, top to bottom, to the answer they chose.
class Threads extends Graph {
  shape() {
    const { W, u } = this;
    this.x0 = W * 0.05; this.x1 = W * 0.74;
    this.labelW = W * 0.95 - this.x1 - 26 * u;
    this.born ??= new Map();
  }
  replay(s) { super.replay(s); this.born.clear(); }
  move() {
    const { H, u, k, n } = this, room = H * 0.67, gap = 10 * u, done = Math.floor(this.shown + 1e-6), have = this.tally().counts;
    for (let i = 0; i < done; i++) { const id = this.votes[i].join(); if (!this.born.has(id)) this.born.set(id, this.time); }
    const least = Math.min(this.labelH, (room - gap * (k - 1)) / k);
    let lo = 0, hi = 24 * u;
    for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (sum(have.map(c => Math.max(least, c * m))) + gap * (k - 1) > room) hi = m; else lo = m; }
    const f = this.calm || !this.gap ? 1 : 0.12;
    this.gap = lerp(this.gap ?? lo, lo, f);
    this.mid = H * 0.2 + room / 2;
    const slot = have.map(c => Math.max(least, c * this.gap));
    let y = this.mid - (sum(slot) + gap * (k - 1)) / 2;
    const to = slot.map(h => { const m = y + h / 2; y += h + gap; return m; });
    this.ys = to.map((v, a) => lerp(this.ys?.[a] ?? v, v, f));
    this.size = have.map((c, a) => lerp(this.size?.[a] ?? c, c, f));
    this.all = lerp(this.all ?? done, done, f);
    this.count = done;
  }
  spot() { return { x: this.x0, y: this.mid + (this.count - this.all / 2) * this.gap }; }
  place(labels) { labels.forEach((l, a) => { l.x = this.x1 + 26 * this.u; l.y = this.ys[a]; l.align = 'left'; }); spread(labels, this.H * 0.18, this.H * 0.89); }
  draw(cx, font) {
    const { x0, x1, mid, gap, time: t, calm, H, u, votes } = this, wide = x1 - x0, own = this.each.map(() => 0), heads = [], step = this.mini ? 3 : 1;
    if (!this.count) return;
    const paths = this.each.map(() => new Path2D());
    const point = (p, s) => { const q = 1 - s, a = q * q * q, b = 3 * q * q * s, c = 3 * q * s * s, d = s * s * s; return [a * p[0] + b * p[2] + c * p[4] + d * p[6], a * p[1] + b * p[3] + c * p[5] + d * p[7]]; };
    for (let i = 0; i < this.count; i++) {
      const a = votes[i][1], j = own[a]++;
      if (i % step) continue;
      const from = mid + (i + 0.5 - this.all / 2) * gap, to = this.ys[a] + (j + 0.5 - this.size[a] / 2) * gap, sway = calm ? 0 : Math.sin(t * 0.7 + i * 0.035) * H * 0.018;
      const p = [x0, from, x0 + wide * 0.42, from + sway, x0 + wide * 0.5, to - sway, x1, to], age = calm ? 1 : clamp((t - (this.born.get(votes[i].join()) ?? t)) / 1.1, 0, 1), s = 1 - (1 - age) ** 2;
      paths[a].moveTo(x0, from);
      if (s >= 1) paths[a].bezierCurveTo(...p.slice(2));
      else { for (let m = 1; m <= 20; m++) paths[a].lineTo(...point(p, s * m / 20)); heads.push([a, point(p, s), 1, 6 * u]); }
      const beat = (t * 0.16 + i * 0.618) % 1; // a quiet pulse keeps finished threads alive
      if (!calm && s >= 1 && i % Math.max(1, Math.ceil(this.count / 28)) === 0) heads.push([a, point(p, beat), Math.sin(beat * Math.PI), 4.5 * u]);
    }
    cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.lineWidth = this.mini ? 2.4 * u : clamp(gap * 0.62, 0.5, 6 * u);
    for (const a of [...this.each].sort((a, b) => this.dim[b] - this.dim[a])) { cx.globalAlpha = this.grow * (this.mini ? 0.8 : 0.62); cx.strokeStyle = this.color(a); cx.stroke(paths[a]); }
    if (!this.mini) for (const [a, [x, y], alpha, r] of heads) { cx.globalAlpha = this.grow * alpha; cx.fillStyle = this.color(a); cx.beginPath(); cx.arc(x, y, r, 0, TAU); cx.fill(); }
    cx.globalAlpha = this.grow;
    for (const a of this.each) { const h = Math.max(8 * u, this.size[a] * gap); cx.fillStyle = this.color(a); cx.fillRect(x1 + 3 * u, this.ys[a] - h / 2, 7 * u, h); }
    if (!this.mini) {
      this.write(cx, font, 'First to answer', x0, mid - this.all * gap / 2 - 14 * u, 24 * u, { align: 'left' });
      this.write(cx, font, 'Latest', x0, mid + (this.count - this.all / 2) * gap + 30 * u, 24 * u, { align: 'left' });
    }
    cx.globalAlpha = 1;
  }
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
    Object.assign(this, { x0: W * 0.05 + 70 * u, x1: W * 0.76, y0: H * 0.225, y1: H * 0.77 });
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
  place(labels) { labels.forEach((l, a) => { l.x = this.ends[a].x + 30 * this.u; l.y = this.ends[a].y; l.align = 'left'; }); spread(labels, this.y0 - 40 * this.u, this.y1 + 40 * this.u); }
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
    const last = Math.floor(this.shown), step = Math.max(1, Math.floor(n / 400));
    cx.lineJoin = cx.lineCap = 'round';
    if (this.tally().n) for (const a of [...this.each].sort((a, b) => this.dim[b] - this.dim[a])) {
      const end = this.ends[a];
      cx.strokeStyle = this.color(a); cx.lineWidth = (this.best === a ? 7 : 5) * u;
      if (last > from) {
        cx.beginPath(); cx.moveTo(this.X(from), this.Y(this.rows[from][a]));
        for (let i = from + step; i < last; i += step) cx.lineTo(this.X(i), this.Y(this.rows[i][a]));
        cx.lineTo(end.x, end.y); cx.stroke();
      }
      cx.beginPath(); cx.arc(end.x, end.y, 13 * u, 0, TAU); cx.fillStyle = '#fff'; cx.fill();
      cx.beginPath(); cx.arc(end.x, end.y, 9.5 * u, 0, TAU); cx.fillStyle = this.color(a); cx.fill();
    }
    cx.globalAlpha = 1;
  }
}

// One dial per answer, each from 0 to 100%.
class Gauges extends Graph {
  shape() {
    const { W, H, k, u } = this, cw = W * 0.92 / k;
    this.R = Math.min(cw * 0.41, H * 0.215); this.y = H * 0.47;
    this.cx = this.each.map(a => W * 0.04 + cw * (a + 0.5));
    this.labelW = cw - 20 * u;
  }
  inside() { return true; } // the percentage is on the dial, not in the label
  spot(a, f) { const th = lerp(-0.75, -0.75 + 1.5 * this.sh[a], f) * Math.PI; return { x: this.cx[a] + this.R * Math.sin(th), y: this.y - this.R * Math.cos(th) }; }
  place(labels) { labels.forEach((l, a) => { l.x = this.cx[a] - l.w / 2; l.y = this.y + this.R * 0.98 + l.h / 2; l.align = 'mid'; }); }
  draw(cx, font) {
    const { R, y, u } = this, w = R * 0.13, arc = (x, r, a, b) => { cx.beginPath(); cx.arc(x, y, r, (a - 0.5) * Math.PI, (b - 0.5) * Math.PI); cx.stroke(); }, e = 1 - (1 - this.grow) ** 3;
    cx.globalAlpha = this.grow; cx.lineCap = 'butt';
    for (const a of this.each) {
      const x = this.cx[a], v = this.sh[a];
      cx.lineWidth = w; cx.strokeStyle = PALE; arc(x, R, -0.75, -0.75 + 1.5 * e);
      if (v > 0.002) { cx.strokeStyle = this.color(a); arc(x, R, -0.75, -0.75 + 1.5 * v); }
      if (this.mini) continue;
      cx.lineWidth = Math.max(1, 1.5 * u); cx.strokeStyle = LINK;
      for (let i = 0; i <= 10; i++) {
        const th = (-0.75 + 0.15 * i) * Math.PI, r = R - w * 1.1, l = (i % 5 ? 7 : 14) * u;
        cx.beginPath(); cx.moveTo(x + r * Math.sin(th), y - r * Math.cos(th)); cx.lineTo(x + (r - l) * Math.sin(th), y - (r - l) * Math.cos(th)); cx.stroke();
      }
      this.write(cx, font, percent(v), x, y + R * 0.17, R * 0.48, { weight: 700, color: mix(INK, '#737B8C', this.dim[a]) });
    }
    cx.globalAlpha = 1;
  }
}

// The whole width is everyone who voted, divided by answer.
class Blocks extends Graph {
  shape() { const { W, H, k, u } = this; Object.assign(this, { x0: W * 0.05, wide: W * 0.9, y0: H * 0.21, y1: H * 0.665 }); this.labelW = W * 0.9 / k - 16 * u; }
  move() {
    const gap = 6 * this.u, total = sum(this.sh), room = this.wide - gap * (this.k - 1);
    let x = this.x0;
    this.at4 = this.sh.map(v => { const w = total > 0.01 ? room * v / total : room / this.k, b = { x, w }; x += w + gap; return b; });
  }
  inside(a) { return this.at4[a].w > 190 * this.u; } // big enough to hold its own percentage
  spot(a, f) { return { x: this.at4[a].x + this.at4[a].w * f, y: lerp(this.y0, this.y1, (f * 17.3) % 1) }; }
  place(labels) {
    const col = this.wide / this.k, { u } = this;
    labels.forEach((l, a) => {
      const b = this.at4[a], c = this.x0 + col * (a + 0.5);
      l.x = c - l.w / 2; l.y = this.y1 + 58 * u + l.h / 2; l.align = 'mid';
      l.lead = () => [b.x + b.w / 2, this.y1 + 8 * u, c, this.y1 + 50 * u];
    });
  }
  draw(cx, font) {
    const { y0, y1, u } = this, e = 1 - (1 - this.grow) ** 3, on = this.tally().n;
    cx.globalAlpha = this.grow;
    for (const a of this.each) {
      const { x, w } = this.at4[a], h = (y1 - y0) * e;
      if (w < 0.5) continue;
      cx.fillStyle = on ? this.color(a) : PALE;
      cx.beginPath(); cx.roundRect(x, y1 - h, w, h, Math.min(8 * u, w / 2)); cx.fill();
      if (!on || this.mini) continue;
      this.sheen(cx, a, x, y1 - h, w, h, Math.min(8 * u, w / 2));
      if (this.inside(a)) this.write(cx, font, percent(this.sh[a]), x + 24 * u, y1 - 34 * u, Math.min(150 * u, w * 0.36), { weight: 700, align: 'left', color: mix('#FFFFFF', INK, this.dim[a]) });
    }
    if (on && !this.mini) this.drawLeads(cx);
    cx.globalAlpha = 1;
  }
}

// One ring, divided by answer, with the number of votes in the middle.
class Donut extends Rings {
  history() { return []; }
  shape() { super.shape(); this.full = this.H * 0.295; this.R = this.full; }
  move() {
    const total = sum(this.sh);
    let s = 0;
    this.rim = [0, ...this.sh.map(v => s += total > 0.01 ? v / total : 1 / this.k)].map(v => v * TAU);
  }
  draw(cx, font) {
    const { x, y, R, u } = this, w = R * 0.34, up = Math.PI / 2, { n } = this.tally(), e = 1 - (1 - this.grow) ** 3;
    cx.globalAlpha = this.grow; cx.lineCap = 'butt';
    if (!n) { cx.lineWidth = w; cx.strokeStyle = PALE; cx.beginPath(); cx.arc(x, y, R - w / 2, -up, -up + TAU * e); cx.stroke(); cx.globalAlpha = 1; return; }
    for (const a of this.each) {
      const from = this.rim[a] * e, to = this.rim[a + 1] * e;
      if (to - from < 0.004) continue;
      cx.beginPath(); cx.arc(x, y, R, from - up, to - up); cx.arc(x, y, R - w, to - up, from - up, true); cx.closePath();
      cx.fillStyle = this.color(a); cx.fill();
      cx.strokeStyle = '#fff'; cx.lineWidth = 5 * u; cx.stroke();
    }
    if (!this.mini) {
      if (!this.calm) { // a glint travels around the ring
        const th = this.time * 0.5 % TAU - up;
        cx.lineWidth = w; for (let i = 0; i < 8; i++) { cx.strokeStyle = `rgb(255 255 255 / ${0.16 * Math.sin((i + 0.5) / 8 * Math.PI)})`; cx.beginPath(); cx.arc(x, y, R - w / 2, th + i * 0.05, th + (i + 1) * 0.05); cx.stroke(); }
      }
      this.drawLeads(cx); this.total(cx, font, n, x, y, (R - w) * 0.72);
    }
    cx.globalAlpha = 1;
  }
}

// One bar per answer, side by side in rows, on a scale that starts at zero.
class Bars extends Graph {
  shape() {
    const { W, H, k, u, mini } = this;
    Object.assign(this, mini ? { x0: W * 0.1, x1: W * 0.88, y0: H * 0.21, y1: H * 0.86 } : { x0: W * 0.35, x1: W * 0.87, y0: H * 0.2, y1: H * 0.835 });
    this.slot = (this.y1 - this.y0) / k; this.thick = Math.min(this.slot * (mini ? 0.66 : 0.52), 92 * u);
    this.labelW = this.x0 - W * 0.05 - 26 * u;
  }
  move(f = 1) { const top = barCeiling(Math.max(...this.sh)); this.top = lerp(this.top ?? top, top, f * 0.6); }
  mid(a) { return this.y0 + this.slot * (a + 0.5); }
  end(a) { return this.x0 + (this.x1 - this.x0) * this.sh[a] / this.top; }
  inside() { return true; } // the percentage is at the end of the bar, not in the label
  spot(a, f) { return { x: this.end(a), y: this.mid(a) + (f - 0.5) * this.thick }; }
  place(labels) { labels.forEach((l, a) => { l.x = this.x0 - 26 * this.u - l.w; l.y = this.mid(a); l.align = 'right'; }); spread(labels, this.H * 0.18, this.H * 0.89); }
  draw(cx, font) {
    const { x0, x1, y0, y1, u, thick, mini } = this, e = 1 - (1 - this.grow) ** 3;
    cx.lineWidth = Math.max(1, 1.5 * u);
    if (!mini) for (let i = 0; i <= 10; i++) {
      const g = i / 10, x = x0 + (x1 - x0) * g / this.top, a = this.tick10(i);
      if (!a) continue;
      cx.globalAlpha = this.grow * a; cx.strokeStyle = g ? PALE : '#B9C0CF';
      cx.beginPath(); cx.moveTo(x, y0); cx.lineTo(x, y1); cx.stroke();
      this.write(cx, font, percent(g), x, y1 + 30 * u, 24 * u);
    }
    cx.globalAlpha = this.grow;
    for (const a of this.each) {
      const w = (this.end(a) - x0) * e, y = this.mid(a) - thick / 2, r = Math.min(8 * u, w);
      if (w > 0.5) {
        cx.fillStyle = this.color(a); cx.beginPath(); cx.roundRect(x0, y, w, thick, [0, r, r, 0]); cx.fill();
        if (!mini) this.sheen(cx, a, x0, y, w, thick, [0, r, r, 0]);
      }
      if (!mini && this.tally().n) this.write(cx, font, percent(this.sh[a]), x0 + w + 18 * u, this.mid(a) + 19 * u, 54 * u, { weight: 700, align: 'left', color: mix(INK, '#737B8C', this.dim[a]) });
    }
    cx.globalAlpha = 1;
  }
}

// The same, standing up.
class Columns extends Graph {
  shape() {
    const { W, H, k, u, mini } = this;
    Object.assign(this, mini ? { x0: W * 0.1, x1: W * 0.9, y0: H * 0.21, y1: H * 0.86 } : { x0: W * 0.05 + 70 * u, x1: W * 0.95, y0: H * 0.265, y1: H * 0.66 });
    this.slot = (this.x1 - this.x0) / k; this.thick = Math.min(this.slot * (mini ? 0.7 : 0.56), 230 * u);
    this.labelW = this.slot - 20 * u;
  }
  move(f = 1) {
    if (!this.mini) this.y1 = Math.min(this.H * 0.7, this.H * 0.885 - this.labelH);
    const top = barCeiling(Math.max(...this.sh)); this.top = lerp(this.top ?? top, top, f * 0.6);
  }
  mid(a) { return this.x0 + this.slot * (a + 0.5); }
  end(a) { return this.y1 - (this.y1 - this.y0) * this.sh[a] / this.top; }
  inside() { return true; } // the percentage is on top of the column
  spot(a, f) { return { x: this.mid(a) + (f - 0.5) * this.thick, y: this.end(a) }; }
  place(labels) { labels.forEach((l, a) => { l.x = this.mid(a) - l.w / 2; l.y = this.y1 + 6 * this.u + l.h / 2; l.align = 'mid'; }); }
  draw(cx, font) {
    const { x0, x1, y0, y1, u, thick, mini } = this, e = 1 - (1 - this.grow) ** 3;
    cx.lineWidth = Math.max(1, 1.5 * u);
    if (!mini) for (let i = 0; i <= 10; i++) {
      const g = i / 10, y = y1 - (y1 - y0) * g / this.top, a = this.tick10(i);
      if (!a) continue;
      cx.globalAlpha = this.grow * a; cx.strokeStyle = g ? PALE : '#B9C0CF';
      cx.beginPath(); cx.moveTo(x0, y); cx.lineTo(x1, y); cx.stroke();
      this.write(cx, font, percent(g), x0 - 16 * u, y + 8 * u, 24 * u, { align: 'right' });
    }
    cx.globalAlpha = this.grow;
    for (const a of this.each) {
      const h = (y1 - this.end(a)) * e, x = this.mid(a) - thick / 2, r = Math.min(8 * u, h);
      if (h > 0.5) {
        cx.fillStyle = this.color(a); cx.beginPath(); cx.roundRect(x, y1 - h, thick, h, [r, r, 0, 0]); cx.fill();
        if (!mini) this.sheen(cx, a, x, y1 - h, thick, h, [r, r, 0, 0]);
      }
      if (mini || !this.tally().n) continue;
      const tx = this.mid(a), ty = y1 - h - 16 * u;
      cx.lineJoin = 'round'; cx.strokeStyle = '#fff'; cx.lineWidth = 10 * u; cx.font = `700 ${54 * u}px ${font}`; cx.textAlign = 'center'; cx.strokeText(percent(this.sh[a]), tx, ty); // keeps grid lines off the number
      this.write(cx, font, percent(this.sh[a]), tx, ty, 54 * u, { weight: 700, color: mix(INK, '#737B8C', this.dim[a]) });
    }
    cx.globalAlpha = 1;
  }
}

// A full circle divided by answer. The right answer of a quiz slides out a little.
class Pie extends Donut {
  draw(cx) {
    const { x, y, R, u } = this, up = Math.PI / 2, { n } = this.tally(), e = 1 - (1 - this.grow) ** 3;
    cx.globalAlpha = this.grow; cx.lineJoin = 'round';
    if (!n) { cx.fillStyle = PALE; cx.beginPath(); cx.arc(x, y, R * e, 0, TAU); cx.fill(); cx.globalAlpha = 1; return; }
    if (this.best >= 0) this.out = lerp(this.out ?? 0, 1 - this.dim[this.best], this.calm ? 1 : 0.06);
    for (const a of this.each) {
      const from = this.rim[a] * e, to = this.rim[a + 1] * e, whole = to - from > TAU - 0.01;
      if (to - from < 0.004) continue;
      const m = (from + to) / 2, d = a === this.best && !whole ? (this.out ?? 0) * 22 * u : 0, px = x + d * Math.sin(m), py = y - d * Math.cos(m);
      cx.beginPath(); if (!whole) cx.moveTo(px, py); cx.arc(px, py, R, from - up, to - up); cx.closePath();
      cx.fillStyle = this.color(a); cx.fill();
      cx.strokeStyle = '#fff'; cx.lineWidth = 5 * u; cx.stroke();
    }
    if (!this.mini) {
      this.sheen(cx, 0, x - R, y - R, R * 2, R * 2, R);
      this.drawLeads(cx);
    }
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
    const { x0, x1, y0, y1, u, n, from } = this, last = Math.floor(this.shown), step = Math.max(1, Math.floor(n / 300)), cols = [[x0, this.bands(0)]];
    cx.lineWidth = Math.max(1, 1.5 * u); cx.globalAlpha = this.grow;
    if (!this.mini) for (const g of [0, 0.25, 0.5, 0.75, 1]) {
      cx.strokeStyle = g ? PALE : '#B9C0CF'; cx.beginPath(); cx.moveTo(x0, this.Y(g)); cx.lineTo(x1, this.Y(g)); cx.stroke();
      this.write(cx, font, percent(g), x0 - 16 * u, this.Y(g) + 8 * u, 24 * u, { align: 'right' });
    }
    if (this.tally().n) {
      for (let i = from; i < last; i += step) cols.push([this.X(i), this.bands(i)]);
      cols.push([this.X(this.shown), this.edge]);
      cx.lineJoin = 'round';
      for (const a of this.each) {
        if (!cols.some(([, b]) => b[a + 1] - b[a] > 0.3)) continue;
        cx.beginPath();
        for (const [x, b] of cols) cx.lineTo(x, b[a]);
        for (let i = cols.length - 1; i >= 0; i--) cx.lineTo(cols[i][0], cols[i][1][a + 1]);
        cx.closePath();
        cx.fillStyle = this.color(a); cx.fill(); cx.strokeStyle = '#fff'; cx.lineWidth = Math.max(1, 4 * u); cx.stroke();
      }
      if (!this.mini) { this.sheen(cx, 0, x0, y0, this.X(this.shown) - x0, y1 - y0, 0); this.drawLeads(cx); }
    }
    if (!this.mini) {
      this.write(cx, font, 'Votes received', x0, y1 + 36 * u, 24 * u, { align: 'left' });
      this.write(cx, font, Math.round(this.span).toLocaleString(), x1, y1 + 36 * u, 24 * u, { align: 'right' });
    }
    cx.globalAlpha = 1;
  }
}

// One circle per answer. The area of a circle, not its width, is its share.
class Bubbles extends Graph {
  shape() {
    const { W, H, k, u, mini } = this, cw = W * (mini ? 0.84 : 0.92) / k;
    this.R = Math.min(cw * 0.47, H * (mini ? 0.31 : 0.215)); this.y = H * (mini ? 0.535 : 0.455);
    this.cx = this.each.map(a => W * (mini ? 0.08 : 0.04) + cw * (a + 0.5));
    this.labelW = cw - 20 * u;
  }
  replay(s) { super.replay(s); this.had = null; }
  move(f = 1) {
    const high = Math.max(0.3, ...this.sh);
    this.most = Math.max(high, lerp(this.most ?? high, high, f));
    const { counts } = this.tally();
    this.hit = this.each.map(a => this.had && counts[a] > this.had[a] && !((this.hit?.[a] ?? 0) > 0.55) ? 1 : (this.hit?.[a] ?? 0) * 0.965);
    this.had = counts;
  }
  r(a) { return this.R * Math.sqrt(this.sh[a] / this.most); }
  inside() { return true; } // the percentage is in the circle, or just above a small one
  spot(a, f) { const th = f * TAU; return { x: this.cx[a] + this.r(a) * 0.8 * Math.sin(th), y: this.y - this.r(a) * 0.8 * Math.cos(th) }; }
  place(labels) { labels.forEach((l, a) => { l.x = this.cx[a] - l.w / 2; l.y = this.y + this.R + 12 * this.u + l.h / 2; l.align = 'mid'; }); }
  draw(cx, font) {
    const { y, u } = this, e = 1 - (1 - this.grow) ** 3, on = this.tally().n;
    for (const a of this.each) {
      const x = this.cx[a], r = this.r(a) * e;
      cx.globalAlpha = this.grow;
      if (r > 0.5) {
        const hit = this.hit[a];
        if (!this.calm && !this.mini && hit > 0.05) { cx.globalAlpha = this.grow * hit * 0.45; cx.strokeStyle = this.color(a); cx.lineWidth = 4 * u; cx.beginPath(); cx.arc(x, y, r + (1 - hit) * 26 * u, 0, TAU); cx.stroke(); cx.globalAlpha = this.grow; }
        cx.fillStyle = this.color(a); cx.beginPath(); cx.arc(x, y, r, 0, TAU); cx.fill();
        if (!this.mini) this.sheen(cx, a, x - r, y - r, r * 2, r * 2, r);
      }
      if (this.mini || !on) continue;
      const size = clamp(r * 0.62, 54 * u, 120 * u);
      if (r > 74 * u) this.write(cx, font, percent(this.sh[a]), x, y + size * 0.35, size, { weight: 700, color: mix('#FFFFFF', INK, this.dim[a]) });
      else this.write(cx, font, percent(this.sh[a]), x, y - r - 14 * u, 54 * u, { weight: 700, color: mix(INK, '#737B8C', this.dim[a]) });
    }
    cx.globalAlpha = 1;
  }
}

/** Whole squares out of 100 for each answer. They always add up to 100. */
export function outOf100(counts) {
  const n = sum(counts);
  if (!n) return counts.map(() => 0);
  const exact = counts.map(c => c / n * 100), out = exact.map(Math.floor);
  const next = exact.map((v, a) => [v - out[a], a]).sort((p, q) => q[0] - p[0] || p[1] - q[1]);
  for (let i = 0, left = 100 - sum(out); i < left; i++) out[next[i][1]]++;
  return out;
}

// A hundred squares, each one percent of the votes.
class Squares extends Graph {
  shape() {
    const { W, H, u, mini } = this;
    this.size = H * (mini ? 0.066 : 0.065); this.x0 = mini ? W / 2 - this.size * 5 : W * 0.15; this.y0 = H * 0.205;
    this.lx = this.x0 + this.size * 10 + 60 * u;
    this.labelW = W * 0.95 - this.lx;
    this.cells ??= Array.from({ length: 100 }, () => ({ a: -1, t: 1 }));
  }
  move() {
    const { n, counts } = this.tally();
    this.parts = outOf100(counts);
    let a = 0, end = this.parts[0];
    this.cells.forEach((c, i) => {
      while (n && i >= end) end += this.parts[++a];
      const to = n ? a : -1;
      if (c.a !== to) { c.a = to; c.t = 0; }
      c.t = this.calm ? 1 : Math.min(1, c.t + 0.055);
    });
  }
  /** The middle square of an answer, or the last one before it when it has none. */
  at100(a, f) { const before = sum(this.parts.slice(0, a)); return clamp(Math.floor(before + this.parts[a] * f), 0, 99); }
  spot(a, f) { const i = this.at100(a, f); return { x: this.x0 + (i % 10 + 0.5) * this.size, y: this.y0 + (Math.floor(i / 10) + 0.5) * this.size }; }
  place(labels) {
    let s = 0;
    labels.forEach((l, a) => { l.x = this.lx; l.y = this.y0 + (s + this.parts[a] / 2) / 10 * this.size; s += this.parts[a]; l.align = 'left'; l.glide = true; });
    spread(labels, this.H * 0.18, this.H * 0.885);
  }
  draw(cx) {
    const { size, x0, y0, u, mini } = this, side = size - (mini ? 0.5 : 6 * u);
    this.cells.forEach((c, i) => {
      const x = x0 + (i % 10 + 0.5) * size, y = y0 + (Math.floor(i / 10) + 0.5) * size, wait = clamp(this.grow * 2 - i / 100, 0, 1);
      const put = s => { cx.beginPath(); cx.roundRect(x - s / 2, y - s / 2, s, s, Math.min(6 * u, s / 2)); cx.fill(); };
      cx.globalAlpha = wait; cx.fillStyle = PALE; put(side);
      if (c.a < 0) return;
      cx.fillStyle = this.color(c.a); put(side * (1 - (1 - c.t) ** 3));
      if (mini || this.calm) return;
      const d = (i % 10 + Math.floor(i / 10)) / 18 - ((this.time * 0.22) % 1.6 - 0.3); // light crosses the squares from corner to corner
      if (Math.abs(d) < 0.16) { cx.globalAlpha = wait * 0.22 * Math.cos(d / 0.16 * Math.PI / 2); cx.fillStyle = '#fff'; put(side); }
    });
    cx.globalAlpha = 1;
  }
}

export const GRAPHS = {
  peaks: ['Peaks', Peaks], rings: ['Rings', Rings], threads: ['Threads', Threads],
  bars: ['Bar chart', Bars], columns: ['Column chart', Columns], pie: ['Pie chart', Pie], donut: ['Single ring', Donut],
  lines: ['Live lines', Lines], area: ['Stacked area', Area], blocks: ['Proportion blocks', Blocks],
  bubbles: ['Bubble chart', Bubbles], squares: ['100 squares', Squares], gauges: ['Gauges', Gauges],
};
/** How a list of graphs is divided up for the host. */
export const GROUPS = { 'SASMeter graphs': ['peaks', 'rings', 'threads'], 'Standard charts': Object.keys(GRAPHS).slice(3) };
export const graphName = id => GRAPHS[id]?.[0] ?? GRAPHS.peaks[0];
export const makeGraph = (id, colors) => new (GRAPHS[id]?.[1] ?? Peaks)(colors);

/** A small still picture of a graph, for choosing one. */
export function thumbnail(id, colors, w = 128, h = 72) {
  const cv = document.createElement('canvas'), d = 2, cx = cv.getContext('2d'), g = makeGraph(id, colors.slice(0, 4)), lines = id === 'lines' || id === 'threads';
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

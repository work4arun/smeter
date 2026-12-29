// The big-screen canvas. Every person is one dot. People who have not answered form a
// slow wave along the bottom. An answer sends its dot up into the result: a graph
// (see graphs.js), a word, or a spiral ring while answers are still secret.

export const COLORS = ['#2440E0', '#B86400', '#00897B', '#8A2C7B', '#5B7A12', '#D0407F'];
export const ACCENT = '#2440E0', INK = '#14161F', IDLE = '#A9B1C2';
const LATE = '#C9283E';
const LINE = '#DDE1EA';
const FONT = '"Schibsted Grotesk", system-ui, sans-serif';
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const near = (d, w) => Math.exp(-((d / w) ** 2));

// Someone whose computer asks for less motion can still choose to see it here.
const motionChosen = () => { try { return localStorage.getItem('sas-motion') === 'on'; } catch { return false; } };

export class Stage {
  constructor(canvas) {
    this.cv = canvas;
    this.cx = canvas.getContext('2d');
    this.dots = new Map();
    this.rings = [];
    this.words = new Map();
    this.lanes = [];
    this.graph = this.oldGraph = null;
    this.ripples = [];
    this.tags = [];
    this.jobs = [];
    this.time = 0;
    this.waveY = 0.8;
    this.band = 0.2;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches && !motionChosen();
    // Stand-in size: a page can start inside a hidden frame that has no size yet.
    Object.assign(this, { W: 1280, H: 720, d: 1, u: 2 / 3 });
    this.onresize = () => {};
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    let last = performance.now();
    const frame = t => {
      requestAnimationFrame(frame); // first, so one bad frame cannot stop the show
      // The first frame can carry a time from before this code ran.
      const dt = clamp((t - last) / 1000, 0, 0.034);
      last = t;
      this.tick(dt);
      this.draw();
    };
    requestAnimationFrame(frame);
  }

  allowMotion() {
    this.calm = false;
    try { localStorage.setItem('sas-motion', 'on'); } catch {}
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.cv;
    if (!w || !h) return;
    const d = Math.min(2, devicePixelRatio || 1);
    this.W = w; this.H = h; this.d = d; this.u = Math.min(h / 1080, w / 1500);
    this.cv.width = w * d; this.cv.height = h * d;
    this.onresize();
  }

  after(s, fn) { s > 0 ? this.jobs.push({ at: this.time + s, fn }) : fn(); }

  // ---- people ----------------------------------------------------------------
  sync(people) {
    const seen = new Set(people.map(p => p[0]));
    for (const [n, d] of this.dots) if (!seen.has(n)) { this.leave(d); this.dots.delete(n); }
    for (const p of people) this.add(p);
  }

  add([n, name], tag = false) {
    if (this.dots.has(n)) return;
    const d = { n, name, i: this.dots.size, x: null, y: 0, vx: 0, vy: 0, r: 0, w: rand(4.6, 6.4), ring: null, pin: null, mark: IDLE, c: rgb(IDLE) };
    this.dots.set(n, d);
    if (tag) {
      this.after(0.05, () => { if (d.x !== null) this.ripple(d.x, 0.7); });
      const lane = [0, 1, 2].find(l => !this.tags.some(t => t.lane === l));
      if (lane !== undefined) this.tags.push({ d, t: 0, lane });
    }
  }

  // ---- rings -------------------------------------------------------------------
  /** hole is the empty middle as a share of the full radius. */
  addRing(place, color, hole = 0.42) {
    const ring = { ...place, hole, color, list: [], grow: 0, spin: this.rings.length % 2 ? -0.035 : 0.035, turn: rand(0, 6), pulses: [] };
    this.rings.push(ring);
    return ring;
  }

  leave(d) {
    const list = d.ring?.list;
    if (list) { const last = list.pop(); if (last !== d) { list[d.slot] = last; last.slot = d.slot; } }
    d.ring = null;
  }

  /** Send a dot to a ring on a curved path. */
  enter(d, ring, delay = 0) {
    d.goal = ring;
    this.after(delay, () => {
      if (d.goal !== ring || d.ring === ring || this.dots.get(d.n) !== d) return;
      this.leave(d);
      d.pin = null; d.ring = ring; d.slot = ring.list.push(d) - 1; d.mark = ACCENT;
      if (d.x === null || this.calm) return;
      const dx = ring.x - d.x, dy = ring.y - d.y, side = d.n % 2 ? 1 : -1;
      d.vx += -dy * 1.5 * side; d.vy += dx * 1.5 * side;
    });
  }

  /** Send a dot into its answer's part of the graph. */
  feed(d, graph, answer, delay = 0) {
    const goal = d.goal = {}, f = rand(0.06, 0.94);
    this.after(delay, () => {
      if (d.goal !== goal || this.dots.get(d.n) !== d) return;
      this.leave(d);
      d.mark = ACCENT;
      d.pin = { get x() { return graph.spot(answer, f).x; }, get y() { return graph.spot(answer, f).y; }, r: 8 * this.u, color: graph.colors[answer] };
      this.after(0.85, () => { if (d.goal === goal) d.pin.r = 0; });
    });
  }

  /** Someone whose dot already joined the result belongs to the new graph, without flying again. */
  settle(d, graph, answer) { d.goal = {}; d.pin = { get x() { return graph.spot(answer, 0.5).x; }, get y() { return graph.spot(answer, 0.5).y; }, r: 0, color: graph.colors[answer] }; }

  /** Put up a graph. One that is already there fades out. */
  setGraph(graph) {
    if (this.graph) { this.graph.gone = true; this.oldGraph = this.graph; }
    this.graph = graph;
  }

  /** A graph that is a growing disc pushes a ring of dots outward until each is called in. */
  surround(ring, graph) {
    ring.list.forEach((d, i) => {
      if (d.x === null) return;
      const th = Math.atan2(d.y - ring.y, d.x - ring.x), far = Math.hypot(d.x - ring.x, d.y - ring.y), lane = (i % 6 + 1) * 11 * this.u;
      const rad = () => Math.max(far, graph.R + lane);
      d.ring = d.goal = null;
      d.pin = { get x() { return graph.x + Math.cos(th) * rad(); }, get y() { return graph.y + Math.sin(th) * rad(); }, r: Math.min(d.r, 6 * this.u) };
    });
    ring.list = []; ring.gone = true;
  }

  /** Any other graph: the ring's dots go back to the wave and leave from there. */
  scatter(ring) {
    for (const d of ring.list) d.ring = d.goal = null;
    ring.list = []; ring.gone = true;
  }

  pulse(ring, size = 1) { if (!this.calm) ring.pulses.push({ t: 0, size }); }
  ripple(x, size = 1) { if (!this.calm && this.ripples.length < 14) this.ripples.push({ x, t: 0, size }); }

  /** Everyone back to the wave, and nobody marked as having answered. */
  release(waveY = 0.905, band = 0.075) {
    Object.assign(this, { waveY, band, jobs: [], arc: null });
    for (const d of this.dots.values()) { d.ring = d.pin = d.goal = null; d.mark = IDLE; }
    for (const r of this.rings) { r.gone = true; r.list = []; }
    this.setGraph(null);
    for (const l of this.lanes) l.gone = true;
    for (const w of this.words.values()) w.gone = true;
  }

  // ---- words ----------------------------------------------------------------------
  setWordArea(rect) { this.area = rect; this.layoutWords(); }

  addWord(text, by = 1) {
    let w = this.words.get(text);
    if (!w || w.gone) { w = { text, c: 0, s: 0, a: 0, x: null, lit: 0 }; this.words.set(text, w); }
    w.c += by;
    w.lit = 1;
    this.wordsDirty = true;
  }
  dropWord(text) { const w = this.words.get(text); if (w) { w.gone = true; this.wordsDirty = true; } }

  /** A dot carries its word up from the wave, then goes home. */
  carry(d, x, y, done) {
    if (this.calm) return done();
    this.leave(d);
    d.mark = ACCENT;
    d.pin = { x, y, r: 7 * this.u };
    d.vx += (Math.random() - 0.5) * this.W * 0.5;
    this.after(0.75, () => { done(); });
    this.after(0.95, () => { d.pin = null; });
  }

  layoutWords() {
    this.wordsDirty = false;
    const a = this.area, cx = this.cx;
    if (!a) return;
    const list = [...this.words.values()].filter(w => !w.gone).sort((p, q) => q.c - p.c).slice(0, 60);
    const max = list[0]?.c ?? 1;
    for (let scale = 1; scale > 0.25; scale *= 0.88) {
      const placed = [];
      const ok = list.every((w, i) => {
        const size = lerp(30, list.length < 6 ? 180 : 160, Math.sqrt((w.c - 0.5) / max) * (max === 1 ? 0.6 : 1)) * this.u * scale;
        cx.font = `600 ${size}px ${FONT}`;
        const ww = cx.measureText(w.text).width + size * 0.4, hh = size * 1.08;
        if (ww > a.w) return false;
        const fixed = i && w.x !== null;
        const ox = fixed ? lerp(w.gx, a.x + a.w / 2, 0.12) : a.x + a.w / 2, oy = fixed ? lerp(w.gy, a.y + a.h / 2, 0.12) : a.y + a.h / 2;
        for (let k = 0; k < 900; k++) {
          const ang = k * 0.32 + i * 2.4, rad = k * 0.62 * this.u;
          const x = ox + Math.cos(ang) * rad * 1.9, y = oy + Math.sin(ang) * rad;
          if (x - ww / 2 < a.x || x + ww / 2 > a.x + a.w || y - hh / 2 < a.y || y + hh / 2 > a.y + a.h) continue;
          if (placed.some(p => Math.abs(p.x - x) < (p.w + ww) / 2 && Math.abs(p.y - y) < (p.h + hh) / 2)) continue;
          placed.push({ x, y, w: ww, h: hh, size });
          return true;
        }
        return false;
      });
      if (!ok) continue;
      list.forEach((w, i) => { const p = placed[i]; w.gx = p.x; w.gy = p.y; w.size = p.size; w.top = i === 0; if (w.x === null) { w.x = p.x; w.y = p.y; w.s = p.size * 0.8; } });
      return;
    }
  }

  // ---- movement ----------------------------------------------------------------------
  waveGrid() {
    const n = this.dots.size || 1, room = this.H * this.band;
    let gap = 27 * this.u;
    while (Math.ceil(n / Math.floor(this.W / gap)) * gap > room && gap > 3) gap *= 0.94;
    const rows = Math.ceil(n / Math.floor(this.W / gap)), cols = Math.ceil(n / rows);
    return { gap, rows, cols, r: gap * 0.27 };
  }

  lift(x, row) {
    if (this.calm) return 0;
    const { W, H, time: t } = this, amp = H * (0.008 + this.band * 0.1);
    let y = amp * (Math.sin(x / W * 7.5 + t * 0.7 + row * 0.12) + 0.55 * Math.sin(x / W * 15 - t * 0.5 + row * 0.2));
    for (const p of this.ripples) y -= p.size * H * 0.034 * near(Math.abs(x - p.x) - p.t * W * 0.3, W * 0.035) * Math.exp(-p.t * 1.5);
    return y;
  }

  tick(dt) {
    this.time += dt;
    if (this.jobs.some(j => j.at <= this.time)) {
      const due = this.jobs.filter(j => j.at <= this.time);
      this.jobs = this.jobs.filter(j => j.at > this.time);
      for (const j of due) j.fn();
    }

    // One spacing for all rings, so their areas can be compared.
    let gap = 40 * this.u;
    for (const r of this.rings) {
      r.grow = clamp(r.grow + (r.gone ? -dt * 3 : dt * 1.6), 0, 1);
      if (r.list.length && !r.gone) gap = Math.min(gap, Math.sqrt(Math.PI * r.R * r.R * (1 - r.hole * r.hole) / r.list.length));
      r.turn += this.calm ? 0 : r.spin * dt;
      for (const p of r.pulses) p.t += dt;
      r.pulses = r.pulses.filter(p => p.t < 1.4);
    }
    this.rings = this.rings.filter(r => !r.gone || r.grow > 0);
    this.gap = this.gap ? lerp(this.gap, gap, 1 - Math.exp(-dt * (gap < this.gap ? 6 : 2.5))) : gap;
    for (const p of this.ripples) p.t += dt;
    this.ripples = this.ripples.filter(p => p.t < 3);

    const g = this.waveGrid(), blend = 1 - Math.exp(-dt * 5);
    for (const d of this.dots.values()) {
      let x, y, r, color = d.mark;
      if (d.pin) { ({ x, y, r } = d.pin); color = d.pin.color ?? ACCENT; }
      else if (d.ring) {
        const k = d.ring, r0 = k.R * k.hole;
        let rad = Math.sqrt(r0 * r0 + (d.slot + 0.5) * this.gap * this.gap / Math.PI);
        for (const p of k.pulses) rad += p.size * k.R * 0.09 * near(rad - r0 - p.t * k.R * 1.1, k.R * 0.16) * (1 - p.t / 1.4);
        const ang = d.slot * GOLDEN + k.turn;
        x = k.x + Math.cos(ang) * rad; y = k.y + Math.sin(ang) * rad; r = this.gap * 0.36; color = k.color;
      } else {
        const row = d.i % g.rows, col = Math.floor(d.i / g.rows);
        x = this.W / 2 + (col - (g.cols - 1) / 2 + (row % 2) * 0.5) * g.gap;
        y = this.H * this.waveY + (row - (g.rows - 1) / 2) * g.gap + this.lift(x, row); r = g.r;
      }
      if (d.x === null) { d.x = x; d.y = this.calm ? y : this.H + 30; }
      if (this.calm) { d.x = x; d.y = y; d.r = r; }
      else {
        // Critically damped: arrives quickly, never bounces.
        const w = d.w, ax = w * w * (x - d.x) - 2 * w * d.vx, ay = w * w * (y - d.y) - 2 * w * d.vy;
        d.vx += ax * dt; d.vy += ay * dt; d.x += d.vx * dt; d.y += d.vy * dt;
        d.r += (r - d.r) * blend;
      }
      if (d.to !== color) { d.to = color; d.goalC = rgb(color); }
      for (let i = 0; i < 3; i++) d.c[i] += (d.goalC[i] - d.c[i]) * blend;
    }

    this.graph?.tick(dt, this.dots.size, this.calm);
    this.oldGraph?.tick(dt, this.dots.size, this.calm);
    if (this.oldGraph && !this.oldGraph.grow) this.oldGraph = null;
    for (const l of this.lanes) l.grow = clamp(l.grow + (l.gone ? -dt * 4 : dt * 1.8), 0, 1);
    this.lanes = this.lanes.filter(l => !l.gone || l.grow > 0);
    for (const t of this.tags) t.t += dt;
    this.tags = this.tags.filter(t => t.t < 2.6 && this.dots.has(t.d.n));

    if (this.wordsDirty && this.time > (this.wordsAt ?? 0)) { this.wordsAt = this.time + 0.35; this.layoutWords(); }
    const f = 1 - Math.exp(-dt * 5);
    for (const [key, w] of this.words) {
      if (w.x === null) continue;
      w.s += (w.size - w.s) * f; w.x += (w.gx - w.x) * f; w.y += (w.gy - w.y) * f;
      w.a = clamp(w.a + (w.gone ? -dt * 4 : dt * 3), 0, 1);
      w.lit = Math.max(0, w.lit - dt * 1.4);
      if (w.gone && !w.a) this.words.delete(key);
    }
  }

  // ---- drawing ---------------------------------------------------------------------------
  draw() {
    const { cx, W, H, u } = this;
    if (!W) return;
    cx.setTransform(this.d, 0, 0, this.d, 0, 0);
    cx.clearRect(0, 0, W, H);

    cx.lineWidth = Math.max(1, 2 * u); cx.strokeStyle = LINE;
    for (const r of this.rings) {
      const e = 1 - (1 - r.grow) ** 3;
      cx.globalAlpha = r.grow;
      cx.beginPath(); cx.arc(r.x, r.y, r.R * r.hole * 0.94 * e, 0, 7); cx.stroke();
    }
    for (const l of this.lanes) {
      cx.globalAlpha = l.grow;
      cx.beginPath(); cx.moveTo(l.x0, l.y); cx.lineTo(lerp(l.x0, l.x1, 1 - (1 - l.grow) ** 3), l.y); cx.stroke();
    }
    cx.globalAlpha = 1;
    this.oldGraph?.draw(cx, FONT);
    this.graph?.draw(cx, FONT);
    if (this.arc) {
      const { x, y, r, left, late } = this.arc;
      cx.lineWidth = 5 * u; cx.lineCap = 'round'; cx.strokeStyle = late ? LATE : ACCENT;
      if (left > 0) { cx.beginPath(); cx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + left * Math.PI * 2); cx.stroke(); }
    }

    cx.textAlign = 'center'; cx.textBaseline = 'middle';
    for (const w of this.words.values()) {
      if (w.x === null || w.s < 2) continue;
      cx.globalAlpha = w.a;
      cx.font = `600 ${w.s.toFixed(1)}px ${FONT}`;
      cx.fillStyle = w.top ? ACCENT : INK;
      cx.fillText(w.text, w.x, w.y);
      if (w.lit > 0 && !w.top) { cx.globalAlpha = w.a * w.lit; cx.fillStyle = ACCENT; cx.fillText(w.text, w.x, w.y); }
    }
    cx.globalAlpha = 1;

    for (const d of this.dots.values()) {
      if (d.x === null || d.r < 0.3) continue;
      cx.fillStyle = `rgb(${d.c[0] | 0} ${d.c[1] | 0} ${d.c[2] | 0})`;
      cx.beginPath(); cx.arc(d.x, d.y, Math.max(0, d.r), 0, 7); cx.fill();
    }

    cx.font = `600 ${25 * u}px ${FONT}`; cx.fillStyle = INK;
    for (const { d, t, lane } of this.tags) {
      if (d.x === null) continue;
      const w = cx.measureText(d.name).width / 2 + 10;
      cx.globalAlpha = clamp(t * 2.5, 0, 1) * clamp((2.6 - t) * 2, 0, 1);
      cx.fillText(d.name, clamp(d.x, w, W - w), H * (this.waveY - this.band / 2) - (34 + lane * 34) * u);
    }
    cx.globalAlpha = 1;
  }
}

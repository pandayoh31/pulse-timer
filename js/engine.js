// Moteur de minuterie basé sur l'horloge murale (Date.now) : précis même si
// l'onglet est mis en arrière-plan ou ralenti par le système.

export const PHASES = {
  prepare:   { label: 'Préparer', voice: 'Préparez-vous' },
  work:      { label: 'Travail',  voice: 'Go' },
  rest:      { label: 'Repos',    voice: 'Repos' },
  cyclerest: { label: 'Récup',    voice: 'Récupération' },
  cooldown:  { label: 'Retour au calme', voice: 'Retour au calme' },
  done:      { label: 'Terminé',  voice: 'Terminé, bravo !' },
};

/* ---------- Construction des séquences ---------- */

export function buildTabata(c) {
  const s = [];
  if (c.prepare > 0) s.push({ phase: 'prepare', dur: c.prepare });
  for (let cy = 1; cy <= c.cycles; cy++) {
    for (let r = 1; r <= c.rounds; r++) {
      s.push({ phase: 'work', dur: c.work, round: r, rounds: c.rounds, cycle: cy, cycles: c.cycles });
      const lastRound = r === c.rounds;
      const lastCycle = cy === c.cycles;
      if (!lastRound && c.rest > 0) {
        s.push({ phase: 'rest', dur: c.rest, round: r, rounds: c.rounds, cycle: cy, cycles: c.cycles });
      } else if (lastRound && !lastCycle) {
        const d = c.cycleRest > 0 ? c.cycleRest : c.rest;
        if (d > 0) s.push({ phase: 'cyclerest', dur: d, round: r, rounds: c.rounds, cycle: cy, cycles: c.cycles });
      }
    }
  }
  if (c.cooldown > 0) s.push({ phase: 'cooldown', dur: c.cooldown });
  return s.filter(x => x.dur > 0);
}

export function buildRounds(c) {
  const s = [];
  if (c.prepare > 0) s.push({ phase: 'prepare', dur: c.prepare });
  for (let r = 1; r <= c.rounds; r++) {
    s.push({ phase: 'work', dur: c.work, round: r, rounds: c.rounds, warn: c.warning });
    if (r < c.rounds && c.rest > 0) s.push({ phase: 'rest', dur: c.rest, round: r, rounds: c.rounds });
  }
  return s.filter(x => x.dur > 0);
}

export function buildSequence(c) {
  const s = [];
  if (c.prepare > 0) s.push({ phase: 'prepare', dur: c.prepare });
  const steps = c.steps.filter(x => x.dur > 0);
  for (let r = 1; r <= c.repeats; r++) {
    steps.forEach((st, i) => {
      const last = r === c.repeats && i === steps.length - 1;
      if (last && st.phase === 'rest') return; // pas de repos final inutile
      s.push({ phase: st.phase, dur: st.dur, name: st.name, round: r, rounds: c.repeats });
    });
  }
  return s;
}

export const totalOf = segs => segs.reduce((a, s) => a + s.dur, 0);

/* ---------- Moteur ---------- */

export class Engine {
  constructor(segments, handlers = {}) {
    this.segs = segments;
    this.h = handlers;
    this.i = 0;
    this.elapsed = 0;        // ms écoulées dans le segment courant
    this.running = false;
    this.started = false;
    this.finished = false;
    this.lastSec = null;
    this._t = null;
    this._last = 0;
  }

  get seg() { return this.segs[this.i]; }
  get remainingMs() { return this.seg ? this.seg.dur * 1000 - this.elapsed : 0; }
  get progress() { return this.seg ? Math.min(1, this.elapsed / (this.seg.dur * 1000)) : 1; }

  get totalRemainingMs() {
    let ms = this.remainingMs;
    for (let k = this.i + 1; k < this.segs.length; k++) ms += this.segs[k].dur * 1000;
    return this.finished ? 0 : ms;
  }

  start() {
    if (this.running || this.finished || !this.segs.length) return;
    this.running = true;
    this._last = Date.now();
    if (!this.started) {
      this.started = true;
      this.lastSec = Math.ceil(this.remainingMs / 1000);
      this.h.onSegment?.(this.seg, { index: this.i, catchUp: false });
    }
    this._t = setInterval(() => this.tick(), 40);
    this.tick();
  }

  pause() {
    if (!this.running) return;
    this.tick();
    this.running = false;
    clearInterval(this._t);
  }

  stop() {
    this.running = false;
    clearInterval(this._t);
  }

  skip() {
    if (this.finished) return;
    if (!this.started) { this.started = true; }
    this._advance(false);
    this.h.onTick?.(this);
  }

  tick() {
    if (!this.running) return;
    const t = Date.now();
    let dt = t - this._last;
    this._last = t;
    // Si l'app était suspendue longtemps, on rattrape segment par segment sans jouer chaque son.
    const catchUp = dt > 1500;
    while (dt > 0 && !this.finished) {
      const rem = this.remainingMs;
      if (dt < rem) { this.elapsed += dt; dt = 0; }
      else { dt -= rem; this.elapsed = this.seg.dur * 1000; this._advance(catchUp && dt > 300); }
    }
    if (!this.finished) {
      const sec = Math.ceil(this.remainingMs / 1000);
      if (sec !== this.lastSec) {
        this.lastSec = sec;
        if (!catchUp) this.h.onSecond?.(sec, this.seg);
      }
    }
    this.h.onTick?.(this);
  }

  _advance(silent) {
    if (this.i >= this.segs.length - 1) {
      this.i = this.segs.length - 1;
      this.elapsed = this.seg.dur * 1000;
      this.finished = true;
      this.stop();
      this.h.onDone?.();
      return;
    }
    this.i++;
    this.elapsed = 0;
    this.lastSec = Math.ceil(this.remainingMs / 1000);
    this.h.onSegment?.(this.seg, { index: this.i, catchUp: silent });
  }
}

/* ---------- Chronomètre ---------- */

export class Stopwatch {
  constructor() { this.reset(); }
  reset() { this.acc = 0; this.t0 = 0; this.running = false; this.laps = []; this.lapStart = 0; }
  get ms() { return this.acc + (this.running ? Date.now() - this.t0 : 0); }
  start() { if (this.running) return; this.t0 = Date.now(); this.running = true; }
  pause() { if (!this.running) return; this.acc += Date.now() - this.t0; this.running = false; }
  lap() {
    const total = this.ms;
    const split = total - this.lapStart;
    this.lapStart = total;
    this.laps.unshift({ n: this.laps.length + 1, split, total });
    return split;
  }
  toJSON() { return { acc: this.ms, laps: this.laps, lapStart: this.lapStart }; }
}

/* ---------- Format ---------- */

const pad = n => String(n).padStart(2, '0');

export function fmt(sec, format = 'mm:ss') {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}:${pad(m)}:${pad(s)}`;
  return format === 'm:ss' ? `${m}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function fmtMs(ms) {
  ms = Math.max(0, ms);
  const cs = Math.floor(ms / 10) % 100;
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  const h = Math.floor(m / 60);
  return { main: h ? `${h}:${pad(m % 60)}:${pad(s)}` : `${pad(m)}:${pad(s)}`, cs: pad(cs) };
}

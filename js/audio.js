// Sons 100 % synthétisés (Web Audio) : aucun fichier audio à télécharger,
// fonctionne hors-ligne et sur toutes les plateformes.
let ctx = null;
let master = null;
let noiseBuf = null;
let volume = 0.7;

export function unlock() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC({ latencyHint: 'interactive' });
      master = ctx.createGain();
      master.gain.value = volume;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -8;
      master.connect(comp).connect(ctx.destination);
      loadSamples();
    }
    if (ctx.state !== 'running') ctx.resume();
  } catch { /* ignore */ }
}

export function setVolume(v) {
  volume = v;
  if (master) master.gain.setTargetAtTime(v, ctx.currentTime, 0.02);
}

/** iOS/Safari 16.4+ : choix du comportement vis-à-vis de la musique des autres apps. */
export function setAudioSession(ducking) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = ducking ? 'transient' : 'ambient';
  } catch { /* ignore */ }
}

const now = () => ctx.currentTime;

function env(g, t, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function tone(freq, t, { type = 'sine', peak = 0.5, attack = 0.004, decay = 0.15 } = {}) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  env(g, t, peak, attack, decay);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + attack + decay + 0.05);
}

// Cloche de ring : partiels inharmoniques à décroissance longue
function ringBell(t, base = 600, len = 2.2) {
  const partials = [[1, 0.55], [2.0, 0.28], [2.76, 0.32], [4.07, 0.12], [5.4, 0.14], [8.93, 0.05]];
  for (const [ratio, amp] of partials) {
    tone(base * ratio, t, { peak: amp, attack: 0.002, decay: len / Math.sqrt(ratio) });
  }
  tone(base * 3.1, t, { type: 'triangle', peak: 0.15, attack: 0.001, decay: 0.05 });
}

function chime(t, base = 880) {
  tone(base, t, { type: 'sine', peak: 0.5, decay: 1.2 });
  tone(base * 1.5, t + 0.12, { type: 'sine', peak: 0.35, decay: 1.2 });
  tone(base * 2, t + 0.24, { type: 'sine', peak: 0.25, decay: 1.4 });
}

function whistle(t, len = 0.5) {
  const o = ctx.createOscillator();
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  const g = ctx.createGain();
  o.type = 'sine';
  o.frequency.value = 2700;
  lfo.frequency.value = 28;
  lfoGain.gain.value = 140;
  lfo.connect(lfoGain).connect(o.frequency);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.45, t + 0.02);
  g.gain.setValueAtTime(0.45, t + len - 0.06);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(master);
  o.start(t); lfo.start(t);
  o.stop(t + len + 0.05); lfo.stop(t + len + 0.05);
}

function wood(t) {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass'; bp.frequency.value = 1900; bp.Q.value = 6;
  const g = ctx.createGain();
  env(g, t, 1.2, 0.001, 0.07);
  src.connect(bp).connect(g).connect(master);
  src.start(t); src.stop(t + 0.12);
  tone(1100, t, { type: 'triangle', peak: 0.25, decay: 0.05 });
}

// Cloche de ring "sèche" (plus claquante que le gong, comme une vraie cloche de boxe)
function boxingBell(t, base = 1350) {
  const partials = [[1, 0.5], [1.51, 0.3], [2.43, 0.22], [3.6, 0.12], [5.1, 0.06]];
  for (const [ratio, amp] of partials) tone(base * ratio, t, { peak: amp, attack: 0.001, decay: 1.1 / Math.sqrt(ratio) });
  tone(base * 4, t, { type: 'square', peak: 0.06, attack: 0.001, decay: 0.02 }); // impact du marteau
}

// Bip "chrono de salle" : carré nerveux, court
function sportBeep(t, freq, len = 0.12, peak = 0.32) {
  tone(freq, t, { type: 'square', peak, attack: 0.002, decay: len });
  tone(freq * 2, t, { type: 'sine', peak: peak * 0.3, attack: 0.002, decay: len * 0.8 });
}

// Balayage électro (montée = go, descente = repos)
function sweep(t, from, to, len = 0.28) {
  const o = ctx.createOscillator();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + len);
  f.type = 'lowpass'; f.frequency.value = 3200; f.Q.value = 8;
  env(g, t, 0.3, 0.005, len);
  o.connect(f).connect(g).connect(master);
  o.start(t); o.stop(t + len + 0.05);
}

// ---------- Sons enregistrés (Ring de boxe) ----------
// start : cloche de début de round (fichier de 15 s → on joue les 3 premières s avec fondu)
// end   : cloche de fin de round
const SAMPLES = {
  start: { url: 'sounds/bell-start.mp3', maxDur: 3.2, gain: 1.4 },
  end:   { url: 'sounds/bell-end.mp3',   maxDur: 0,   gain: 1.0 },
};
const buffers = {};
let samplesLoading = null;

function loadSamples() {
  if (samplesLoading || !ctx) return samplesLoading;
  samplesLoading = Promise.all(Object.entries(SAMPLES).map(async ([name, s]) => {
    try {
      const data = await (await fetch(s.url)).arrayBuffer();
      buffers[name] = await new Promise((ok, ko) => ctx.decodeAudioData(data, ok, ko)); // forme callback = compatible vieux Safari
    } catch { /* hors-ligne sans cache : on garde la cloche synthétisée */ }
  }));
  return samplesLoading;
}

function playSample(name, t) {
  const buf = buffers[name];
  if (!buf) return false;
  const { maxDur, gain } = SAMPLES[name];
  const src = ctx.createBufferSource();
  const g = ctx.createGain();
  src.buffer = buf;
  g.gain.setValueAtTime(gain, t);
  if (maxDur && buf.duration > maxDur) {
    g.gain.setValueAtTime(gain, t + maxDur - 0.8);
    g.gain.linearRampToValueAtTime(0.0001, t + maxDur);
    src.start(t);
    src.stop(t + maxDur + 0.02);
  } else {
    src.start(t);
  }
  src.connect(g).connect(master);
  return true;
}

const SIGNALS = {
  // Ring de boxe : vraies cloches enregistrées (cloche synthétisée si le fichier n'est pas chargé)
  ring: (t, k) => {
    if (k === 'rest') { if (!playSample('end', t)) { boxingBell(t); boxingBell(t + 0.22); boxingBell(t + 0.44); } }
    else if (!playSample('start', t)) boxingBell(t);
  },
  gong:    (t, k) => ringBell(t, k === 'rest' ? 520 : 620),
  sport:   (t, k) => k === 'rest'
    ? (sportBeep(t, 1320, 0.1), sportBeep(t + 0.16, 880, 0.25))
    : (sportBeep(t, 880, 0.08), sportBeep(t + 0.12, 1320, 0.08), sportBeep(t + 0.24, 1760, 0.45, 0.38)),
  electro: (t, k) => k === 'rest'
    ? sweep(t, 1600, 300, 0.45)
    : (sweep(t, 300, 1800, 0.22), sweep(t + 0.24, 600, 2400, 0.3)),
  cloche:  (t, k) => chime(t, k === 'rest' ? 660 : 880),
  sifflet: (t, k) => whistle(t, k === 'rest' ? 0.3 : 0.55),
  bip:     (t, k) => tone(k === 'rest' ? 660 : 990, t, { type: 'square', peak: 0.28, decay: 0.35 }),
};

export const SOUND_TYPES = [
  ['ring', 'Ring de boxe'], ['sport', 'Bip sport'], ['electro', 'Électro'],
  ['gong', 'Gong'], ['cloche', 'Carillon'], ['sifflet', 'Sifflet'], ['bip', 'Bip simple'],
];

// Décompte 3-2-1 : la hauteur monte à chaque seconde pour créer la tension
function countBeep(t, type, sec) {
  const step = { 3: 0, 2: 1, 1: 2 }[sec] ?? 0;
  switch (type) {
    case 'sport':   sportBeep(t, [880, 988, 1175][step], 0.09); break;
    case 'electro': sweep(t, [500, 650, 820][step], [900, 1150, 1500][step], 0.09); break;
    case 'ring':    tone([1000, 1120, 1260][step], t, { type: 'triangle', peak: 0.55, decay: 0.12 }); wood(t); break;
    default:        tone([740, 830, 990][step], t, { type: 'sine', peak: 0.55, decay: 0.12 });
  }
}

/**
 * @param {'work'|'rest'|'done'|'count'|'warn'} kind
 * @param {string} type  type de signal (gong, cloche, sifflet, bip)
 */
export function cue(kind, type = 'ring', sec = 3) {
  if (!ctx) return;
  if (ctx.state !== 'running') ctx.resume();
  const t = now() + 0.02;
  const signal = SIGNALS[type] || SIGNALS.ring;
  switch (kind) {
    case 'work': signal(t, 'work'); break;
    case 'rest': signal(t, 'rest'); break;
    case 'done':
      if (type === 'ring') { // fin de combat : cloche de fin × 2
        if (playSample('end', t)) playSample('end', t + 1.2);
        else for (let i = 0; i < 6; i++) boxingBell(t + i * 0.2);
      }
      else { signal(t, 'work'); signal(t + 0.6, 'work'); signal(t + 1.2, 'rest'); }
      break;
    case 'count': countBeep(t, type, sec); break;
    case 'half': // mi-parcours : double bip discret
      tone(1500, t, { type: 'sine', peak: 0.3, decay: 0.07 });
      tone(1500, t + 0.13, { type: 'sine', peak: 0.3, decay: 0.07 });
      break;
    case 'warn': wood(t); wood(t + 0.14); wood(t + 0.28); break;
    case 'lap': tone(1320, t, { type: 'sine', peak: 0.35, decay: 0.08 }); break;
  }
}

/** Démo d'un type de son : 3-2-1 → début de round → fin de round. */
export async function demo(type = 'ring') {
  if (!ctx) return;
  if (ctx.state !== 'running') ctx.resume();
  if (type === 'ring') await loadSamples(); // 1er clic : attendre le chargement des cloches
  const t = now() + 0.05;
  const signal = SIGNALS[type] || SIGNALS.ring;
  countBeep(t, type, 3); countBeep(t + 0.5, type, 2); countBeep(t + 1, type, 1);
  signal(t + 1.5, 'work');
  signal(t + (type === 'ring' && buffers.start ? 5 : 3), 'rest');
}

// ---------- Voix (synthèse vocale du système) ----------
let voiceName = '';
export function setVoice(name) { voiceName = name; }

export function voices() {
  if (!('speechSynthesis' in window)) return [];
  return speechSynthesis.getVoices().filter(v => v.lang && v.lang.toLowerCase().startsWith('fr'));
}

export function say(text) {
  if (!('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'fr-FR';
    u.rate = 1.05;
    u.volume = Math.min(1, volume + 0.2);
    const v = voices().find(v => v.name === voiceName);
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  } catch { /* ignore */ }
}

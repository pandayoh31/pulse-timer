import * as store from './storage.js';
import * as audio from './audio.js';
import * as Pro from './pro.js';
import { Engine, Stopwatch, PHASES, buildTabata, buildRounds, buildSequence, totalOf, fmt, fmtMs } from './engine.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VERSION = '1.2.2';
const CIRC = 2 * Math.PI * 90;

/* =========================================================
   État
   ========================================================= */
const DEF_SETTINGS = {
  sound: true, soundType: 'ring', volume: 0.7,
  countdown: true, warnClap: true, halfBeep: false,
  voice: false, voiceName: '',
  vibration: true, screenFlash: false,
  keepAwake: true, fullColor: false, pale: false,
  format: 'mm:ss', ducking: false,
};
const DEF_CFG = {
  tabata: { prepare: 10, work: 20, rest: 10, rounds: 8, cycles: 1, cycleRest: 60, cooldown: 0 },
  rounds: { prepare: 10, work: 180, rest: 60, rounds: 3, warning: 10 },
  sequence: {
    prepare: 10, repeats: 3,
    steps: [
      { name: 'Squats', dur: 40, phase: 'work' },
      { name: 'Repos', dur: 20, phase: 'rest' },
      { name: 'Pompes', dur: 40, phase: 'work' },
      { name: 'Repos', dur: 20, phase: 'rest' },
    ],
  },
};
const MODE_TITLES = { tabata: 'Tabata', rounds: 'Rounds', chrono: 'Chronomètre', sequence: 'Séquence' };

const FIELDS = {
  tabata: [
    { k: 'prepare', label: 'Préparer', type: 'time', c: 'prepare' },
    { k: 'work', label: 'Travail', type: 'time', c: 'work', min: 1 },
    { k: 'rest', label: 'Repos', type: 'time', c: 'rest' },
    { k: 'rounds', label: 'Rounds', type: 'count', min: 1, max: 99 },
    { k: 'cycles', label: 'Cycles', type: 'count', min: 1, max: 30 },
    { k: 'cycleRest', label: 'Récup cycles', type: 'time', c: 'cyclerest' },
  ],
  rounds: [
    { k: 'prepare', label: 'Préparer', type: 'time', c: 'prepare' },
    { k: 'work', label: 'Round', type: 'time', c: 'work', min: 1 },
    { k: 'rest', label: 'Repos', type: 'time', c: 'rest' },
    { k: 'rounds', label: 'Rounds', type: 'count', min: 1, max: 99 },
    { k: 'warning', label: 'Alerte fin', type: 'time', c: 'cooldown', max: 120 },
  ],
  sequence: [
    { k: 'prepare', label: 'Préparer', type: 'time', c: 'prepare' },
    { k: 'repeats', label: 'Séries', type: 'count', min: 1, max: 99 },
  ],
};

const SUGGESTIONS = [
  { name: 'Tabata classique', mode: 'tabata', cfg: { prepare: 10, work: 20, rest: 10, rounds: 8, cycles: 1, cycleRest: 60, cooldown: 0 } },
  { name: 'Tabata ×4 blocs', mode: 'tabata', cfg: { prepare: 10, work: 20, rest: 10, rounds: 8, cycles: 4, cycleRest: 60, cooldown: 0 } },
  { name: 'HIIT 40/20', mode: 'tabata', cfg: { prepare: 10, work: 40, rest: 20, rounds: 10, cycles: 1, cycleRest: 60, cooldown: 0 } },
  { name: 'Boxe pro 12×3 min', mode: 'rounds', cfg: { prepare: 10, work: 180, rest: 60, rounds: 12, warning: 10 } },
  { name: 'Boxe amateur 3×3 min', mode: 'rounds', cfg: { prepare: 10, work: 180, rest: 60, rounds: 3, warning: 10 } },
  { name: 'MMA 3×5 min', mode: 'rounds', cfg: { prepare: 10, work: 300, rest: 60, rounds: 3, warning: 10 } },
  { name: 'EMOM 10 min', mode: 'rounds', cfg: { prepare: 10, work: 60, rest: 0, rounds: 10, warning: 0 } },
];

let settings = store.get('settings', DEF_SETTINGS);
let cfg = store.get('cfg', DEF_CFG);
let presets = store.get('presets', []);
let mode = store.get('mode', 'tabata');
if (!MODE_TITLES[mode] || (mode === 'sequence' && !Pro.can('sequence'))) mode = 'tabata';

let engine = null;
let raf = 0;
const sw = new Stopwatch();
let swRaf = 0;
let wakeLock = null;
let deferredInstall = null;

const saveSettings = () => store.set('settings', settings);
const saveCfg = () => store.set('cfg', cfg);

/* =========================================================
   Helpers UI
   ========================================================= */
function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

function setState(state, phase) {
  document.body.dataset.state = state;
  if (phase) document.body.dataset.phase = phase;
}

function applySettingsClasses() {
  document.body.classList.toggle('pale', settings.pale);
  document.body.classList.toggle('fullcolor', settings.fullColor);
  audio.setVolume(settings.volume);
  audio.setVoice(settings.voiceName);
  audio.setAudioSession(settings.ducking);
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = '#0A0B0E';
}

function vibrate(pattern) {
  if (settings.vibration && navigator.vibrate) try { navigator.vibrate(pattern); } catch { /* ignore */ }
}
function flash() {
  if (!settings.screenFlash) return;
  const f = $('#flash');
  f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
}

async function keepAwake(on) {
  try {
    if (on && settings.keepAwake && 'wakeLock' in navigator) {
      if (!wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } else if (!on && wakeLock) {
      await wakeLock.release(); wakeLock = null;
    }
  } catch { /* ignore */ }
}

/* =========================================================
   Minuterie à intervalles
   ========================================================= */
function buildSegments() {
  if (mode === 'tabata') return buildTabata(cfg.tabata);
  if (mode === 'rounds') return buildRounds(cfg.rounds);
  if (mode === 'sequence') return buildSequence(cfg.sequence);
  return [];
}

function segColor(phase) { return `var(--c-${phase})`; }

function renderSegBar(segs) {
  const bar = $('#segBar');
  // Trop de segments : on regroupe visuellement (barre lisible)
  bar.innerHTML = segs.map((s, i) =>
    `<i data-i="${i}" style="flex-grow:${s.dur};--seg:${segColor(s.phase)}"></i>`).join('');
}

function updateSegBar() {
  if (!engine) return;
  const items = $('#segBar').children;
  for (let k = 0; k < items.length; k++) {
    const p = k < engine.i ? 1 : k === engine.i ? engine.progress : 0;
    items[k].style.setProperty('--p', p);
    items[k].classList.toggle('cur', k === engine.i && engine.started && !engine.finished);
  }
}

function renderConfig() {
  const box = $('#config');
  if (mode === 'chrono') { box.innerHTML = ''; return; }
  const c = cfg[mode];
  let html = FIELDS[mode].map(f => `
    <button class="card" data-k="${f.k}" style="--card-c:${f.c ? segColor(f.c) : 'var(--text-3)'}">
      <span class="card-l">${f.label}</span>
      <span class="card-v">${f.type === 'time' ? fmt(c[f.k], settings.format) : c[f.k]}</span>
    </button>`).join('');

  if (mode === 'sequence') {
    html += `<div class="seq" id="seq">${c.steps.map((st, i) => `
      <div class="seq-row" data-i="${i}">
        <button type="button" class="seq-dot" data-act="phase" style="--dot:${segColor(st.phase)}" aria-label="Changer le type (travail/repos)"></button>
        <input class="seq-name" data-act="name" value="${esc(st.name)}" maxlength="40" aria-label="Nom de l'étape">
        <button type="button" class="seq-dur" data-act="dur">${fmt(st.dur, settings.format)}</button>
        <button type="button" class="icon-btn sm" data-act="up" aria-label="Monter" ${i === 0 ? 'disabled' : ''}><svg><use href="#i-up"/></svg></button>
        <button type="button" class="icon-btn sm" data-act="del" aria-label="Supprimer"><svg><use href="#i-trash"/></svg></button>
      </div>`).join('')}
      <div class="seq-add">
        <button type="button" class="btn btn-sm" data-add="work"><svg><use href="#i-plus"/></svg>Exercice</button>
        <button type="button" class="btn btn-sm" data-add="rest"><svg><use href="#i-plus"/></svg>Repos</button>
      </div>
    </div>`;
  }
  box.innerHTML = html;
}

function resetTimer() {
  if (engine) engine.stop();
  cancelAnimationFrame(raf);
  document.body.classList.remove('final-count');
  const segs = buildSegments();
  engine = new Engine(segs, { onSegment, onSecond, onDone, onTick: () => {} });
  renderSegBar(segs);
  setState('idle', 'idle');
  keepAwake(false);
  $('#playIcon').setAttribute('href', '#i-play');
  $('#btnPlay').setAttribute('aria-label', 'Démarrer');
  renderIdle();
}

function renderIdle() {
  const segs = engine.segs;
  const first = segs.find(s => s.phase === 'work') || segs[0];
  $('#totalTime').textContent = fmt(totalOf(segs), settings.format);
  $('#phaseLabel').textContent = 'Prêt';
  $('#bigTime').textContent = first ? fmt(first.dur, settings.format) : fmt(0, settings.format);
  const c = cfg[mode];
  let sub = '';
  if (mode === 'tabata') sub = `${c.rounds} rounds${c.cycles > 1 ? ` · ${c.cycles} cycles` : ''}`;
  else if (mode === 'rounds') sub = `${c.rounds} round${c.rounds > 1 ? 's' : ''}`;
  else if (mode === 'sequence') sub = `${c.steps.length} étapes · ${c.repeats} série${c.repeats > 1 ? 's' : ''}`;
  $('#subInfo').textContent = sub;
  $('#ringProgress').style.strokeDashoffset = 0;
  updateSegBar();
}

function phaseTitle(seg) {
  if (!seg) return '';
  if (mode === 'sequence' && seg.name && seg.phase !== 'prepare') return seg.name;
  return PHASES[seg.phase]?.label || '';
}

function renderRunning() {
  if (!engine) return;
  const seg = engine.seg;
  const remSec = engine.remainingMs / 1000;
  $('#bigTime').textContent = fmt(Math.ceil(remSec - 0.001), settings.format);
  $('#totalTime').textContent = fmt(Math.ceil(engine.totalRemainingMs / 1000 - 0.001), settings.format);
  $('#ringProgress').style.strokeDashoffset = CIRC * engine.progress;
  document.body.classList.toggle('final-count', engine.running && remSec <= 3.05 && remSec > 0 && seg.dur > 4);
  updateSegBar();
}

function renderSegmentInfo(seg) {
  setState(document.body.dataset.state, seg.phase);
  $('#phaseLabel').textContent = phaseTitle(seg);
  let sub = '';
  if (seg.round) sub = `Round ${seg.round}/${seg.rounds}`;
  if (seg.cycles > 1) sub += ` · Cycle ${seg.cycle}/${seg.cycles}`;
  $('#subInfo').textContent = sub;

  // Compteurs restants (comme sur une feuille de match)
  const rest = engine.segs.slice(engine.i);
  const workLeft = rest.filter(s => s.phase === 'work' && (!seg.cycle || s.cycle === seg.cycle)).length;
  $('#statRounds').textContent = workLeft;
  const cycles = seg.cycles || 0;
  $('#statCyclesWrap').hidden = !(cycles > 1);
  $('#statCycles').textContent = cycles ? cycles - (seg.cycle || 1) + 1 : 0;
  const nx = engine.segs[engine.i + 1];
  $('#statNext').textContent = nx ? `${phaseTitle(nx)} · ${fmt(nx.dur, settings.format)}` : 'Fin';
}

function loop() {
  renderRunning();
  if (engine?.running) raf = requestAnimationFrame(loop);
}

function onSegment(seg, { catchUp }) {
  renderSegmentInfo(seg);
  if (catchUp) return;
  const kind = seg.phase === 'work' ? 'work' : 'rest';
  if (settings.sound) audio.cue(kind, settings.soundType);
  if (settings.voice && Pro.can('voice')) {
    let txt = PHASES[seg.phase]?.voice || '';
    if (mode === 'sequence' && seg.name && seg.phase !== 'prepare') txt = seg.name;
    if (seg.phase === 'work' && seg.round && seg.rounds > 1 && mode !== 'sequence') {
      txt = seg.round === seg.rounds ? 'Dernier round, go' : `Round ${seg.round}, go`;
    }
    audio.say(txt);
  }
  vibrate(seg.phase === 'work' ? [300] : [120, 80, 120]);
  flash();
}

function onSecond(sec, seg) {
  if (sec <= 0) return;
  if (settings.countdown && settings.sound && sec <= 3 && seg.dur > 4) {
    audio.cue('count', settings.soundType, sec);
    vibrate(40);
  }
  if (settings.halfBeep && settings.sound && seg.phase === 'work' && seg.dur >= 20 && sec === Math.ceil(seg.dur / 2)) {
    audio.cue('half', settings.soundType);
  }
  if (seg.phase === 'work' && seg.warn && settings.warnClap && sec === seg.warn && seg.dur > seg.warn + 2) {
    if (settings.sound) audio.cue('warn');
    if (settings.voice && Pro.can('voice')) audio.say(`${sec} secondes`);
    vibrate([60, 60, 60]);
  }
}

function onDone() {
  cancelAnimationFrame(raf);
  document.body.classList.remove('final-count');
  setState('done', 'done');
  $('#phaseLabel').textContent = 'Terminé';
  $('#bigTime').textContent = fmt(0, settings.format);
  $('#subInfo').textContent = 'Bravo 💪';
  $('#statNext').textContent = '—';
  $('#statRounds').textContent = '0';
  $('#totalTime').textContent = fmt(0, settings.format);
  $('#ringProgress').style.strokeDashoffset = CIRC;
  $('#playIcon').setAttribute('href', '#i-reset');
  updateSegBar();
  if (settings.sound) audio.cue('done', settings.soundType);
  if (settings.voice && Pro.can('voice')) setTimeout(() => audio.say(PHASES.done.voice), 600);
  vibrate([400, 120, 400]);
  flash();
  keepAwake(false);
}

function togglePlay() {
  audio.unlock();
  if (!engine) resetTimer();
  if (engine.finished) { resetTimer(); return; }
  if (!engine.segs.length) { toast('Ajoute au moins une durée'); return; }
  if (engine.running) {
    engine.pause();
    setState('paused');
    $('#playIcon').setAttribute('href', '#i-play');
    $('#btnPlay').setAttribute('aria-label', 'Reprendre');
    $('#phaseLabel').textContent = 'Pause';
    document.body.classList.remove('final-count');
    keepAwake(false);
  } else {
    setState('running');
    engine.start();
    renderSegmentInfo(engine.seg);
    $('#playIcon').setAttribute('href', '#i-pause');
    $('#btnPlay').setAttribute('aria-label', 'Pause');
    keepAwake(true);
    loop();
  }
}

/* =========================================================
   Chronomètre
   ========================================================= */
function renderChrono() {
  const ms = sw.ms;
  const t = fmtMs(ms);
  $('#chronoTime').innerHTML = `${t.main}<small>.${t.cs}</small>`;
  const lapMs = ms - sw.lapStart;
  const l = fmtMs(lapMs);
  $('#chronoLap').textContent = `Tour ${sw.laps.length + 1} · ${l.main}.${l.cs}`;
  $('#chronoProgress').style.strokeDashoffset = CIRC * (1 - (ms % 60000) / 60000);
  if (sw.running) swRaf = requestAnimationFrame(renderChrono);
}

function renderLaps() {
  const laps = sw.laps;
  let best = -1, worst = -1;
  if (laps.length >= 2) {
    const splits = laps.map(l => l.split);
    best = splits.indexOf(Math.min(...splits));
    worst = splits.indexOf(Math.max(...splits));
  }
  $('#laps').innerHTML = laps.map((l, i) => {
    const s = fmtMs(l.split), c = fmtMs(l.total);
    return `<li class="${i === best ? 'best' : i === worst ? 'worst' : ''}"><span class="n">Tour ${l.n}</span><span class="t">${s.main}.${s.cs}</span><span class="c">${c.main}.${c.cs}</span></li>`;
  }).join('');
}

function chronoToggle() {
  audio.unlock();
  if (sw.running) {
    sw.pause();
    cancelAnimationFrame(swRaf);
    setState('paused');
    keepAwake(false);
  } else {
    sw.start();
    setState('running', 'work');
    keepAwake(true);
    renderChrono();
  }
  $('#chronoPlayIcon').setAttribute('href', sw.running ? '#i-pause' : '#i-play');
  $('#chronoLabel').textContent = sw.running ? 'En cours' : (sw.ms ? 'Pause' : 'Chronomètre');
  syncChronoButtons();
  persistChrono();
}
function chronoLap() {
  if (!sw.running) return;
  sw.lap();
  if (settings.sound) audio.cue('lap');
  vibrate(30);
  renderLaps();
  persistChrono();
}
function chronoReset() {
  sw.reset();
  cancelAnimationFrame(swRaf);
  setState('idle', 'idle');
  $('#chronoPlayIcon').setAttribute('href', '#i-play');
  $('#chronoLabel').textContent = 'Chronomètre';
  renderChrono(); renderLaps(); syncChronoButtons(); persistChrono();
  keepAwake(false);
}
function syncChronoButtons() {
  $('#btnLap').disabled = !sw.running;
  $('#btnChronoReset').disabled = sw.running || sw.ms === 0;
}
function persistChrono() {
  store.set('chrono', { acc: sw.ms, laps: sw.laps, lapStart: sw.lapStart, running: sw.running, savedAt: Date.now() });
}
function restoreChrono() {
  const c = store.get('chrono', null);
  if (!c) return;
  sw.acc = c.acc || 0; sw.laps = c.laps || []; sw.lapStart = c.lapStart || 0;
  if (c.running) { sw.acc += Date.now() - c.savedAt; } // reprend là où il en était
}

/* =========================================================
   Navigation
   ========================================================= */
function switchMode(next, { force = false } = {}) {
  if (next === mode && !force) return;
  if (next === 'sequence' && !Pro.can('sequence')) { openPro('La séquence personnalisée fait partie de Pro.'); return; }
  const busy = mode === 'chrono' ? sw.running : engine && (engine.running || (engine.started && !engine.finished));
  if (busy && !force && !confirm('Arrêter la minuterie en cours ?')) return;
  if (mode === 'chrono' && sw.running) chronoToggle();

  mode = next;
  store.set('mode', mode);
  document.body.dataset.mode = mode;
  $('#modeTitle').textContent = MODE_TITLES[mode];
  $$('#tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === mode));
  const chrono = mode === 'chrono';
  $('#viewTimer').hidden = chrono;
  $('#viewChrono').hidden = !chrono;

  if (chrono) {
    if (engine) engine.stop();
    setState(sw.ms ? 'paused' : 'idle', sw.ms ? 'work' : 'idle');
    $('#totalTime').textContent = '';
    $('#chronoLabel').textContent = sw.ms ? 'Pause' : 'Chronomètre';
    renderChrono(); renderLaps(); syncChronoButtons();
  } else {
    renderConfig();
    resetTimer();
  }
}

/* =========================================================
   Éditeur de valeurs (bottom sheet)
   ========================================================= */
function holdRepeat(btn, fn) {
  let t, iv;
  const stop = () => { clearTimeout(t); clearInterval(iv); };
  btn.addEventListener('pointerdown', e => {
    e.preventDefault(); fn();
    t = setTimeout(() => { iv = setInterval(fn, 70); }, 380);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, stop));
  btn.addEventListener('click', e => e.preventDefault());
}

function openEditor({ title, type, value, min = 0, max, onSave }) {
  const dlg = $('#sheetEditor');
  $('#editorTitle').textContent = title;
  const body = $('#editorBody');
  let v = value;

  if (type === 'time') {
    max = max ?? 99 * 60 + 59;
    const chips = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300].filter(x => x <= max && x >= min);
    body.innerHTML = `
      <div class="editor-time">
        <div class="spin"><button class="spin-btn" data-d="60"><svg><use href="#i-plus"/></svg></button><span class="spin-v" id="edM"></span><button class="spin-btn" data-d="-60"><svg><use href="#i-minus"/></svg></button><span class="spin-l">min</span></div>
        <span class="colon">:</span>
        <div class="spin"><button class="spin-btn" data-d="1"><svg><use href="#i-plus"/></svg></button><span class="spin-v" id="edS"></span><button class="spin-btn" data-d="-1"><svg><use href="#i-minus"/></svg></button><span class="spin-l">sec</span></div>
      </div>
      <div class="chips">${chips.map(x => `<button class="chip" data-v="${x}">${fmt(x, 'm:ss')}</button>`).join('')}${min === 0 ? '<button class="chip" data-v="0">Aucun</button>' : ''}</div>`;
    const paint = () => {
      $('#edM', body).textContent = String(Math.floor(v / 60)).padStart(2, '0');
      $('#edS', body).textContent = String(v % 60).padStart(2, '0');
      $$('.chip', body).forEach(c => c.classList.toggle('on', +c.dataset.v === v));
    };
    $$('.spin-btn', body).forEach(b => holdRepeat(b, () => { v = Math.min(max, Math.max(min, v + +b.dataset.d)); paint(); }));
    $$('.chip', body).forEach(c => c.addEventListener('click', e => { e.preventDefault(); v = +c.dataset.v; paint(); }));
    paint();
  } else {
    max = max ?? 99;
    const chips = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20].filter(x => x >= min && x <= max);
    body.innerHTML = `
      <div class="editor-time">
        <button class="spin-btn" data-d="-1"><svg><use href="#i-minus"/></svg></button>
        <span class="spin-v" id="edC" style="min-width:2.2em"></span>
        <button class="spin-btn" data-d="1"><svg><use href="#i-plus"/></svg></button>
      </div>
      <div class="chips">${chips.map(x => `<button class="chip" data-v="${x}">${x}</button>`).join('')}</div>`;
    const paint = () => {
      $('#edC', body).textContent = v;
      $$('.chip', body).forEach(c => c.classList.toggle('on', +c.dataset.v === v));
    };
    $$('.spin-btn', body).forEach(b => holdRepeat(b, () => { v = Math.min(max, Math.max(min, v + +b.dataset.d)); paint(); }));
    $$('.chip', body).forEach(c => c.addEventListener('click', e => { e.preventDefault(); v = +c.dataset.v; paint(); }));
    paint();
  }

  dlg.returnValue = '';
  dlg.onclose = () => { if (dlg.returnValue === 'ok') onSave(v); };
  dlg.showModal();
}

/* =========================================================
   Réglages
   ========================================================= */
const sw_ = (id, on) => `<label class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><span></span></label>`;
const row = (t, d, ctl, cls = '') => `<div class="row ${cls}"><div class="row-txt"><span class="row-t">${t}</span>${d ? `<span class="row-d">${d}</span>` : ''}</div>${ctl}</div>`;

function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function isStandalone() { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }

function renderSettings() {
  const lock = Pro.isPro() ? '' : ' <svg style="width:14px;height:14px;color:var(--c-prepare)"><use href="#i-lock"/></svg>';
  const vs = audio.voices();
  const lic = Pro.license();
  const canVibrate = 'vibrate' in navigator;
  const installRow = isStandalone() ? '' : (deferredInstall
    ? row('Installer l\'application', 'Ajoute Pulse à ton appareil, utilisable hors-ligne', '<button type="button" class="btn btn-sm btn-primary" id="btnInstall">Installer</button>')
    : isIOS()
      ? row('Installer sur iPhone / iPad', 'Safari → bouton Partager → « Sur l\'écran d\'accueil »', '')
      : row('Installer l\'application', 'Menu du navigateur → « Installer Pulse » / « Ajouter à l\'écran d\'accueil »', ''));

  $('#settingsBody').innerHTML = `
    <div class="group">
      <span class="group-t">Son</span>
      <div class="rows">
        ${row('Effets sonores', '', sw_('sSound', settings.sound))}
        <div class="row row-col" style="gap:10px">
          <span class="row-t">Type de signal</span>
          <div class="seg-ctl" id="sType">${audio.SOUND_TYPES.map(([k, l]) => `<button type="button" data-v="${k}" class="${settings.soundType === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        </div>
        <div class="row" style="gap:14px">
          <svg style="width:20px;color:var(--text-2)"><use href="#i-minus"/></svg>
          <input type="range" id="sVol" min="0" max="1" step="0.05" value="${settings.volume}" style="--v:${settings.volume * 100}%" aria-label="Volume">
          <button type="button" class="btn btn-sm" id="sTest">Tester</button>
        </div>
        ${row('Bips 3-2-1', 'Décompte qui monte en tension avant chaque changement', sw_('sCount', settings.countdown))}
        ${row('Bip mi-parcours', 'Double bip à la moitié de chaque round', sw_('sHalf', settings.halfBeep))}
        ${row('Alerte fin de round', 'Claquements avant la fin du round (mode Rounds)', sw_('sClap', settings.warnClap))}
        ${'audioSession' in navigator ? row('Baisser la musique', 'Atténue la musique pendant les signaux (Safari, expérimental)', sw_('sDuck', settings.ducking)) : ''}
      </div>
    </div>

    <div class="group">
      <span class="group-t">Coach vocal</span>
      <div class="rows">
        ${row('Annonces vocales' + lock, 'Annonce les phases et les rounds', sw_('sVoice', settings.voice && Pro.isPro()))}
        ${vs.length ? row('Voix', '', `<select class="select" id="sVoiceName"><option value="">Par défaut</option>${vs.map(v => `<option ${v.name === settings.voiceName ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>`, settings.voice ? '' : 'disabled') : ''}
      </div>
    </div>

    <div class="group">
      <span class="group-t">Retour</span>
      <div class="rows">
        ${canVibrate ? row('Vibration', '', sw_('sVib', settings.vibration)) : ''}
        ${row('Flash écran', 'Éclair blanc à chaque changement de phase', sw_('sFlash', settings.screenFlash))}
        ${row('Garder l\'écran allumé', 'Empêche la mise en veille pendant l\'exercice', sw_('sAwake', settings.keepAwake))}
      </div>
    </div>

    <div class="group">
      <span class="group-t">Affichage</span>
      <div class="rows">
        ${row('Plein écran couleur', 'Fond de la couleur de la phase, lisible de loin', sw_('sFull', settings.fullColor))}
        ${row('Couleurs douces', '', sw_('sPale', settings.pale))}
        <div class="row"><span class="row-t">Format</span><div class="seg-ctl" id="sFmt">${['mm:ss', 'm:ss'].map(f => `<button type="button" data-v="${f}" class="${settings.format === f ? 'on' : ''}">${f === 'mm:ss' ? '00:00' : '0:00'}</button>`).join('')}</div></div>
        ${document.fullscreenEnabled ? row('Plein écran', '', '<button type="button" class="icon-btn sm" id="btnFs" aria-label="Plein écran"><svg><use href="#i-expand"/></svg></button>') : ''}
      </div>
    </div>

    <div class="group">
      <span class="group-t">${Pro.PERSONAL ? 'Application' : 'Compte'}</span>
      <div class="rows">
        ${Pro.PERSONAL ? '' : Pro.isPro()
          ? row('Pulse Pro actif', `Licence ${esc(lic.key)}${lic.exp ? ' · jusqu\'au ' + new Date(lic.exp * 1000).toLocaleDateString('fr-FR') : ' · à vie'}`, '<button type="button" class="btn btn-sm btn-ghost" id="btnCopyKey"><svg><use href="#i-copy"/></svg></button>')
          : row('Passer à Pro', 'Séquences, coach vocal, programmes illimités', '<button type="button" class="btn btn-sm btn-primary" id="btnGoPro">Voir</button>')}
        ${installRow || (Pro.PERSONAL ? row('Version personnelle', 'Toutes les fonctions sont débloquées', '') : '')}
      </div>
    </div>
    <p class="muted center">Pulse Timer v${VERSION}</p>`;

  const bind = (id, key, after) => {
    const el = $('#' + id);
    if (el) el.addEventListener('change', () => { settings[key] = el.checked; saveSettings(); applySettingsClasses(); after?.(el.checked); });
  };
  bind('sSound', 'sound');
  bind('sCount', 'countdown');
  bind('sHalf', 'halfBeep', on => { if (on) { audio.unlock(); audio.cue('half'); } });
  bind('sClap', 'warnClap');
  bind('sDuck', 'ducking');
  bind('sVib', 'vibration', on => on && vibrate(60));
  bind('sFlash', 'screenFlash', on => on && flash());
  bind('sAwake', 'keepAwake');
  bind('sFull', 'fullColor');
  bind('sPale', 'pale');
  $('#sVoice').addEventListener('change', e => {
    if (!Pro.can('voice')) { e.target.checked = false; $('#sheetSettings').close(); openPro('Le coach vocal fait partie de Pro.'); return; }
    settings.voice = e.target.checked; saveSettings(); renderSettings();
    if (settings.voice) audio.say('Coach vocal activé');
  });
  $('#sVoiceName')?.addEventListener('change', e => { settings.voiceName = e.target.value; saveSettings(); applySettingsClasses(); audio.say('Round 1, go'); });
  $('#sType').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    settings.soundType = b.dataset.v; saveSettings();
    $$('#sType button').forEach(x => x.classList.toggle('on', x === b));
    audio.unlock(); audio.demo(settings.soundType);
  });
  $('#sFmt').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    settings.format = b.dataset.v; saveSettings();
    $$('#sFmt button').forEach(x => x.classList.toggle('on', x === b));
    if (mode !== 'chrono') { renderConfig(); engine?.started ? renderRunning() : renderIdle(); }
  });
  const vol = $('#sVol');
  vol.addEventListener('input', () => { settings.volume = +vol.value; vol.style.setProperty('--v', vol.value * 100 + '%'); applySettingsClasses(); });
  vol.addEventListener('change', () => { saveSettings(); audio.unlock(); audio.cue('count'); });
  $('#sTest').addEventListener('click', () => { audio.unlock(); audio.demo(settings.soundType); });
  $('#btnFs')?.addEventListener('click', () => {
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {});
  });
  $('#btnGoPro')?.addEventListener('click', () => { $('#sheetSettings').close(); openPro(); });
  $('#btnCopyKey')?.addEventListener('click', () => { navigator.clipboard?.writeText(lic.key); toast('Clé copiée'); });
  $('#btnInstall')?.addEventListener('click', async () => {
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null; renderSettings();
  });
}

/* =========================================================
   Programmes (presets)
   ========================================================= */
function describe(m, c) {
  if (m === 'tabata') return `${fmt(c.work, 'm:ss')} / ${fmt(c.rest, 'm:ss')} × ${c.rounds}${c.cycles > 1 ? ` × ${c.cycles} cycles` : ''} · ${fmt(totalOf(buildTabata(c)))}`;
  if (m === 'rounds') return `${c.rounds} × ${fmt(c.work, 'm:ss')} · repos ${fmt(c.rest, 'm:ss')} · ${fmt(totalOf(buildRounds(c)))}`;
  if (m === 'sequence') return `${c.steps.length} étapes × ${c.repeats} · ${fmt(totalOf(buildSequence(c)))}`;
  return '';
}

function renderPresets() {
  const canSave = mode !== 'chrono';
  const limitReached = !Pro.can('unlimitedPresets') && presets.length >= Pro.FREE_PRESET_LIMIT;
  const item = (p, i, mine) => `
    <div class="preset">
      <button type="button" class="preset-main" data-load="${mine ? 'p' : 's'}${i}">
        <span class="preset-n"><span class="tag">${MODE_TITLES[p.mode]}</span>${esc(p.name)}</span>
        <span class="preset-d">${describe(p.mode, p.cfg)}</span>
      </button>
      ${mine ? `<button type="button" class="icon-btn sm" data-del="${i}" aria-label="Supprimer"><svg><use href="#i-trash"/></svg></button>` : ''}
    </div>`;

  $('#presetsBody').innerHTML = `
    ${canSave ? `
    <div class="group">
      <span class="group-t">Enregistrer le réglage actuel</span>
      <div class="save-row">
        <input class="text-input" id="presetName" placeholder="Nom (ex. Sac de frappe)" maxlength="40">
        <button type="button" class="btn btn-primary" id="btnSavePreset">${limitReached ? '<svg><use href="#i-lock"/></svg>' : ''}Sauver</button>
      </div>
      ${!Pro.isPro() ? `<p class="muted">${presets.length}/${Pro.FREE_PRESET_LIMIT} programmes en version gratuite.</p>` : ''}
    </div>` : ''}
    <div class="group">
      <span class="group-t">Mes programmes</span>
      <div class="rows">${presets.length ? presets.map((p, i) => item(p, i, true)).join('') : '<div class="row"><span class="row-d">Aucun programme enregistré.</span></div>'}</div>
    </div>
    <div class="group">
      <span class="group-t">Suggestions</span>
      <div class="rows">${SUGGESTIONS.map((p, i) => item(p, i, false)).join('')}</div>
    </div>`;

}

function onPresetsClick(e) {
  if (e.target.closest('#btnSavePreset')) {
    if (!Pro.can('unlimitedPresets') && presets.length >= Pro.FREE_PRESET_LIMIT) {
      $('#sheetPresets').close(); openPro('Programmes illimités avec Pro.'); return;
    }
    const name = $('#presetName').value.trim() || `${MODE_TITLES[mode]} ${presets.length + 1}`;
    presets.unshift({ name, mode, cfg: structuredClone(cfg[mode]) });
    store.set('presets', presets);
    toast('Programme enregistré');
    renderPresets();
    return;
  }
  {
    const load = e.target.closest('[data-load]');
    const del = e.target.closest('[data-del]');
    if (del) {
      presets.splice(+del.dataset.del, 1);
      store.set('presets', presets);
      renderPresets();
    } else if (load) {
      const k = load.dataset.load;
      const p = k[0] === 'p' ? presets[+k.slice(1)] : SUGGESTIONS[+k.slice(1)];
      if (p.mode === 'sequence' && !Pro.can('sequence')) { $('#sheetPresets').close(); openPro(); return; }
      cfg[p.mode] = structuredClone(p.cfg); saveCfg();
      $('#sheetPresets').close();
      switchMode(p.mode, { force: true });
      toast(`« ${p.name} » chargé`);
    }
  }
}

/* =========================================================
   Pro / Stripe
   ========================================================= */
async function openPro(reason) {
  const body = $('#proBody');
  const lic = Pro.license();
  const perk = (t, d) => `<li><svg><use href="#i-star"/></svg><div><b>${t}</b><span>${d}</span></div></li>`;
  body.innerHTML = `
    ${reason ? `<p class="muted" style="color:var(--c-prepare)">${esc(reason)}</p>` : ''}
    ${Pro.isPro() ? `
      <p class="muted">Merci ! Pulse Pro est actif sur cet appareil. Garde ta clé pour l'activer sur tes autres appareils.</p>
      <div class="license-box">${esc(lic.key)}</div>
      <button type="button" class="btn btn-ghost btn-block" id="btnSignOut">Retirer la licence de cet appareil</button>
    ` : `
      <ul class="perks">
        ${perk('Séquences personnalisées', 'Enchaîne tes propres exercices nommés')}
        ${perk('Coach vocal', 'Annonce les phases, rounds et alertes')}
        ${perk('Programmes illimités', 'Sauvegarde toutes tes séances')}
        ${perk('Tous tes appareils', 'Une clé pour téléphone, tablette et ordinateur')}
      </ul>
      <div class="plans" id="plans"><p class="muted center">Chargement des offres…</p></div>
      <button type="button" class="btn btn-primary btn-block" id="btnBuy" disabled>Continuer</button>
      <p class="muted center">Paiement sécurisé par Stripe. Carte, Apple Pay, Google Pay.</p>
      <div class="group">
        <span class="group-t">Déjà acheté ?</span>
        <div class="save-row">
          <input class="text-input" id="licKey" placeholder="PULSE-XXXX-XXXX-XXXX" autocapitalize="characters" spellcheck="false">
          <button type="button" class="btn" id="btnActivate">Activer</button>
        </div>
      </div>
    `}`;
  $('#sheetPro').showModal();

  if (Pro.isPro()) {
    $('#btnSignOut').onclick = () => { if (confirm('Retirer la licence de cet appareil ?')) { Pro.signOut(); $('#sheetPro').close(); toast('Licence retirée'); } };
    return;
  }

  $('#btnActivate').onclick = async () => {
    const key = $('#licKey').value;
    if (!key.trim()) return;
    try { await Pro.activate(key); $('#sheetPro').close(); toast('Pulse Pro activé ✨'); }
    catch (e) { toast(navigator.onLine ? e.message : 'Connexion requise pour activer'); }
  };

  let selected = null;
  try {
    const conf = await Pro.getConfig();
    if (!conf.stripeEnabled) throw new Error('Paiement non configuré sur le serveur');
    const fmtPrice = (a, cur) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: cur.toUpperCase() }).format(a / 100);
    selected = conf.plans.find(p => p.highlight)?.id || conf.plans[0]?.id;
    $('#plans').innerHTML = conf.plans.map(p => `
      <button type="button" class="plan ${p.id === selected ? 'on' : ''}" data-plan="${p.id}">
        ${p.highlight ? '<span class="plan-flag">Meilleur choix</span>' : ''}
        <span class="plan-n">${esc(p.label)}</span>
        <span class="plan-d">${esc(p.description || '')}</span>
        <span class="plan-p">${fmtPrice(p.amount, conf.currency)}<small>${p.interval ? '/ ' + ({ month: 'mois', year: 'an' }[p.interval] || p.interval) : 'une fois'}</small></span>
      </button>`).join('');
    $('#btnBuy').disabled = false;
    $('#plans').onclick = e => {
      const b = e.target.closest('[data-plan]'); if (!b) return;
      selected = b.dataset.plan;
      $$('#plans .plan').forEach(x => x.classList.toggle('on', x === b));
    };
  } catch (e) {
    $('#plans').innerHTML = `<p class="muted center">${navigator.onLine ? esc(e.message) : 'Connexion requise pour acheter.'}</p>`;
  }
  $('#btnBuy').onclick = async () => {
    $('#btnBuy').disabled = true; $('#btnBuy').textContent = 'Redirection…';
    try { await Pro.checkout(selected); }
    catch (e) { toast(e.message); $('#btnBuy').disabled = false; $('#btnBuy').textContent = 'Continuer'; }
  };
}

/* =========================================================
   Événements
   ========================================================= */
function bindEvents() {
  $('#btnPlay').addEventListener('click', togglePlay);
  $('#btnReset').addEventListener('click', () => {
    if (engine?.running && !confirm('Réinitialiser la minuterie ?')) return;
    resetTimer();
  });
  $('#btnSkip').addEventListener('click', () => {
    if (!engine || engine.finished) return;
    audio.unlock();
    const wasIdle = !engine.started;
    engine.skip();
    if (wasIdle) { setState('paused'); renderSegmentInfo(engine.seg); }
    renderRunning();
  });

  $('#btnChronoPlay').addEventListener('click', chronoToggle);
  $('#btnLap').addEventListener('click', chronoLap);
  $('#btnChronoReset').addEventListener('click', chronoReset);

  $('#tabbar').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (b) switchMode(b.dataset.tab);
  });

  $('#btnSettings').addEventListener('click', () => { renderSettings(); $('#sheetSettings').showModal(); });
  $('#btnPresets').addEventListener('click', () => { renderPresets(); $('#sheetPresets').showModal(); });
  $('#presetsBody').addEventListener('click', onPresetsClick);

  // Cartes de configuration
  $('#config').addEventListener('click', e => {
    const card = e.target.closest('.card');
    if (card) {
      const f = FIELDS[mode].find(x => x.k === card.dataset.k);
      openEditor({
        title: f.label, type: f.type, value: cfg[mode][f.k], min: f.min ?? 0, max: f.max,
        onSave: v => { cfg[mode][f.k] = v; saveCfg(); renderConfig(); resetTimer(); },
      });
      return;
    }
    // Séquence
    const add = e.target.closest('[data-add]');
    if (add) {
      const ph = add.dataset.add;
      cfg.sequence.steps.push({ name: ph === 'work' ? 'Exercice' : 'Repos', dur: ph === 'work' ? 40 : 20, phase: ph });
      saveCfg(); renderConfig(); resetTimer();
      const seq = $('#seq'); seq.scrollTop = seq.scrollHeight;
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act || act.dataset.act === 'name') return;
    const i = +act.closest('.seq-row').dataset.i;
    const steps = cfg.sequence.steps;
    if (act.dataset.act === 'phase') steps[i].phase = steps[i].phase === 'work' ? 'rest' : 'work';
    if (act.dataset.act === 'del') { if (steps.length <= 1) { toast('Garde au moins une étape'); return; } steps.splice(i, 1); }
    if (act.dataset.act === 'up' && i > 0) [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
    if (act.dataset.act === 'dur') {
      openEditor({ title: steps[i].name, type: 'time', value: steps[i].dur, min: 1,
        onSave: v => { steps[i].dur = v; saveCfg(); renderConfig(); resetTimer(); } });
      return;
    }
    saveCfg(); renderConfig(); resetTimer();
  });
  $('#config').addEventListener('change', e => {
    if (e.target.dataset.act !== 'name') return;
    const i = +e.target.closest('.seq-row').dataset.i;
    cfg.sequence.steps[i].name = e.target.value.trim() || 'Étape';
    saveCfg(); resetTimer();
  });

  // Clavier (ordinateur) : espace = play/pause, R = reset, → = suivant, L = tour
  document.addEventListener('keydown', e => {
    if (e.target.closest('input, select, textarea, dialog[open]')) return;
    if (e.code === 'Space') { e.preventDefault(); mode === 'chrono' ? chronoToggle() : togglePlay(); }
    else if (e.key === 'r' || e.key === 'R') { mode === 'chrono' ? (!sw.running && chronoReset()) : resetTimer(); }
    else if (e.key === 'ArrowRight' && mode !== 'chrono') $('#btnSkip').click();
    else if ((e.key === 'l' || e.key === 'L') && mode === 'chrono') chronoLap();
  });

  // Fermer une sheet en touchant le fond
  $$('dialog.sheet').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { if (mode === 'chrono') persistChrono(); return; }
    if (engine?.running) { engine.tick(); keepAwake(true); loop(); }
    if (sw.running) { keepAwake(true); renderChrono(); }
  });
  window.addEventListener('pagehide', () => persistChrono());

  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
  if ('speechSynthesis' in window) speechSynthesis.addEventListener?.('voiceschanged', () => {
    if ($('#sheetSettings').open) renderSettings();
  });
}

/* =========================================================
   Démarrage
   ========================================================= */
async function init() {
  applySettingsClasses();
  restoreChrono();
  const qMode = new URLSearchParams(location.search).get('mode');
  if (MODE_TITLES[qMode] && Pro.can(qMode)) { mode = qMode; history.replaceState(null, '', location.pathname); }
  bindEvents();
  switchMode(mode, { force: true });
  if (sw.ms && mode === 'chrono') renderChrono();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  try {
    const r = await Pro.handleReturn();
    if (r?.cancelled) toast('Paiement annulé');
    else if (r?.key) { toast('Merci ! Pulse Pro est activé ✨', 3500); openPro(); }
  } catch (e) { toast('Vérification du paiement impossible : ' + e.message, 4000); }
  Pro.refresh();
}

init();

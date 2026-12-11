// "Waves in a tube": slow-motion Kelly–Lochbaum simulation of a single sinusoid,
// showing travelling waves, echoes, resonance, standing waves and formants.
import { findPeaks, linspace } from './analytic.js';
import { resampleProfile, clamp, C } from './dsp.js';
import { areaProfile, ART_DEFAULT, PHONEMES } from './articulation.js';

const $ = (s) => document.querySelector(s);
const N = 160, LCM = 17.5, DX = LCM / N, TAU = DX / C;      // one tick = time to cross one section
const FMAX = 4000;
const FREQS = linspace(20, FMAX, 800);

// ── state ────────────────────────────────────────────────────────────────
const S = {
  scene: 0, playing: true, speed: 2, f: 1000, left: 'absorb', right: 'absorb', shape: 'uniform',
  cpos: 0.6, carea: 0.4, loss: 0.001, comp: true, env: false, source: 'burst', chart: 'strip',
  sweep: false, autoFire: true,
};
const refl = (end) => (end === 'closed' ? 1 : end === 'open' ? -1 : 0);

// ── the tube ─────────────────────────────────────────────────────────────
const T = {
  R: new Float64Array(N), L: new Float64Array(N), R2: new Float64Array(N), L2: new Float64Array(N),
  A: new Float64Array(N).fill(4), r: new Float64Array(N), env: new Float64Array(N), envR0: 0,
  phase: 0, ticks: 0, sineTicks: 0, burstT: -1, simTime: 0,
};
function setAreas(A) {
  T.A.set(A);
  for (let j = 1; j < N; j++) T.r[j] = (T.A[j - 1] - T.A[j]) / (T.A[j - 1] + T.A[j]);
}
function resetTube() {
  for (const k of ['R', 'L', 'R2', 'L2', 'env']) T[k].fill(0);
  T.envR0 = 0; T.phase = 0; T.ticks = 0; T.sineTicks = 0; T.burstT = -1; T.simTime = 0;
  strip.length = 0;
}
function source() {
  if (S.source === 'sine') {
    T.phase += 2 * Math.PI * S.f * TAU; if (T.phase > 2 * Math.PI) T.phase -= 2 * Math.PI;
    const ramp = Math.min(1, T.sineTicks++ * TAU * S.f);              // one period fade-in
    return ramp * Math.sin(T.phase);
  }
  if (S.source === 'burst' && T.burstT >= 0) {
    const t = T.burstT++ * TAU, D = 2 / S.f;                          // two cycles, Hann window
    if (t > D) { T.burstT = -1; return 0; }
    return 0.5 * (1 - Math.cos((2 * Math.PI * t) / D)) * Math.sin(2 * Math.PI * S.f * t);
  }
  return 0;
}
function tick() {
  const { R, L, R2, L2, r, env } = T, g = 1 - S.loss, rl = refl(S.left), rr = refl(S.right);
  const s = source();
  R2[0] = g * (s + rl * L[0]);
  for (let j = 1; j < N; j++) { const a = R[j - 1], b = L[j], w = r[j] * (a - b); R2[j] = g * (a + w); L2[j - 1] = g * (b + w); }
  L2[N - 1] = g * rr * R[N - 1];
  T.R = R2; T.R2 = R; T.L = L2; T.L2 = L;
  const dec = Math.exp((-S.f * TAU) / 1.25);                          // envelope holds ~1 period
  for (let i = 0; i < N; i++) { const p = Math.abs(T.R[i] + T.L[i]); env[i] = p > env[i] * dec ? p : env[i] * dec; }
  const a0 = Math.abs(T.R[0]) / g; T.envR0 = a0 > T.envR0 * dec ? a0 : T.envR0 * dec;
  T.ticks++; T.simTime += TAU;
  if (S.sweep) { S.f += (3920 / 1.2) * TAU; if (S.f >= FMAX) { S.f = FMAX; S.sweep = false; refreshControls(); } }
}

// ── theory: |p⁺ at the source / source| from the Schur recursion (theory §7.3) ──
let theory = null, peaks = [];
function computeTheory() {
  const g2 = (1 - S.loss) ** 2, rl = refl(S.left), rr = refl(S.right), out = new Float64Array(FREQS.length);
  for (let q = 0; q < FREQS.length; q++) {
    const th = 2 * Math.PI * FREQS[q] * TAU, zr = Math.cos(2 * th), zi = -Math.sin(2 * th);    // z⁻²
    let gr = rr * g2 * zr, gi = rr * g2 * zi;                                               // Γ_N
    for (let k = N - 2; k >= 0; k--) {
      const p = (T.A[k] - T.A[k + 1]) / (T.A[k] + T.A[k + 1]);
      const nr = p + gr, ni = gi, dr = 1 + p * gr, di = p * gi, dd = dr * dr + di * di;
      const qr = (nr * dr + ni * di) / dd, qi = (ni * dr - nr * di) / dd;
      gr = g2 * (zr * qr - zi * qi); gi = g2 * (zr * qi + zi * qr);
    }
    out[q] = 1 / Math.hypot(1 - rl * gr, -rl * gi);
  }
  theory = out;
  peaks = findPeaks(FREQS, out, 50, FMAX, 6, 60);
  buildModeButtons();
}

// ── shapes ───────────────────────────────────────────────────────────────
const SHAPES = {
  'uniform': () => new Float64Array(N).fill(4),
  'narrow → wide (step)': () => Float64Array.from({ length: N }, (_, i) => (i < N / 2 ? 1 : 6)),
  'wide → narrow (step)': () => Float64Array.from({ length: N }, (_, i) => (i < N / 2 ? 6 : 1)),
  'horn (gradual widening)': () => Float64Array.from({ length: N }, (_, i) => Math.exp(Math.log(1) + (i / (N - 1)) * Math.log(10))),
  'one constriction': () => Float64Array.from({ length: N }, (_, i) => { const x = (i + 0.5) / N, w = Math.exp(-0.5 * ((x - S.cpos) / 0.06) ** 2); return 4 * Math.pow(S.carea / 4, w); }),
  'vowel /a/': () => resampleProfile(areaProfile({ ...ART_DEFAULT, ...PHONEMES.a }), N),
  'vowel /i/': () => resampleProfile(areaProfile({ ...ART_DEFAULT, ...PHONEMES.i }), N),
  'vowel /u/': () => resampleProfile(areaProfile({ ...ART_DEFAULT, ...PHONEMES.u }), N),
};
for (const name of Object.keys(SHAPES)) { const o = document.createElement('option'); o.value = o.textContent = name; $('#shape').appendChild(o); }
function rebuildShape() { setAreas(SHAPES[S.shape]()); computeTheory(); }

// ── scenes ───────────────────────────────────────────────────────────────
const SCENES = [
  {
    title: 'A sinusoid travels',
    set: { source: 'burst', autoFire: true, f: 1000, left: 'absorb', right: 'absorb', shape: 'uniform', comp: true, env: false, chart: 'strip', sweep: false, speed: 2 },
    html: `<h3>1 · A sinusoid travels</h3>
      <p>Sound in the tube is a small pressure disturbance moving at <b>c ≈ 350 m/s</b>. A short burst of a sinusoid (two cycles of 1000 Hz) enters at the left and runs to the right.</p>
      <p>Both ends are <b>absorbing</b>: nothing comes back. The wave crosses the 17.5 cm tube in 0.5 ms and leaves — shown here slowed down thousands of times.</p>
      <p>The tube is cut into 160 thin slices; at every step of the simulation the wave moves exactly one slice. That is the Kelly–Lochbaum idea in one sentence.</p>
      <div class="try">Try: change the frequency, then <i>send a burst</i>. Higher frequency → shorter wavelength λ = c/f (ruler under the tube). At 1000 Hz, λ = 35 cm: twice the tube.</div>`,
  },
  {
    title: 'Echo at an open end',
    set: { source: 'burst', autoFire: true, f: 1000, left: 'absorb', right: 'open', shape: 'uniform', comp: true, env: false, chart: 'strip', sweep: false, speed: 2 },
    html: `<h3>2 · Echo at an open end</h3>
      <p>At the <b>open</b> end (the lips) the pressure must stay at the outside value: p ≈ 0. The only way the wave can satisfy that is to send back an echo with the <b>opposite sign</b>: reflection coefficient r = −1. The blue wave goes out, the orange echo comes back upside-down.</p>
      <p>At a <b>closed</b> end the air cannot move, and the echo comes back with the <b>same sign</b>: r = +1, and the pressure at the wall doubles for a moment.</p>
      <div class="try">Try: switch the right end between open, closed and absorbing. Watch the white curve (what a microphone would measure) at the end of the tube.</div>`,
  },
  {
    title: 'Echo at a change of width',
    set: { source: 'burst', autoFire: true, f: 1000, left: 'absorb', right: 'absorb', shape: 'narrow → wide (step)', comp: true, env: false, chart: 'strip', sweep: false, speed: 2 },
    html: `<h3>3 · Echo at a change of width</h3>
      <p>Any change of cross-section reflects <i>part</i> of the wave. With areas A₁ before and A₂ after, the reflection coefficient is</p>
      <p style="text-align:center;font-family:ui-monospace,monospace;color:var(--warm)">r = (A₁ − A₂) / (A₁ + A₂)</p>
      <p>Here the tube widens from 1 to 6 cm²: r = −0.71. A large inverted echo returns, and only 1 + r = 0.29 of the pressure goes on — but in a tube six times wider, which carries the rest of the energy (energy ∝ A·p²).</p>
      <p>A vocal tract is a sequence of such small changes; every one of them sends a little echo back. Formants are what these echoes add up to.</p>
      <div class="try">Try: <i>wide → narrow</i> (the echo keeps its sign), and the <i>horn</i>: a gradual widening gives many tiny echoes instead of one.</div>`,
  },
  {
    title: 'Echoes that line up: resonance',
    set: { source: 'sine', f: 500, atPeak: 0, left: 'closed', right: 'open', shape: 'uniform', comp: true, env: false, chart: 'strip', sweep: false, speed: 2, loss: 0.001 },
    html: `<h3>4 · Echoes that line up: resonance</h3>
      <p>Now the source never stops, the left end is <b>closed</b> (like the glottis) and the right end <b>open</b> (like the lips). Every wave that goes out comes back: flipped at the lips, unchanged at the glottis, after a round trip of 2L/c = 1 ms.</p>
      <p>If the echo arrives <b>in step</b> with what the source is producing, each round trip adds to the previous one and the amplitude grows (chart below) until the losses balance it: <b>resonance</b>. The condition is that a round trip, plus the one flip, equals a whole number of periods:</p>
      <p style="text-align:center;font-family:ui-monospace,monospace;color:var(--warm)">f = (2k − 1)·c / 4L = 500, 1500, 2500 … Hz</p>
      <div class="try">Try: <i>between F1–F2</i> (1000 Hz): echoes arrive out of step, cancel, and the amplitude stays small and beats. Then back to <i>F1</i>.</div>`,
  },
  {
    title: 'Standing waves',
    set: { source: 'sine', f: 500, atPeak: 0, left: 'closed', right: 'open', shape: 'uniform', comp: true, env: true, chart: 'strip', sweep: false, speed: 2, loss: 0.001 },
    html: `<h3>5 · Standing waves</h3>
      <p>At resonance the right-going and left-going waves have the same size and run through each other. Their sum no longer travels: it <b>stands</b>, swelling and shrinking in place. The grey <b>envelope</b> is the largest |p| over a period.</p>
      <p>Points where the envelope is zero are <b>nodes</b>; where it is largest, <b>antinodes</b>. A closed end is always a pressure antinode, an open end always a node. So:</p>
      <p>F1: a quarter wavelength fits in the tube. F2: three quarters. F3: five quarters.</p>
      <div class="try">Try: F1, F2, F3. Switch off <i>components</i> to see only the standing pattern, or switch off <i>envelope</i> to watch the white curve breathe.</div>`,
  },
  {
    title: 'The resonance curve',
    set: { source: 'sine', f: 80, left: 'closed', right: 'open', shape: 'uniform', comp: false, env: true, chart: 'response', sweep: true, speed: 160, loss: 0.001 },
    html: `<h3>6 · The resonance curve</h3>
      <p>The frequency now sweeps slowly from 80 Hz to 4 kHz, and for each frequency we record how large the wave leaving the source becomes. The result is the <b>frequency response</b> of the tube.</p>
      <p>The white dots are measured in the simulation; the orange curve is the theory (the reflectance recursion of §7.3 of the theory page). Its peaks are the resonances — in speech they are called <b>formants</b>: F1, F2, F3…</p>
      <p>The width of a peak is set by the losses: the more energy lost per round trip, the lower and wider the peak (the formant <i>bandwidth</i>).</p>
      <div class="try">Try: raise the loss and press <i>restart</i>; or change the ends (closed–closed gives a different series: c/2L, 2c/2L, …).</div>`,
  },
  {
    title: 'The shape moves the formants',
    set: { source: 'sine', f: 500, atPeak: 0, left: 'closed', right: 'open', shape: 'one constriction', cpos: 0.85, carea: 0.4, comp: false, env: true, chart: 'response', sweep: false, speed: 3, loss: 0.001 },
    html: `<h3>7 · The shape moves the formants</h3>
      <p>Narrowing the tube somewhere changes every resonance, but not in the same direction. The rule (theory §13):</p>
      <p>· a constriction where the <b>pressure envelope is large</b> (antinode) <b>raises</b> that formant;<br>· a constriction where it is <b>small</b> (node, where the air moves most) <b>lowers</b> it.</p>
      <p>A constriction near the lips lowers all formants (lip rounding, /u/); near the glottis it raises all of them. In the middle, F1 and F2 move in opposite directions — which is how the tongue produces different vowels.</p>
      <div class="try">Try: move the constriction and watch the orange curve; press F1/F2/F3 to see each standing wave in the new shape; try the vowel shapes /a/, /i/, /u/.</div>`,
  },
];
for (const [i, sc] of SCENES.entries()) {
  const b = document.createElement('button'); b.textContent = i + 1; b.title = sc.title;
  b.addEventListener('click', () => applyScene(i)); $('#scenes').appendChild(b);
}
$('#prev').addEventListener('click', () => applyScene(Math.max(0, S.scene - 1)));
$('#next').addEventListener('click', () => applyScene(Math.min(SCENES.length - 1, S.scene + 1)));

function applyScene(i) {
  S.scene = i;
  Object.assign(S, { cpos: 0.6, carea: 0.4, loss: 0.001, atPeak: null }, SCENES[i].set);
  [...$('#scenes').children].forEach((b, k) => b.classList.toggle('on', k === i));
  $('#story').innerHTML = SCENES[i].html;
  resetTube(); clearMeasured(); rebuildShape();
  if (S.atPeak !== null && peaks[S.atPeak]) S.f = peaks[S.atPeak];
  refreshControls();
  if (S.source === 'burst') fire();
}

// ── controls ─────────────────────────────────────────────────────────────
const logMap = (min, max) => ({ to: (v) => Math.log(v / min) / Math.log(max / min) * 1000, from: (t) => min * Math.pow(max / min, t / 1000) });
const SPD = logMap(0.25, 400), FRQ = logMap(80, FMAX), CAR = logMap(0.1, 4), LOS = logMap(0.0002, 0.02);
function refreshControls() {
  $('#speed').value = SPD.to(S.speed); $('#speedOut').textContent = S.speed < 1 ? S.speed.toFixed(2) : S.speed.toFixed(S.speed < 10 ? 1 : 0);
  $('#freq').value = FRQ.to(S.f); $('#freqOut').textContent = `${Math.round(S.f)} Hz`;
  $('#left').value = S.left; $('#right').value = S.right; $('#shape').value = S.shape;
  $('#cpos').value = S.cpos * 1000; $('#cposOut').textContent = `${Math.round(S.cpos * 100)} %`;
  $('#carea').value = CAR.to(S.carea); $('#careaOut').textContent = `${S.carea.toFixed(2)} cm²`;
  $('#loss').value = LOS.to(Math.max(S.loss, 0.0002)); $('#lossOut').textContent = S.loss.toFixed(4);
  $('#comp').classList.toggle('on', S.comp); $('#env').classList.toggle('on', S.env);
  $('#play').textContent = S.playing ? '❚❚ pause' : '▶ play';
  $('#fire').classList.toggle('hidden', S.source !== 'burst');
  $('#modeRow').classList.toggle('hidden', S.source !== 'sine');
  $('#constrRows').classList.toggle('hidden', S.shape !== 'one constriction');
}
function buildModeButtons() {
  const row = $('#modeRow'); row.innerHTML = '';
  const add = (label, f) => { const b = document.createElement('button'); b.textContent = label; b.addEventListener('click', () => { S.f = f; S.sweep = false; refreshControls(); }); row.appendChild(b); };
  peaks.slice(0, 4).forEach((f, i) => add(`F${i + 1} ${Math.round(f)}`, f));
  if (peaks.length > 1) add('between F1–F2', (peaks[0] + peaks[1]) / 2);
  const sw = document.createElement('button'); sw.textContent = 'sweep 80 Hz → 4 kHz';
  sw.addEventListener('click', () => { S.sweep = true; S.f = 80; S.chart = 'response'; S.speed = Math.max(S.speed, 160); clearMeasured(); refreshControls(); });
  row.appendChild(sw);
}
$('#speed').addEventListener('input', (e) => { S.speed = SPD.from(+e.target.value); refreshControls(); });
$('#freq').addEventListener('input', (e) => { S.f = FRQ.from(+e.target.value); S.sweep = false; refreshControls(); });
$('#left').addEventListener('change', (e) => { S.left = e.target.value; computeTheory(); clearMeasured(); });
$('#right').addEventListener('change', (e) => { S.right = e.target.value; computeTheory(); clearMeasured(); });
$('#shape').addEventListener('change', (e) => { S.shape = e.target.value; rebuildShape(); clearMeasured(); refreshControls(); });
$('#cpos').addEventListener('input', (e) => { S.cpos = +e.target.value / 1000; rebuildShape(); refreshControls(); });
$('#carea').addEventListener('input', (e) => { S.carea = CAR.from(+e.target.value); rebuildShape(); refreshControls(); });
$('#loss').addEventListener('input', (e) => { S.loss = LOS.from(+e.target.value); computeTheory(); refreshControls(); });
$('#comp').addEventListener('click', () => { S.comp = !S.comp; refreshControls(); });
$('#env').addEventListener('click', () => { S.env = !S.env; refreshControls(); });
$('#play').addEventListener('click', () => { S.playing = !S.playing; refreshControls(); });
$('#restart').addEventListener('click', () => applyScene(S.scene));
$('#fire').addEventListener('click', fire);
function fire() { T.burstT = 0; quiet = 0; }

// ── measurement buffers ──────────────────────────────────────────────────
const strip = [];
const MBINS = 400, measured = new Float64Array(MBINS);
function clearMeasured() { measured.fill(0); }

// ── drawing ──────────────────────────────────────────────────────────────
function fit(cv) {
  const d = devicePixelRatio || 1, w = Math.round(cv.clientWidth * d), h = Math.round(cv.clientHeight * d);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return [cv.getContext('2d'), d];
}
const warmCool = (v) => { const a = Math.min(1, Math.abs(v)); return v >= 0 ? `rgba(255,${Math.round(150 - 30 * a)},${Math.round(70 - 20 * a)},${0.12 + 0.75 * a})` : `rgba(70,${Math.round(160 + 10 * a)},255,${0.12 + 0.75 * a})`; };
let scaleMax = 1;

function drawEnd(c, x, side, kind, cy, r, d) {
  const dir = side === 'left' ? -1 : 1;
  if (kind === 'closed') { c.fillStyle = '#e6edf3'; c.fillRect(x - (side === 'left' ? 6 * d : 0), cy - r - 6 * d, 6 * d, 2 * r + 12 * d); }
  else if (kind === 'open') {
    c.strokeStyle = '#8b98a8'; c.lineWidth = 1.5 * d; c.beginPath();
    c.moveTo(x, cy - r); c.quadraticCurveTo(x + dir * 10 * d, cy - r, x + dir * 16 * d, cy - r - 12 * d);
    c.moveTo(x, cy + r); c.quadraticCurveTo(x + dir * 10 * d, cy + r, x + dir * 16 * d, cy + r + 12 * d); c.stroke();
  } else {
    for (let k = 0; k < 6; k++) { c.fillStyle = `rgba(139,152,168,${0.25 - k * 0.04})`; c.fillRect(side === 'left' ? x - (k + 1) * 5 * d : x + k * 5 * d, cy - r, 5 * d, 2 * r); }
  }
  c.fillStyle = '#8b98a8'; c.font = `${11 * d}px system-ui`; c.textAlign = side === 'left' ? 'start' : 'end';
  const label = { closed: 'closed  r = +1', open: 'open  r = −1', absorb: 'absorbing  r = 0' }[kind];
  c.fillText(label, side === 'left' ? x : x, cy + r + 26 * d);
  c.textAlign = 'start';
}

function drawTube() {
  const [c, d] = fit($('#tube')), W = c.canvas.width, H = c.canvas.height;
  c.clearRect(0, 0, W, H);
  const x0 = 70 * d, x1 = W - 70 * d, cw = (x1 - x0) / N, cy = Math.max(80 * d, H * 0.22), s = Math.min(34 * d * Math.max(1, H / (350 * d)), 48 * d);
  const p = new Float64Array(N); let maxAbs = 0, envMax = 0;
  for (let i = 0; i < N; i++) { p[i] = T.R[i] + T.L[i]; maxAbs = Math.max(maxAbs, Math.abs(p[i]), Math.abs(T.R[i]), Math.abs(T.L[i])); envMax = Math.max(envMax, T.env[i]); }
  const target = Math.max(1, maxAbs, S.env ? envMax : 0);
  scaleMax = target > scaleMax ? target : scaleMax + (target - scaleMax) * 0.01;

  // tube body coloured by pressure
  for (let i = 0; i < N; i++) {
    const r = Math.sqrt(T.A[i] / Math.PI) * s;
    c.fillStyle = warmCool(p[i] / scaleMax * 1.5); c.fillRect(x0 + i * cw, cy - r, cw + 0.6, 2 * r);
  }
  c.strokeStyle = '#c9d1d9'; c.lineWidth = 1.6 * d;
  for (const sg of [-1, 1]) { c.beginPath(); for (let i = 0; i < N; i++) { const r = Math.sqrt(T.A[i] / Math.PI) * s, y = cy + sg * r; if (i) c.lineTo(x0 + i * cw, y); else c.moveTo(x0, y); c.lineTo(x0 + (i + 1) * cw, y); } c.stroke(); }
  const r0 = Math.sqrt(T.A[0] / Math.PI) * s, rN = Math.sqrt(T.A[N - 1] / Math.PI) * s;
  drawEnd(c, x0, 'left', S.left, cy, r0, d); drawEnd(c, x1, 'right', S.right, cy, rN, d);
  // source glyph
  c.strokeStyle = '#58a6ff'; c.lineWidth = 2 * d; c.beginPath();
  for (let k = 0; k <= 30; k++) { const x = x0 - 58 * d + k * d * 1.2, y = cy - 26 * d - Math.sin((k / 30) * 4 * Math.PI) * 6 * d; k ? c.lineTo(x, y) : c.moveTo(x, y); }
  c.stroke(); c.fillStyle = '#58a6ff'; c.font = `${11 * d}px system-ui`; c.fillText('source', x0 - 60 * d, cy - 4 * d);
  // biggest junction reflection label
  let jm = 0, rm = 0; for (let j = 1; j < N; j++) if (Math.abs(T.r[j]) > Math.abs(rm)) { rm = T.r[j]; jm = j; }
  if (Math.abs(rm) > 0.2) { c.fillStyle = '#56d364'; c.textAlign = 'center'; c.font = `${12 * d}px system-ui`; c.fillText(`r = ${rm.toFixed(2)}`, x0 + jm * cw, 18 * d); c.textAlign = 'start'; }

  // wave panel
  const yc = H * 0.67, amp = (H * 0.2) / scaleMax, X = (i) => x0 + (i + 0.5) * cw;
  c.strokeStyle = '#2a313c'; c.lineWidth = d; c.beginPath(); c.moveTo(x0, yc); c.lineTo(x1, yc); c.stroke();
  c.fillStyle = '#5c6773'; c.font = `${10 * d}px system-ui`; c.fillText('pressure along the tube', x0, yc - H * 0.215);
  c.textAlign = 'end'; c.fillText(`scale ×${(1 / scaleMax).toFixed(scaleMax > 10 ? 3 : 2)}`, x1, yc - H * 0.215); c.textAlign = 'start';
  if (S.env) {
    c.beginPath(); for (let i = 0; i < N; i++) c.lineTo(X(i), yc - T.env[i] * amp); for (let i = N - 1; i >= 0; i--) c.lineTo(X(i), yc + T.env[i] * amp);
    c.closePath(); c.fillStyle = 'rgba(80,92,110,.45)'; c.fill();
  }
  const curve = (arr, col, w) => { c.beginPath(); for (let i = 0; i < N; i++) { const y = yc - arr[i] * amp; i ? c.lineTo(X(i), y) : c.moveTo(X(i), y); } c.strokeStyle = col; c.lineWidth = w * d; c.stroke(); };
  if (S.comp) { curve(T.R, 'rgba(88,166,255,.95)', 1.6); curve(T.L, 'rgba(255,166,87,.95)', 1.6); }
  curve(p, '#e6edf3', 2.6);

  // wavelength ruler
  const lam = C / S.f, lpx = (lam / LCM) * (x1 - x0), ry = H - 12 * d;
  c.strokeStyle = '#8b98a8'; c.lineWidth = 1.2 * d; c.beginPath(); c.moveTo(x0, ry); c.lineTo(Math.min(x1, x0 + lpx), ry); c.stroke();
  c.beginPath(); c.moveTo(x0, ry - 5 * d); c.lineTo(x0, ry + 5 * d); if (lpx <= x1 - x0) { c.moveTo(x0 + lpx, ry - 5 * d); c.lineTo(x0 + lpx, ry + 5 * d); } c.stroke();
  c.fillStyle = '#8b98a8'; c.font = `${11 * d}px system-ui`;
  c.fillText(`λ = c/f = ${lam.toFixed(1)} cm  (${(lam / LCM).toFixed(2)} × tube length)${lpx > x1 - x0 ? '  →' : ''}`, x0 + 6 * d, ry - 7 * d);
  // header text
  const slow = 1 / (S.speed * 60 * TAU);
  c.fillStyle = '#e6edf3'; c.font = `${13 * d}px ui-monospace,monospace`;
  c.fillText(`f = ${Math.round(S.f)} Hz${S.sweep ? ' (sweeping)' : ''}`, 10 * d, 18 * d);
  c.fillStyle = '#8b98a8'; c.font = `${11 * d}px system-ui`;
  c.fillText(`slowed ≈ ×${slow > 1000 ? Math.round(slow / 100) * 100 : Math.round(slow)}   ·   simulated time ${(T.simTime * 1000).toFixed(2)} ms   ·   L = ${LCM} cm, round trip 2L/c = ${(2 * LCM / C * 1000).toFixed(2)} ms`, 10 * d, 34 * d);
  return maxAbs;
}

function drawChart() {
  const [c, d] = fit($('#chart')), W = c.canvas.width, H = c.canvas.height;
  c.clearRect(0, 0, W, H);
  const pad = 36 * d, y0 = H - 22 * d, y1 = 16 * d;
  c.font = `${10 * d}px system-ui`;
  if (S.chart === 'strip') {
    const mx = Math.max(1.2, ...strip.map((v) => v)) * 1.1, Y = (v) => y0 - (v / mx) * (y0 - y1);
    c.strokeStyle = '#2a313c'; c.lineWidth = d; c.beginPath(); c.moveTo(pad, y0); c.lineTo(W - 8 * d, y0); c.stroke();
    c.setLineDash([4 * d, 4 * d]); c.beginPath(); c.moveTo(pad, Y(1)); c.lineTo(W - 8 * d, Y(1)); c.stroke(); c.setLineDash([]);
    c.fillStyle = '#5c6773'; c.fillText('1 = source', 4 * d, Y(1) + 3 * d);
    c.fillText('largest |p| in the tube, over time →', pad, 11 * d);
    c.beginPath(); strip.forEach((v, i) => { const x = pad + (i / 599) * (W - pad - 8 * d); i ? c.lineTo(x, Y(v)) : c.moveTo(x, Y(v)); });
    c.strokeStyle = '#e6edf3'; c.lineWidth = 2 * d; c.stroke();
    if (strip.length) { c.fillStyle = '#ffa657'; c.fillText(`× ${strip[strip.length - 1].toFixed(1)}`, W - 60 * d, 11 * d); }
    return;
  }
  // response
  const X = (f) => pad + (f / FMAX) * (W - pad - 10 * d);
  const mx = Math.max(...theory) * 1.1, Y = (v) => y0 - (v / mx) * (y0 - y1);
  c.strokeStyle = '#1e252e'; c.lineWidth = d; c.fillStyle = '#5c6773';
  for (let f = 0; f <= FMAX; f += 500) { c.beginPath(); c.moveTo(X(f), y1); c.lineTo(X(f), y0); c.stroke(); c.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, X(f) - 6 * d, H - 6 * d); }
  c.fillText('size of the wave leaving the source, vs frequency', pad, 11 * d);
  c.beginPath(); FREQS.forEach((f, i) => (i ? c.lineTo(X(f), Y(theory[i])) : c.moveTo(X(f), Y(theory[i])))); c.strokeStyle = 'rgba(255,166,87,.9)'; c.lineWidth = 2 * d; c.stroke();
  c.fillStyle = '#e6edf3';
  for (let b = 0; b < MBINS; b++) if (measured[b] > 0) { c.beginPath(); c.arc(X(((b + 0.5) / MBINS) * FMAX), Y(measured[b]), 2 * d, 0, 7); c.fill(); }
  c.fillStyle = '#ffa657'; c.textAlign = 'center';
  peaks.slice(0, 6).forEach((f, i) => c.fillText(`F${i + 1}`, X(f), y1 + 10 * d));
  c.textAlign = 'start';
  c.strokeStyle = '#58a6ff'; c.lineWidth = 1.5 * d; c.beginPath(); c.moveTo(X(S.f), y1); c.lineTo(X(S.f), y0); c.stroke();
}

// ── main loop ────────────────────────────────────────────────────────────
let acc = 0, quiet = 0;
function frame() {
  if (S.playing) {
    acc += S.speed;
    while (acc >= 1) { tick(); acc -= 1; }
    if (S.sweep) { const b = Math.floor((S.f / FMAX) * MBINS); if (b >= 0 && b < MBINS) measured[b] = Math.max(measured[b], T.envR0); $('#freq').value = FRQ.to(S.f); $('#freqOut').textContent = `${Math.round(S.f)} Hz`; }
  }
  const maxAbs = drawTube();
  if (S.playing) {
    let m = 0; for (let i = 0; i < N; i++) m = Math.max(m, T.env[i], Math.abs(T.R[i] + T.L[i]));
    strip.push(m); if (strip.length > 600) strip.shift();
    if (S.source === 'burst' && S.autoFire && T.burstT < 0) { if (maxAbs < 0.01) quiet++; else quiet = 0; if (quiet > 50) fire(); }
  }
  drawChart();
  requestAnimationFrame(frame);
}
applyScene(0);
requestAnimationFrame(frame);

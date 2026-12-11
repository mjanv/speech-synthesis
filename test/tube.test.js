import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TractModel, Voice, internalRate, radiationCoeffs, resampleProfile, glottalShape, glottalFlow, sectionCount, C } from '../src/dsp.js';
import { transfer, findPeaks, linspace } from '../src/analytic.js';
import { areaProfile, ART_DEFAULT, PHONEMES, SRC_DEFAULT, makeSequence } from '../src/articulation.js';
import { spectrum, rms, pitch } from './helpers.js';

const fs = 48000, fi = internalRate(fs);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (tol ${tol})`);

function simPeaks(areas, { damping = 0, rg = 0.9, port = 0, N = 1 << 16 } = {}) {
  const m = new TractModel(fi, 17.5);
  m.setDamping(damping); m.setAreas(resampleProfile(areas, m.n), port);
  const x = new Float64Array(N);
  for (let i = 0; i < N; i++) x[i] = m.step(i === 0 ? 1 : 0, rg, 0);
  const { freqs, mag } = spectrum(x, fi, false);
  return findPeaks(freqs, mag, 150, 5000, 8);
}

test('radiation reflectance: Γ(1) = −1 (open end at DC), stable pole', () => {
  for (const A of [0.05, 1, 4, 10]) {
    const { b0, b1, a1 } = radiationCoeffs(A, fi);
    near((b0 + b1) / (1 + a1), -1, 1e-12, 'DC');
    assert.ok(Math.abs(a1) < 1);
  }
});

test('section count follows Δx = c / fi', () => {
  assert.equal(sectionCount(17.5, 96000), 48);
  near(sectionCount(17.5, 96000) * C / 96000, 17.5, 0.2);
});

test('uniform tube: formants near odd multiples of c/4L (with end correction below)', () => {
  const prof = new Float64Array(64).fill(4);
  const p = findPeaks(linspace(50, 5500, 5000), transfer(resampleProfile(prof, 48), linspace(50, 5500, 5000), { fi, rg: 0.9, nasal: false }), 150, 5500, 3);
  for (let k = 0; k < 3; k++) {
    const ideal = ((2 * k + 1) * C) / (4 * 17.5);
    assert.ok(p[k] < ideal && p[k] > 0.93 * ideal, `F${k + 1}=${p[k]} ideal ${ideal}`);
  }
});

test('KL time-domain impulse response peaks match the chain-matrix analysis (< 0.5 %)', () => {
  const tubes = {
    uniform: new Float64Array(64).fill(4),
    'vowel /a/': areaProfile({ ...ART_DEFAULT, ...PHONEMES.a }),
    'vowel /i/': areaProfile({ ...ART_DEFAULT, ...PHONEMES.i }),
    'fricative-like': areaProfile({ ...ART_DEFAULT, ...PHONEMES.S }),
  };
  for (const [name, prof] of Object.entries(tubes)) {
    const areas = resampleProfile(prof, 48);
    const ff = linspace(50, 5500, 8000);
    const ana = findPeaks(ff, transfer(areas, ff, { fi, damping: 0, rg: 0.9, port: 0 }), 150, 4500, 4);
    const sim = simPeaks(prof, { damping: 0, rg: 0.9 });
    for (let k = 0; k < 4; k++) near(sim[k], ana[k], 0.005 * ana[k] + 2, `${name} F${k + 1}`);
  }
});

test('nasal coupling adds the same extra resonances in simulation and analysis', () => {
  const prof = new Float64Array(64).fill(4);
  const areas = resampleProfile(prof, 48);
  const ff = linspace(50, 5500, 8000);
  const ana = findPeaks(ff, transfer(areas, ff, { fi, damping: 0, rg: 0.9, port: 1.0 }), 100, 4500, 8);
  const sim = simPeaks(prof, { damping: 0, rg: 0.9, port: 1.0 });
  assert.ok(ana.length >= 5);
  for (let k = 0; k < 5; k++) near(sim[k], ana[k], 0.006 * ana[k] + 2, `nasal F${k + 1}`);
});

test('lossless closed-glottis tube conserves energy (no growth, no decay beyond radiation)', () => {
  const m = new TractModel(fi, 17.5);
  m.setDamping(0);
  const A = new Float64Array(m.n).fill(4).map((a, i) => 2 + 3 * Math.sin(i * 0.4) ** 2);
  m.setAreas(A, 0);
  let peak = 0;
  for (let i = 0; i < 200000; i++) { const y = m.step(i === 0 ? 1 : 0, 1, 0); peak = Math.max(peak, Math.abs(y)); }
  assert.ok(Number.isFinite(peak) && peak < 5, `peak ${peak}`);
});

test('model is stable for extreme random area functions', () => {
  const m = new TractModel(fi, 17.5);
  let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let t = 0; t < 20; t++) {
    const A = Float64Array.from({ length: m.n }, () => Math.exp(Math.log(0.02) + rnd() * Math.log(60 / 0.02)));
    m.setAreas(A, rnd() * 3);
    for (let i = 0; i < 5000; i++) {
      const y = m.step(rnd() - 0.5, 0.6 + 0.37 * rnd(), rnd() - 0.5);
      assert.ok(Number.isFinite(y) && Math.abs(y) < 1e3);
    }
  }
});

test('glottal flow is continuous, in [0,1], zero in closed phase', () => {
  for (const T of [0, 0.5, 1]) {
    const { tp, tn } = glottalShape(T);
    let prev = glottalFlow(0, tp, tn);
    for (let i = 1; i <= 2000; i++) {
      const g = glottalFlow(i / 2000, tp, tn);
      assert.ok(g >= 0 && g <= 1 + 1e-12);
      assert.ok(Math.abs(g - prev) < 0.05);
      prev = g;
    }
    assert.equal(glottalFlow(0.999, tp, tn), 0);
  }
});

function say(sym, secs = 0.6, extra = {}) {
  const v = new Voice(fs);
  const d = { ...ART_DEFAULT, ...SRC_DEFAULT, ...PHONEMES[sym] };
  v.setParams({ profile: areaProfile(d), f0: 120, pressure: 0.8, voicing: d.voicing, aspiration: d.aspiration, frication: d.frication, velum: d.velum, ...extra });
  v.snap();
  const out = new Float32Array(Math.round(fs * secs)); v.render(out);
  return out.slice(Math.round(fs * 0.2));
}

test('voiced vowel: finite, audible, not clipping, f0 = 120 Hz', () => {
  const x = say('a');
  assert.ok(x.every(Number.isFinite));
  const r = rms(x); assert.ok(r > 0.03 && r < 0.4, `rms ${r}`);
  assert.ok(Math.max(...x.map(Math.abs)) < 0.9);
  const p = pitch(x.slice(0, 4800), fs);
  near(p.f0, 120, 1.5); assert.ok(p.strength > 0.7);
});

test('rendered vowel spectrum has its envelope peak near the analytic F1 of /a/', () => {
  const x = say('a', 1.2, { vibrato: 0 });
  const { freqs, mag } = spectrum(x, fs);
  let best = 0, bf = 0;
  for (let i = 0; i < freqs.length; i++) if (freqs[i] > 300 && freqs[i] < 1500 && mag[i] > best) { best = mag[i]; bf = freqs[i]; }
  assert.ok(bf > 550 && bf < 1250, `strongest low harmonic at ${bf}`);
});

test('pressure 0 is silent; whisper (voicing 0, aspiration 1) is noisy not periodic', () => {
  assert.ok(rms(say('a', 0.6, { pressure: 0 })) < 1e-3);
  const w = say('a', 0.6, { voicing: 0, aspiration: 1 });
  assert.ok(rms(w) > 0.005);
  assert.ok(pitch(w.slice(0, 4800), fs).strength < 0.4);
});

test('fricative /s/ is noisy, high-passed; voiceless stop closure is quiet', () => {
  const s = say('s'); const { freqs, mag } = spectrum(s, fs);
  let lo = 0, hi = 0;
  for (let i = 0; i < freqs.length; i++) { const e = mag[i] ** 2; if (freqs[i] < 1500) lo += e; else if (freqs[i] < 9000) hi += e; }
  assert.ok(hi > 5 * lo, 'energy should sit above 1.5 kHz');
  assert.ok(rms(s) > 0.01);
  assert.ok(rms(say('p')) < 0.005);
});

test('nasal /m/ with velum open radiates through the nose (lips closed)', () => {
  const m = say('m');
  assert.ok(rms(m) > 0.02, `rms ${rms(m)}`);
  const closedNose = say('m', 0.6, { velum: 0 });
  assert.ok(rms(closedNose) < 0.5 * rms(m));
});

test('sequencer: pressure fades in/out and params stay finite', () => {
  const seq = makeSequence("h e' l o _ m a m a");
  assert.ok(seq.duration > 1);
  for (let t = 0; t <= seq.duration; t += 0.01) {
    const p = seq.at(t);
    for (const k of Object.keys(p)) assert.ok(Number.isFinite(p[k]), `${k} @${t}`);
  }
  near(seq.at(0).pressure, 0, 1e-9);
  near(seq.at(seq.duration).pressure, 0, 1e-9);
});

test('changing tract length rebuilds the model with matching section count', () => {
  const v = new Voice(fs);
  const n0 = v.model.n; v.setParams({ length: 14 });
  assert.ok(v.model.n < n0);
  assert.equal(v.areas.length, v.model.n);
});

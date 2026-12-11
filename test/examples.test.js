// The standalone implementations in examples/ must agree with the tested code in src/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allPoleTube } from '../examples/01-all-pole-tube.js';
import { klTube } from '../examples/02-kl-tube.js';
import { glottalSource } from '../examples/03-glottal-source.js';
import { tubeResponse, formants } from '../examples/04-transfer-function.js';
import { synthVowel, wav } from '../examples/05-vowel-to-wav.mjs';
import { kOf, Lattice } from '../src/filters-core.js';
import { TractModel, glottalShape, glottalFlow } from '../src/dsp.js';
import { transfer, linspace } from '../src/analytic.js';
import { spectrum, pitch } from './helpers.js';

test('01 all-pole tube = tested lattice followed by a first difference', () => {
  const areas = [1.6, 3, 4.2, 2, 0.8, 1.2, 3.5, 6], rg = 0.9, f = allPoleTube(areas, rg), lat = new Lattice(kOf(areas, rg));
  let prev = 0;
  for (let n = 0; n < 500; n++) { const x = Math.sin(n * 0.3) + (n === 0 ? 1 : 0), v = lat.step(x); assert.ok(Math.abs(f(x) - (v - prev)) < 1e-12); prev = v; }
});

test('02 Kelly–Lochbaum tube = TractModel without nasal branch, with time-varying rg', () => {
  const fi = 96000, n = 48, areas = Array.from({ length: n }, (_, i) => 1.5 + 3 * Math.sin(i / 7) ** 2);
  const t = klTube(fi, n); t.setAreas(areas);
  const ref = new TractModel(fi, 0, { sections: n, nasal: false }); ref.setDamping(0.0015); ref.setAreas(Float64Array.from(areas), 0);
  for (let i = 0; i < 20000; i++) { const x = Math.max(0, Math.sin(i * 0.01)) ** 2, rg = 0.8 + 0.1 * Math.sin(i * 0.003); assert.ok(Math.abs(t.step(x, rg) - ref.step(x, rg, 0)) < 1e-12); }
});

test('03 glottal source = glottalFlow of the synthesiser', () => {
  const fs = 48000, src = glottalSource(fs, 0.3), { tp, tn } = glottalShape(0.3);
  let phase = 0;
  for (let i = 0; i < 5000; i++) { phase += 140 / fs; if (phase >= 1) phase -= 1; assert.ok(Math.abs(src(140) - glottalFlow(phase, tp, tn)) < 1e-12); }
});

test('04 chain-matrix response = analytic.transfer (open lips, lossless) without the d/dt factor', () => {
  const fi = 96000, areas = [1.6, 3, 4.2, 4.2, 2, 0.8, 1.2, 3.5, 6, 6], ff = linspace(50, 8000, 400);
  const mine = tubeResponse(areas, 35000 / fi, 0.9, Array.from(ff));
  const ref = transfer(Float64Array.from(areas), ff, { fi, damping: 0, rg: 0.9, nasal: false, lip: 'open' });
  ff.forEach((f, i) => { const r = ref[i] / (2 * Math.abs(Math.sin((Math.PI * f) / fi))); assert.ok(Math.abs(mine[i] / r - 1) < 1e-9, `${f} Hz`); });
  const uni = formants(Array.from(linspace(50, 3000, 3000)), tubeResponse(new Array(48).fill(4), 35000 / fi, 0.95, Array.from(linspace(50, 3000, 3000))));
  assert.ok(Math.abs(uni[0] - 500) < 3 && Math.abs(uni[1] - 1500) < 5);   // ideal open end: exactly c/4L
});

test('05 vowel synthesiser: finite, f0 = 120 Hz, F1 of /a/ above F1 of /i/, valid WAV', () => {
  const a = synthVowel('a', 0.6), i = synthVowel('i', 0.6);
  assert.ok(a.every(Number.isFinite) && i.every(Number.isFinite));
  const p = pitch(a.slice(8000, 12800), 44100); assert.ok(Math.abs(p.f0 - 120) < 4, `f0 ${p.f0}`);
  const peak = (x) => { const { freqs, mag } = spectrum(x.slice(6000, 22000), 44100); let best = 0, bf = 0; for (let k = 0; k < freqs.length; k++) if (freqs[k] > 150 && freqs[k] < 1200 && mag[k] > best) { best = mag[k]; bf = freqs[k]; } return bf; };
  assert.ok(peak(a) > peak(i), `strongest low harmonic /a/ ${peak(a)} vs /i/ ${peak(i)}`);
  const w = wav(a.slice(0, 100)); assert.equal(w.toString('ascii', 0, 4), 'RIFF'); assert.equal(w.length, 44 + 200);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LabSynth, RATIOS, sectionLength } from '../src/lab-dsp.js';
import { TractModel } from '../src/dsp.js';
import { transfer, findPeaks, linspace } from '../src/analytic.js';
import { spectrum } from './helpers.js';

const fs = 48000;

function impulsePeaks(n, { rg = 1, lip = 'open', damping = 0.0005, areas = null, N = 1 << 15 } = {}) {
  const fi = fs;                                         // ratio 1
  const m = new TractModel(fi, 0, { sections: n, nasal: false });
  m.lipMode = lip; m.setDamping(damping); m.setAreas(areas ?? new Float64Array(n).fill(4), 0);
  const x = new Float64Array(N); for (let i = 0; i < N; i++) x[i] = m.step(i === 0 ? 1 : 0, rg, 0);
  const { freqs, mag } = spectrum(x, fi, false);
  return findPeaks(freqs, mag, 50, fi / 2 - 200, 4, 40);
}

test('any N from 1 to 64 builds and stays finite', () => {
  for (const n of [1, 2, 3, 4, 7, 16, 33, 64]) {
    const m = new TractModel(fs, 0, { sections: n, nasal: false });
    m.setAreas(Float64Array.from({ length: n }, (_, i) => 0.3 + 5 * ((i * 7) % 5)), 0);
    for (let i = 0; i < 4000; i++) { const y = m.step(i === 0 ? 1 : 0, 0.9, 0); assert.ok(Number.isFinite(y) && Math.abs(y) < 1e3, `N=${n}`); }
  }
});

test('uniform N-section tube, closed glottis, ideal open end: resonances (2k−1)·f_i/(4N)', () => {
  for (const n of [1, 2, 3, 5, 12]) {
    const peaks = impulsePeaks(n);
    const f1 = fs / (4 * n);
    assert.ok(Math.abs(peaks[0] - f1) < 0.01 * f1 + 3, `N=${n}: ${peaks[0]} vs ${f1}`);
    if (peaks[1]) assert.ok(Math.abs(peaks[1] - 3 * f1) < 0.01 * f1 * 3 + 3, `N=${n}: F2 ${peaks[1]} vs ${3 * f1}`);
  }
});

test('open glottis end (r_g = −1) and open lips: half-wave family n·f_i/(2N)', () => {
  const n = 6, peaks = impulsePeaks(n, { rg: -0.99 });   // (1+r_g) scales the source: exactly −1 would inject nothing
  const f1 = fs / (2 * n);
  assert.ok(Math.abs(peaks[0] - f1) < 0.01 * f1 + 3, `${peaks[0]} vs ${f1}`);
});

test('matched lip end absorbs: no ringing, energy dies within one round trip', () => {
  const n = 10, m = new TractModel(fs, 0, { sections: n, nasal: false });
  m.lipMode = 'matched'; m.setDamping(0); m.setAreas(new Float64Array(n).fill(4), 0);
  let late = 0; for (let i = 0; i < 200; i++) { const y = m.step(i === 0 ? 1 : 0, 0, 0); if (i > 3 * n) late += Math.abs(y); }
  assert.ok(late < 1e-9, `late energy ${late}`);
});

test('simulation agrees with the analytic transfer function for arbitrary N, areas and ends', () => {
  const cases = [
    { n: 3, areas: [1, 6, 2], rg: 0.9, lip: 'radiating' },
    { n: 8, areas: [2, 0.5, 8, 8, 0.5, 2, 6, 1], rg: 1, lip: 'open' },
    { n: 20, areas: Array.from({ length: 20 }, (_, i) => 1 + (i % 4) * 2.5), rg: -0.6, lip: 'radiating' },
  ];
  for (const c of cases) {
    const areas = Float64Array.from(c.areas);
    const sim = impulsePeaks(c.n, { areas, rg: c.rg, lip: c.lip, damping: 0.0005 });
    const ff = linspace(50, fs / 2 - 200, 12000);
    const ana = findPeaks(ff, transfer(areas, ff, { fi: fs, damping: 0.0005, rg: c.rg, nasal: false, lip: c.lip }), 50, fs / 2 - 200, 4, 40);
    for (let k = 0; k < Math.min(3, sim.length, ana.length); k++) assert.ok(Math.abs(sim[k] - ana[k]) < 0.01 * ana[k] + 6, `N=${c.n} peak ${k}: sim ${sim[k]} ana ${ana[k]}`);
  }
});

test('LabSynth: every tick-rate ratio renders finite audio; ping rings; no gate ⇒ silence', () => {
  for (const ratio of RATIOS) {
    const s = new LabSynth(fs, { sections: 6, ratio });
    s.setParams({ areas: [1, 3, 5, 5, 3, 1], source: 'pulse', gate: true, f0: 150, rg: 0.9 }); s.snap();
    const o = new Float32Array(9600); s.render(o);
    assert.ok(o.every(Number.isFinite), `ratio ${ratio}`);
    assert.ok(Math.max(...o.map(Math.abs)) > 0.005, `ratio ${ratio} silent`);
  }
  const s = new LabSynth(fs, { sections: 5 }); s.snap();
  let o = new Float32Array(2000); s.render(o); assert.ok(Math.max(...o.map(Math.abs)) < 1e-9, 'silent without gate');
  s.pingNow(); o = new Float32Array(2000); s.render(o); assert.ok(Math.max(...o.map(Math.abs)) > 0.01, 'ping audible');
});

test('changing N on the fly rebuilds cleanly; section length follows the ratio', () => {
  const s = new LabSynth(fs, { sections: 4 });
  s.setParams({ areas: new Float64Array(9).fill(3) }); assert.equal(s.model.n, 9);
  const o = new Float32Array(1024); s.pingNow(); s.render(o); assert.ok(o.every(Number.isFinite));
  assert.ok(Math.abs(sectionLength(48000, 1) - 0.729) < 0.01);
  assert.ok(Math.abs(sectionLength(48000, 2) - 0.365) < 0.01);
});

test('turbulence: series pressure source at a junction — simulation matches transferSource()', async () => {
  const { transferSource } = await import('../src/analytic.js');
  const n = 20, areas = Float64Array.from({ length: n }, (_, i) => (i === 14 ? 0.3 : 1 + (i % 3) * 2));
  for (const j of [4, 15, 19]) {
    const m = new TractModel(fs, 0, { sections: n, nasal: false });
    m.lipMode = 'open'; m.setDamping(0.0005); m.setAreas(areas, 0); m.fj = j;
    const N = 1 << 15, x = new Float64Array(N);
    for (let i = 0; i < N; i++) x[i] = m.step(0, 0.9, i === 0 ? 1 : 0);
    const { freqs, mag } = spectrum(x, fs, false);
    const sim = findPeaks(freqs, mag, 50, fs / 2 - 300, 4, 40);
    const ff = linspace(50, fs / 2 - 300, 14000);
    const ana = findPeaks(ff, transferSource(areas, j, ff, { fi: fs, damping: 0.0005, rg: 0.9, lip: 'open' }), 50, fs / 2 - 300, 4, 40);
    assert.ok(ana.length >= 3);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(sim[k] - ana[k]) < 0.01 * ana[k] + 6, `j=${j} peak ${k}: sim ${sim[k]} ana ${ana[k]}`);
  }
});

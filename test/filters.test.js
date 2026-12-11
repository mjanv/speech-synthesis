import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kOf, areasFromK, stepUp, stepDown, allPoleResponse, polyRoots, Lattice, levinson, autocorr, sampleRateOf } from '../src/filters-core.js';
import { transfer, findPeaks, linspace } from '../src/analytic.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);

test('areas → k → areas round trip (lips normalised to 1)', () => {
  const A = [2, 0.5, 3, 6, 1.5, 4];
  const { areas, rg } = areasFromK(kOf(A, 0.8));
  A.forEach((a, i) => near(areas[i], a / A[A.length - 1], 1e-12, `A${i}`));
  near(rg, 0.8, 1e-15);
});

test('step-down inverts step-up', () => {
  const k = [0.3, -0.7, 0.1, 0.55, -0.2];
  stepDown(stepUp(k).at(-1)).forEach((v, i) => near(v, k[i], 1e-12, `k${i + 1}`));
});

test('lattice impulse response equals the direct-form recursion of 1/A(z)', () => {
  const k = kOf([1, 4, 0.6, 3, 5], 0.9), a = stepUp(k).at(-1), lat = new Lattice(k);
  const y = [];
  for (let n = 0; n < 200; n++) {
    let v = n === 0 ? 1 : 0;
    for (let i = 1; i < a.length; i++) v -= a[i] * (y[n - i] ?? 0);
    y.push(v);
    near(lat.step(n === 0 ? 1 : 0), v, 1e-10, `n=${n}`);
  }
});

test('uniform tube: poles at radius r_g^(1/N), angles (2k+1)π/N — the quarter-wave series', () => {
  const N = 6, rg = 0.8, roots = polyRoots(stepUp(kOf(new Array(N).fill(4), rg)).at(-1));
  for (const [re, im] of roots) {
    near(Math.hypot(re, im), rg ** (1 / N), 1e-9, 'radius');
    const kk = (Math.atan2(im, re) / Math.PI) * N;              // should be an odd integer
    near(Math.abs(kk - 2 * Math.round((kk - 1) / 2) - 1), 0, 1e-6, 'odd multiple');
  }
});

test('the lattice has the same formants as the time-domain tube of the synthesiser (fs = f_i / 2)', () => {
  const areas = [1.6, 3, 4.2, 4.2, 2, 0.8, 1.2, 3.5, 6, 6, 5, 3];
  const N = areas.length, rg = 0.9, fi = 2 * sampleRateOf(N);         // KL tick rate with the same section length
  const om = linspace(0.001, Math.PI - 0.001, 6000), fs = sampleRateOf(N);
  const lat = findPeaks(om.map((w) => (w * fs) / (2 * Math.PI)), allPoleResponse(stepUp(kOf(areas, rg)).at(-1), om), 50, fs / 2 - 50, 6, 60);
  const ff = linspace(50, fs / 2 - 50, 6000);
  const tube = findPeaks(ff, transfer(Float64Array.from(areas), ff, { fi, damping: 0, rg, nasal: false, lip: 'open' }), 50, fs / 2 - 50, 6, 60);
  assert.ok(lat.length >= 3);
  for (let i = 0; i < Math.min(lat.length, tube.length); i++) near(lat[i], tube[i], 0.01 * tube[i] + 5, `F${i + 1}`);
});

test('Levinson recovers the reflection coefficients from the autocorrelation of 1/A', () => {
  const k = [0.4, -0.6, 0.25, -0.3, 0.7, 0.5], lat = new Lattice(k), h = [];
  for (let n = 0; n < 4000; n++) h.push(lat.step(n === 0 ? 1 : 0));
  const est = levinson(autocorr(h, k.length), k.length).k;
  est.forEach((v, i) => near(v, k[i], 1e-6, `k${i + 1}`));
});

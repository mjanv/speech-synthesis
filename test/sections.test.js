import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertSections, deleteSections, neighbourArea, lengthOf, MIN_SECTIONS, MAX_SECTIONS } from '../src/sections.js';
import { Voice, internalRate, resampleProfile, sectionCount } from '../src/dsp.js';
import { transfer, findPeaks, linspace } from '../src/analytic.js';

const fi = internalRate(48000);
const uniform = (n, a = 4) => new Float64Array(n).fill(a);
const f1 = (areas) => { const ff = linspace(100, 4000, 4000); return findPeaks(ff, transfer(areas, ff, { fi, damping: 0, rg: 0.9, nasal: false }), 100, 4000, 1)[0]; };

test('insert adds sections at the right place', () => {
  const a = Float64Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const b = insertSections(a, 3, 2, 99);
  assert.deepEqual([...b], [1, 2, 3, 99, 99, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(a.length, 12, 'input untouched');
});

test('delete removes sections and respects the minimum', () => {
  const a = Float64Array.from({ length: 20 }, (_, i) => i + 1);
  assert.deepEqual([...deleteSections(a, 2, 3)], [1, 2, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  assert.equal(deleteSections(a, 0, 100).length, MIN_SECTIONS);
});

test('insert is limited to MAX_SECTIONS', () => {
  assert.equal(insertSections(uniform(MAX_SECTIONS - 1), 5, 10, 4).length, MAX_SECTIONS);
});

test('insert then delete restores the original exactly', () => {
  const a = Float64Array.from({ length: 30 }, (_, i) => 1 + (i % 5));
  const b = deleteSections(insertSections(a, 11, 4, 7), 11, 4);
  assert.deepEqual([...b], [...a]);
});

test('neighbourArea: geometric mean, end sections copy', () => {
  const a = Float64Array.from([1, 4, 9]);
  assert.equal(neighbourArea(a, 1), 2);
  assert.equal(neighbourArea(a, 0), 1);
  assert.equal(neighbourArea(a, 3), 9);
});

test('more sections ⇒ longer tube ⇒ lower F1, in proportion to the length', () => {
  const n = sectionCount(17.5, fi), a = uniform(n);
  const longer = insertSections(a, 20, 8, 4);
  const ratio = f1(longer) / f1(a);
  const lengthRatio = lengthOf(n, fi) / lengthOf(longer.length, fi);
  assert.ok(Math.abs(ratio - lengthRatio) < 0.03, `F1 ratio ${ratio} vs 1/L ratio ${lengthRatio}`);
  assert.ok(f1(deleteSections(a, 20, 8)) > f1(a));
});

test('a narrow inserted section (a stricture) shifts formants; widening restores them', () => {
  const n = sectionCount(17.5, fi), a = uniform(n);
  const stricture = insertSections(a, 30, 1, 0.3);
  assert.notEqual(Math.round(f1(stricture)), Math.round(f1(a)));
  assert.equal(Math.round(f1(deleteSections(stricture, 30, 1))), Math.round(f1(a)));
});

test('resampleProfile copies exactly when the profile is already per-section', () => {
  const a = Float64Array.from({ length: 40 }, (_, i) => 1 + i * 0.1);
  assert.deepEqual([...resampleProfile(a, 40)], [...a]);
});

test('Voice renders with a per-section profile and a matching length', () => {
  const v = new Voice(48000);
  const n0 = v.model.n, a = insertSections(uniform(n0), 10, 6, 4);
  v.setParams({ profile: a, length: lengthOf(a.length, v.fi), f0: 120, pressure: 0.8, voicing: 1 });
  assert.equal(v.model.n, a.length);
  v.snap();
  const out = new Float32Array(9600); v.render(out);
  assert.ok(out.every(Number.isFinite));
  assert.ok(Math.max(...out.map(Math.abs)) > 0.01);
});

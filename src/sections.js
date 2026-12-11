// Editing a tube at section resolution: insert / delete sections, keep Δx = c/f_i fixed,
// so the tract length follows N (physical behaviour: more sections ⇒ longer ⇒ lower formants).
import { C, clamp } from './dsp.js';

export const MIN_SECTIONS = 12;
export const MAX_SECTIONS = 100;

/** Length in cm of N sections at internal rate fi. */
export const lengthOf = (n, fi) => (n * C) / fi;

/** Geometric mean of the two sections around a cut (or the end section). */
export function neighbourArea(areas, index) {
  const n = areas.length;
  if (index <= 0) return areas[0];
  if (index >= n) return areas[n - 1];
  return Math.sqrt(areas[index - 1] * areas[index]);
}

/** Insert `count` sections of `area` cm² before section `index`. Returns a new array. */
export function insertSections(areas, index, count, area) {
  const n = areas.length;
  count = Math.max(0, Math.min(count, MAX_SECTIONS - n));
  index = clamp(Math.round(index), 0, n);
  const out = new Float64Array(n + count);
  out.set(areas.subarray(0, index));
  for (let k = 0; k < count; k++) out[index + k] = area;
  out.set(areas.subarray(index), index + count);
  return out;
}

/** Delete `count` sections starting at `index` (never below MIN_SECTIONS). Returns a new array. */
export function deleteSections(areas, index, count) {
  const n = areas.length;
  count = Math.max(0, Math.min(count, n - MIN_SECTIONS));
  index = clamp(Math.round(index), 0, n - count);
  const out = new Float64Array(n - count);
  out.set(areas.subarray(0, index));
  out.set(areas.subarray(index + count), index);
  return out;
}

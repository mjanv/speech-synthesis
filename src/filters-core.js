// Digital-filter view of the lossless tube (theory §7): areas → reflection coefficients → lattice
// → step-up (Levinson) polynomial → poles; and the inverse, LPC → reflection coefficients → areas.
//
// Convention (half-sample sections, as in LPC): one sample = round trip of one section,
// so fs = N·c / (2L).  The tube has an ideal open end at the lips and reflection r_g at the glottis.
//   ρ_i = (A_i − A_{i+1}) / (A_i + A_{i+1})                 junction after section i (1-based, glottis → lips)
//   k_m = −ρ_{N−m}  (m = 1 … N−1),   k_N = r_g             (stage 1 is next to the lips)
//   A_0 = 1,  A_m(z) = A_{m−1}(z) + k_m z⁻¹ Ã_{m−1}(z),   H(z) = 1 / A_N(z)

export const C = 35000;                       // cm/s
export const sampleRateOf = (n, L = 17.5) => (n * C) / (2 * L);

/** Reflection coefficients k_1…k_N (stage 1 = lips side) for areas glottis → lips. */
export function kOf(areas, rg) {
  const N = areas.length, k = new Array(N);
  for (let m = 1; m <= N - 1; m++) {
    const i = N - m - 1;                       // 0-based ρ between areas[i] and areas[i+1]
    k[m - 1] = -(areas[i] - areas[i + 1]) / (areas[i] + areas[i + 1]);
  }
  k[N - 1] = rg;
  return k;
}

/** Areas (glottis → lips, lips = 1) from k_1…k_N; returns { areas, rg }. */
export function areasFromK(k) {
  const N = k.length, A = new Array(N);
  A[N - 1] = 1;
  for (let m = 1; m <= N - 1; m++) {
    const i = N - m - 1, rho = -k[m - 1];      // A_i / A_{i+1} = (1 + ρ)/(1 − ρ)
    A[i] = A[i + 1] * (1 + rho) / (1 - rho);
  }
  return { areas: A, rg: k[N - 1] };
}

/** Step-up recursion: returns [A_0, A_1, …, A_N] as coefficient arrays (index = power of z⁻¹). */
export function stepUp(k) {
  let a = [1];
  const out = [a.slice()];
  for (const km of k) {
    const rev = a.slice().reverse(), na = new Array(a.length + 1).fill(0);
    for (let i = 0; i < a.length; i++) { na[i] += a[i]; na[i + 1] += km * rev[i]; }
    a = na; out.push(a.slice());
  }
  return out;
}

/** Step-down: k_1…k_N from A_N (inverse of stepUp). */
export function stepDown(a) {
  let cur = a.slice();
  const k = [];
  while (cur.length > 1) {
    const m = cur.length - 1, km = cur[m];
    k.unshift(km);
    const prev = new Array(m);
    for (let i = 0; i < m; i++) prev[i] = (cur[i] - km * cur[m - i]) / (1 - km * km);
    cur = prev;
  }
  return k;
}

/** |1/A(e^{jω})| at the given normalised angular frequencies ω ∈ [0, π]. */
export function allPoleResponse(a, omegas) {
  return omegas.map((w) => {
    let re = 0, im = 0;
    for (let i = 0; i < a.length; i++) { re += a[i] * Math.cos(w * i); im -= a[i] * Math.sin(w * i); }
    return 1 / Math.hypot(re, im);
  });
}

/** Roots of z^N A(z) = z^N + a_1 z^{N−1} + … + a_N (Durand–Kerner). Returns [[re, im], …]. */
export function polyRoots(a) {
  const N = a.length - 1;
  if (N < 1) return [];
  const evalP = (z) => {                                       // Horner on monic polynomial
    let pr = 1, pi = 0;
    for (let i = 1; i <= N; i++) { const nr = pr * z[0] - pi * z[1] + a[i], ni = pr * z[1] + pi * z[0]; pr = nr; pi = ni; }
    return [pr, pi];
  };
  let roots = Array.from({ length: N }, (_, i) => { const ang = (2 * Math.PI * i) / N + 0.4, r = 0.9; return [r * Math.cos(ang), r * Math.sin(ang)]; });
  for (let it = 0; it < 500; it++) {
    let delta = 0;
    roots = roots.map((z, i) => {
      let dr = 1, di = 0;
      for (let j = 0; j < N; j++) if (j !== i) { const xr = z[0] - roots[j][0], xi = z[1] - roots[j][1]; const nr = dr * xr - di * xi; di = dr * xi + di * xr; dr = nr; }
      const [pr, pi] = evalP(z), dd = dr * dr + di * di || 1e-30;
      const qr = (pr * dr + pi * di) / dd, qi = (pi * dr - pr * di) / dd;
      delta = Math.max(delta, Math.hypot(qr, qi));
      return [z[0] - qr, z[1] - qi];
    });
    if (delta < 1e-13) break;
  }
  return roots;
}

/** All-pole lattice filter 1/A_N(z) with reflection coefficients k_1…k_N (stage N at the input). */
export class Lattice {
  constructor(k) { this.k = k.slice(); this.N = k.length; this.f = new Float64Array(this.N + 1); this.g = new Float64Array(this.N + 1); this.gPrev = new Float64Array(this.N + 1); }
  reset() { this.f.fill(0); this.g.fill(0); this.gPrev.fill(0); }
  step(x) {
    const { k, N, f, g, gPrev } = this;
    f[N] = x;
    for (let m = N; m >= 1; m--) {
      f[m - 1] = f[m] - k[m - 1] * gPrev[m - 1];
      g[m] = k[m - 1] * f[m - 1] + gPrev[m - 1];
    }
    g[0] = f[0];
    this.gPrev.set(g);
    return f[0];
  }
}

/** Autocorrelation LPC (Levinson–Durbin): returns { a, k, err } for order p. */
export function levinson(r, p) {
  let a = [1], err = r[0];
  const k = [];
  for (let m = 1; m <= p; m++) {
    let acc = r[m];
    for (let i = 1; i < m; i++) acc += a[i] * r[m - i];
    const km = -acc / err;
    k.push(km);
    const na = new Array(m + 1).fill(0);
    for (let i = 0; i < m; i++) na[i] = a[i];
    for (let i = 1; i <= m; i++) na[i] += km * a[m - i];
    na[m] = km;
    a = na; err *= 1 - km * km;
  }
  return { a, k, err };
}

export function autocorr(x, p) {
  const r = new Array(p + 1).fill(0);
  for (let l = 0; l <= p; l++) for (let i = l; i < x.length; i++) r[l] += x[i] * x[i - l];
  return r;
}

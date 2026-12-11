// Frequency-domain transfer function of the same tube the time-domain model
// simulates, via chain (ABCD) matrices.  Doc §5–§9.  Used by the UI spectrum
// overlay and by the tests as an independent reference for the KL simulation.

import { C, clamp, NASAL_LOSS, MIN_AREA, MIN_PORT, VELUM_X, NASAL_LENGTH_CM, nasalArea } from './dsp.js';

const RN = 128 / (9 * Math.PI * Math.PI);

// complex helpers on [re, im]
const mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const scale = (a, k) => [a[0] * k, a[1] * k];
const div = (a, b) => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};

/** Radiation load Z_r(e^{jθ}) / Z₀ of the Flanagan R–L model, warped like the bilinear transform. */
function radiationLoad(area, theta, fi) {
  const a = Math.sqrt(area / Math.PI);
  const tau = (8 * a) / (3 * Math.PI * C);
  const x = 2 * fi * Math.tan(theta / 2) * tau;             // |sτ|
  const D = RN * RN + x * x;
  return [(RN * x * x) / D / area, (RN * RN * x) / D / area];   // Z₀ = 1/A  (ρc = 1)
}

/** Propagate (p, U) backwards (output → input) through sections hi…lo. */
function backward(state, areas, hi, lo, ch, sh) {
  let [p, U] = state;
  for (let i = hi; i >= lo; i--) {
    const A = areas[i];
    const pn = add(mul(ch, p), scale(mul(sh, U), 1 / A));
    const Un = add(scale(mul(sh, p), A), mul(ch, U));
    p = pn; U = Un;
  }
  return [p, U];
}

/**
 * |H(f)| = |p_rad / U_g| shape (up to a constant): radiated pressure ∝ d/dt of lip + nostril
 * volume velocity, per unit glottal source current.
 * @param areas  oral section areas (cm²), glottis → lips
 * @param opts   { fi, damping, rg, port, nasal }  nasal:false drops the nasal branch entirely
 *               (a nearly closed port still leaves a narrow, weakly coupled nasal mode)
 */
export function transfer(areas, freqs, { fi, damping = 0, rg = 0.9, port = 0, nasal = true, lip = 'radiating' }) {
  const n = areas.length;
  const A = Float64Array.from(areas, (a) => clamp(a, MIN_AREA, 60));
  const m = Math.max(6, Math.round((n * NASAL_LENGTH_CM) / 17.5));
  const jv = nasal ? clamp(Math.round(VELUM_X * n), 2, n - 2) : 0;   // no nasal branch: the oral chain is not split
  const An = new Float64Array(m);
  for (let k = 0; k < m; k++) An[k] = nasalArea(k / (m - 1));
  An[0] = clamp(port, MIN_PORT, 5);
  const alpha = -Math.log(1 - damping);
  const alphaN = -Math.log(1 - Math.min(0.06, NASAL_LOSS + 3 * damping));
  const Yg = (A[0] * (1 - rg)) / (1 + rg);

  const out = new Float64Array(freqs.length);
  for (let q = 0; q < freqs.length; q++) {
    const th = (2 * Math.PI * freqs[q]) / fi;
    const mk = (al) => {
      const ca = Math.cosh(al), sa = Math.sinh(al), c = Math.cos(th), s = Math.sin(th);
      return [[ca * c, sa * s], [sa * c, ca * s]];            // cosh γ, sinh γ with γ = α + jθ
    };
    const [ch, sh] = mk(alpha);
    const [chN, shN] = mk(alphaN);

    // oral branch: lips → velum junction
    const load = lip === 'open' ? [[0, 0], [1, 0]] : lip === 'matched' ? [[1 / A[n - 1], 0], [1, 0]] : [radiationLoad(A[n - 1], th, fi), [1, 0]];
    let [pJ, Uo] = backward(load, A, n - 1, jv, ch, sh);
    // nasal branch (unit nostril flow) → junction, rescaled to the oral junction pressure
    let k = [0, 0], Uin = Uo;
    if (nasal) {
      const [pN, UN] = backward([radiationLoad(An[m - 1], th, fi), [1, 0]], An, m - 1, 0, chN, shN);
      k = div(pJ, pN);
      Uin = add(Uo, mul(k, UN));
    }
    const [pg, Ug] = backward([pJ, Uin], A, jv - 1, 0, ch, sh);

    const Usrc = add(Ug, scale(pg, Yg));                      // Norton source current
    const Uout = add([1, 0], k);                              // lips + nostrils
    const H = div(Uout, Usrc);
    out[q] = 2 * Math.abs(Math.sin(th / 2)) * Math.hypot(H[0], H[1]);
  }
  return out;
}

/** Peak picking with parabolic interpolation (on dB). */
export function findPeaks(freqs, mag, fmin = 150, fmax = 5500, count = 5, range = 40) {
  const db = Array.from(mag, (v) => 20 * Math.log10(v + 1e-30));
  let top = -Infinity;
  for (let i = 0; i < freqs.length; i++) if (freqs[i] >= fmin && freqs[i] <= fmax) top = Math.max(top, db[i]);
  const peaks = [];
  for (let i = 1; i < freqs.length - 1; i++) {
    if (freqs[i] < fmin || freqs[i] > fmax) continue;
    if (db[i] > db[i - 1] && db[i] >= db[i + 1] && db[i] > top - range) {
      const d = (db[i - 1] - db[i + 1]) / (2 * (db[i - 1] - 2 * db[i] + db[i + 1]));
      const df = freqs[i + 1] - freqs[i];
      peaks.push(freqs[i] + d * df);
    }
  }
  return peaks.slice(0, count);
}

export const linspace = (a, b, n) => Float64Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));

/**
 * Transfer function from a SERIES PRESSURE SOURCE at junction j (between sections j−1 and j, 1 ≤ j ≤ N−1)
 * to the lip volume velocity, with the glottis passive (Norton admittance Y_g) and no nasal branch.
 * Doc §9.3.  Derivation: p_R − p_L = p_s, common flow U; front chain gives (P_f, U_f) for U_lip = 1;
 * back chain gives p_L = −U·Z_b with Z_b = (d + Y_g b)/(c + Y_g a); hence U_lip = p_s / (P_f + Z_b U_f).
 * Poles = poles of the whole tube; zeros where Z_b → ∞ (resonances of the back cavity).
 * The returned magnitude includes the same output differentiator 2·sin(θ/2) as the simulation.
 */
export function transferSource(areas, j, freqs, { fi, damping = 0, rg = 0.9, lip = 'radiating' }) {
  const n = areas.length;
  const A = Float64Array.from(areas, (a) => clamp(a, MIN_AREA, 60));
  j = clamp(j, 1, n - 1);
  const alpha = -Math.log(1 - damping);
  const Yg = (A[0] * (1 - rg)) / (1 + rg);
  const out = new Float64Array(freqs.length);
  for (let q = 0; q < freqs.length; q++) {
    const th = (2 * Math.PI * freqs[q]) / fi;
    const ca = Math.cosh(alpha), sa = Math.sinh(alpha), c = Math.cos(th), s = Math.sin(th);
    const ch = [ca * c, sa * s], sh = [sa * c, ca * s];
    const load = lip === 'open' ? [[0, 0], [1, 0]] : lip === 'matched' ? [[1 / A[n - 1], 0], [1, 0]] : [radiationLoad(A[n - 1], th, fi), [1, 0]];
    const [Pf, Uf] = backward(load, A, n - 1, j, ch, sh);                       // junction state, front side
    const [a, cc] = backward([[1, 0], [0, 0]], A, j - 1, 0, ch, sh);             // M_b · (1, 0)
    const [b, dd] = backward([[0, 0], [1, 0]], A, j - 1, 0, ch, sh);             // M_b · (0, 1)
    const Zb = div(add(dd, scale(b, Yg)), add(cc, scale(a, Yg)));
    const den = add(Pf, mul(Zb, Uf));
    out[q] = (2 * Math.abs(Math.sin(th / 2))) / Math.hypot(den[0], den[1]);
  }
  return out;
}

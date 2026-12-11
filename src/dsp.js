// Kelly–Lochbaum acoustic tube synthesizer.  Pure DSP, no DOM, no Web Audio:
// runs in an AudioWorklet and in Node (tests).  Maths: docs/acoustic-tube-model.md
//
// Units: lengths cm, areas cm², time s.  Acoustic impedance is normalised so
// that ρc = 1, hence the characteristic admittance of a section is its area and
// volume velocity is U = A (p⁺ − p⁻).

export const C = 35000;              // speed of sound, cm/s (moist air, ~35 °C)
export const PROFILE_N = 64;         // control points of an area function
export const MIN_AREA = 0.002;       // cm², keeps |r| < 1 (a "closed" tube leaks a little)
export const MIN_PORT = 1e-4;        // cm², velum closed
export const RG_CLOSED = 0.97;       // glottal reflection, glottis shut
export const RG_OPEN = 0.6;          // glottal reflection, glottis open
export const NASAL_LENGTH_CM = 11;   // velum to nostrils at 17.5 cm oral length
export const VELUM_X = 0.45;         // normalised distance glottis→velum
export const NASAL_LOSS = 0.02;      // extra per-section loss of the nasal tract (mucosa, turbinates): nasal murmur ≈ −13 dB re vowel
export const FRIC_AREA = 0.5;        // cm², constriction above which no turbulence

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** Internal sample rate: the tract runs at 2·fs (finer length grid) below 88.2 kHz. */
export const internalRate = (fs) => (fs >= 88200 ? fs : 2 * fs);
export const sectionCount = (lengthCm, fi) => clamp(Math.round((lengthCm * fi) / C), 8, 256);
export const effectiveLength = (n, fi) => (n * C) / fi;

/** Log-linear resampling of a control profile (uniform x∈[0,1]) onto n sections. */
export function resampleProfile(profile, n, out = new Float64Array(n)) {
  const P = profile.length;
  if (P === n) { out.set(profile); return out; }          // section-resolution profile: exact copy
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * (P - 1);
    const i0 = Math.min(Math.floor(x), P - 2);
    const f = x - i0;
    out[i] = Math.exp((1 - f) * Math.log(profile[i0]) + f * Math.log(profile[i0 + 1]));
  }
  return out;
}

/** Nasal tract area at normalised distance x∈[0,1] from the velum (cm²). */
export const nasalArea = (x) => 1.4 + 2.6 * Math.sin(Math.PI * Math.pow(clamp(x, 0, 1), 0.8));

/**
 * Lip / nostril radiation reflectance Γ(z) from the Flanagan parallel R–L
 * piston-in-baffle load, bilinear-transformed.  See doc §8.
 *   Γ(z) = (b0 + b1 z⁻¹) / (1 + a1 z⁻¹)
 */
const RN = 128 / (9 * Math.PI * Math.PI);
export function radiationCoeffs(area, fi) {
  const a = Math.sqrt(area / Math.PI);
  const tau = (8 * a) / (3 * Math.PI * C);
  const k = 2 * fi * tau;
  const d0 = (RN + 1) * k + RN;
  return {
    b0: ((RN - 1) * k - RN) / d0,
    b1: (-(RN - 1) * k - RN) / d0,
    a1: (RN - (RN + 1) * k) / d0,
  };
}

/** Rosenberg-type glottal flow pulse, phase φ∈[0,1), normalised to peak 1. */
export function glottalShape(tension) {
  const oq = 0.85 - 0.45 * tension;      // open quotient
  const sq = 2 + tension;                // speed quotient (opening/closing)
  return { tp: (oq * sq) / (1 + sq), tn: oq / (1 + sq) };
}
export function glottalFlow(phi, tp, tn) {
  if (phi < tp) return 0.5 * (1 - Math.cos((Math.PI * phi) / tp));
  if (phi < tp + tn) return Math.cos((0.5 * Math.PI * (phi - tp)) / tn);
  return 0;
}

// ───────────────────────────────────────────────────────────────────────────
export class TractModel {
  /** opts.sections: explicit N (any N ≥ 1, used by the tube lab); opts.nasal:false drops the nasal branch. */
  constructor(fi, lengthCm = 17.5, { sections = null, nasal = true } = {}) {
    this.fi = fi;
    this.hasNasal = nasal;
    this.lipMode = 'radiating';        // 'radiating' (Flanagan Γ) | 'open' (Γ = −1) | 'matched' (Γ = 0)
    const n = (this.n = sections ?? sectionCount(lengthCm, fi));
    const m = (this.m = Math.max(6, Math.round((n * NASAL_LENGTH_CM) / 17.5)));
    this.jv = nasal ? clamp(Math.round(VELUM_X * n), 2, n - 2) : -1;
    const f = (k) => new Float64Array(k);
    this.A = f(n).fill(4); this.r = f(n);
    this.R = f(n); this.L = f(n); this.R2 = f(n); this.L2 = f(n);
    this.An = f(m); this.rn = f(m);
    this.Rm = f(m); this.Lm = f(m); this.Rm2 = f(m); this.Lm2 = f(m);
    this.nasalShape = f(m);
    for (let k = 0; k < m; k++) this.nasalShape[k] = nasalArea(k / (m - 1));
    this.g = 1; this.gm = 1;
    this.fj = 1;                        // junction (1…N−1) carrying the turbulence pressure source
    this.lip = { b0: -1, b1: -1, a1: 0 }; this.lx = 0; this.ly = 0;
    this.nos = { b0: -1, b1: -1, a1: 0 }; this.nx = 0; this.ny = 0;
    this.prevU = 0;
    this.setDamping(0.0015);
    this.setAreas(this.A, 0);
  }

  lipCoeffs(area) {
    if (this.lipMode === 'open') return { b0: -1, b1: 0, a1: 0 };
    if (this.lipMode === 'matched') return { b0: 0, b1: 0, a1: 0 };
    return radiationCoeffs(area, this.fi);
  }

  /** Per-section amplitude loss (frequency independent); nasal tract is lossier. */
  setDamping(d) { this.g = 1 - d; this.gm = 1 - Math.min(0.06, NASAL_LOSS + 3 * d); }

  setAreas(oral, port = 0) {
    const { n, m, A, r, An, rn } = this;
    for (let i = 0; i < n; i++) A[i] = clamp(oral[i], MIN_AREA, 60);
    for (let j = 1; j < n; j++) r[j] = (A[j - 1] - A[j]) / (A[j - 1] + A[j]);
    An.set(this.nasalShape);
    An[0] = clamp(port, MIN_PORT, 5);
    for (let k = 1; k < m; k++) rn[k] = (An[k - 1] - An[k]) / (An[k - 1] + An[k]);
    this.lip = this.lipCoeffs(A[n - 1]);
    this.nos = radiationCoeffs(An[m - 1], this.fi);
  }

  /**
   * One internal tick.  u: glottal volume velocity, rg: glottal reflection,
   * inj: turbulence pressure injected at section fm.  Returns radiated signal
   * (derivative of lip + nostril volume velocity).
   */
  step(u, rg, inj = 0) {
    const { n, m, A, r, R, L, R2, L2, An, rn, Rm, Lm, Rm2, Lm2, g, gm, jv } = this;

    // glottis: Norton source with source reflectance rg
    R2[0] = (g * (u * (1 + rg) * 0.5)) / A[0] + g * rg * L[0];

    // oral junctions j between sections j-1 and j
    for (let j = 1; j < n; j++) {
      const a = R[j - 1], b = L[j];
      if (j === jv) {                                   // three-port velum junction
        const nn = Lm[0], Ap = A[j - 1], Ac = A[j], A3 = An[0];
        const pJ = (2 * (Ap * a + Ac * b + A3 * nn)) / (Ap + Ac + A3);
        R2[j] = g * (pJ - b); L2[j - 1] = g * (pJ - a); Rm2[0] = gm * (pJ - nn);
      } else {
        const w = r[j] * (a - b);
        R2[j] = g * (a + w); L2[j - 1] = g * (b + w);
      }
    }
    // lips: Γ(z) on the outgoing wave, U = A (a − Γa)
    const aL = R[n - 1];
    const yL = this.lip.b0 * aL + this.lip.b1 * this.lx - this.lip.a1 * this.ly;
    this.lx = aL; this.ly = yL;
    L2[n - 1] = g * yL;
    let U = A[n - 1] * (aL - yL);

    // nasal tract (skipped in the tube lab)
    if (this.hasNasal) {
      for (let k = 1; k < m; k++) {
        const a = Rm[k - 1], b = Lm[k];
        const w = rn[k] * (a - b);
        Rm2[k] = gm * (a + w); Lm2[k - 1] = gm * (b + w);
      }
      const aN = Rm[m - 1];
      const yN = this.nos.b0 * aN + this.nos.b1 * this.nx - this.nos.a1 * this.ny;
      this.nx = aN; this.ny = yN;
      Lm2[m - 1] = gm * yN;
      U += An[m - 1] * (aN - yN);
    }

    if (inj !== 0) {
      // exact series pressure source p_s = inj at junction fj (pressure jump p_R − p_L = p_s, flow continuous):
      //   R'[j] += p_s·A_{j−1}/(A_{j−1}+A_j),   L'[j−1] −= p_s·A_j/(A_{j−1}+A_j)         (doc §12.2)
      const j = this.fj, w1 = A[j - 1] / (A[j - 1] + A[j]);
      R2[j] += g * inj * w1; L2[j - 1] -= g * inj * (1 - w1);
    }

    this.R = R2; this.R2 = R; this.L = L2; this.L2 = L;
    this.Rm = Rm2; this.Rm2 = Rm; this.Lm = Lm2; this.Lm2 = Lm;

    const out = U - this.prevU;
    this.prevU = U;
    return out;
  }

  /** Section pressures p = p⁺ + p⁻ for visualisation. */
  pressures(oral, nasal) {
    for (let i = 0; i < this.n; i++) oral[i] = this.R[i] + this.L[i];
    for (let k = 0; k < this.m; k++) nasal[k] = this.Rm[k] + this.Lm[k];
  }
}

// ───────────────────────────────────────────────────────────────────────────
const DEFAULT_PARAMS = {
  f0: 120, pressure: 0, voicing: 1, tension: 0.5, aspiration: 0,
  frication: 0, velum: 0, vibrato: 0, damping: 0.0015,
};
export const OUTPUT_GAIN = 15;

export class Voice {
  constructor(fs, { length = 17.5, seed = 12345 } = {}) {
    this.fs = fs;
    this.os = fs >= 88200 ? 1 : 2;
    this.fi = fs * this.os;
    this.length = length;
    this.target = { ...DEFAULT_PARAMS };
    this.cur = { ...DEFAULT_PARAMS };
    this.profile = new Float64Array(PROFILE_N).fill(4);
    this.phase = 0; this.lfo = 0; this.jitter = 1;
    this.rng = seed >>> 0 || 1;
    // output 2nd-order Butterworth low-pass at 8 kHz: the plane-wave model is meaningless above ~8 kHz
    { const w0 = 2 * Math.PI * Math.min(8000, 0.45 * fs) / fs, al = Math.sin(w0) / Math.SQRT2, a0 = 1 + al, cw = Math.cos(w0);
      this.lp = { b0: (1 - cw) / 2 / a0, b1: (1 - cw) / a0, b2: (1 - cw) / 2 / a0, a1: -2 * cw / a0, a2: (1 - al) / a0, x1: 0, x2: 0, y1: 0, y2: 0 }; }
    this.nz1 = 0; this.nz2 = 0; this.nzp = 0; this.nzK = 1 - Math.exp(-2 * Math.PI * 8000 / this.fi); this.yPrev = 0;
    this.port = 0; this.po = 0;           // po: oral (intra-oral) pressure, 0…1
    this._build();
  }

  _build() {
    this.model = new TractModel(this.fi, this.length);
    this.areas = resampleProfile(this.profile, this.model.n);
    this.tgtAreas = new Float64Array(this.model.n);
    this.port = this.target.velum;
    this.model.setDamping(this.cur.damping);
    this.model.setAreas(this.areas, this.port);
  }

  setParams(p) {
    for (const k in p) {
      if (k === 'profile') this.profile = Float64Array.from(p.profile);   // any length: control points or one value per section
      else if (k === 'length') { if (p.length !== this.length) { this.length = p.length; this._build(); } }
      else if (k in this.target) this.target[k] = p[k];
    }
  }

  /** Jump to targets (no smoothing); used by tests and on start-up. */
  snap() {
    Object.assign(this.cur, this.target);
    resampleProfile(this.profile, this.model.n, this.areas);
    this.port = this.target.velum;
    this.model.setDamping(this.cur.damping);
    this.model.setAreas(this.areas, this.port);
  }

  _rand() {   // xorshift32 → [-1, 1)
    let x = this.rng; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    this.rng = x;
    return x / 2147483648 - 1;
  }

  render(out) {
    let off = 0;
    while (off < out.length) {
      const nB = Math.min(64, out.length - off);
      this._block(out, off, nB);
      off += nB;
    }
  }

  _block(out, off, nB) {
    const { model: m, cur: c, target: t, fs, fi, os } = this;
    // articulators: ~8 ms one-pole smoothing, recomputed once per block
    const ka = 1 - Math.exp(-nB / fs / 0.008);
    resampleProfile(this.profile, m.n, this.tgtAreas);
    for (let i = 0; i < m.n; i++) this.areas[i] += (this.tgtAreas[i] - this.areas[i]) * ka;
    this.port += (t.velum - this.port) * ka;
    c.damping = t.damping;
    m.setDamping(c.damping);
    m.setAreas(this.areas, this.port);

    // turbulence site = narrowest section in the front 60 % of the tract
    let amin = 1e9, fm = m.n - 1;
    for (let i = Math.floor(0.4 * m.n); i < m.n; i++) if (m.A[i] < amin) { amin = m.A[i]; fm = i; }
    m.fj = clamp(fm + 1, 1, m.n - 1);    // source just downstream of the constriction
    // intra-oral pressure: fills from the lungs through the glottis (rate 50/s), drains through the
    // narrowest constriction and the velum port (rate 400·A).  Closure ⇒ Po→P, release ⇒ burst.
    const drain = 400 * (amin + Math.min(this.port, 1) * 0.5);
    const Pl = c.pressure;
    this.po += (nB / fs) * (50 * (Pl - this.po) - drain * this.po);
    this.po = clamp(this.po, 0, 1);
    const Pn = Pl > 1e-3 ? clamp(this.po / Pl, 0, 1) : 0;
    const shape = amin < FRIC_AREA ? Math.sqrt(amin) * (1 - amin / FRIC_AREA) : 0;

    const kf = 1 - Math.exp(-1 / (fs * 0.02));
    const kv = 1 - Math.exp(-1 / (fs * 0.01));
    const kUp = 1 - Math.exp(-1 / (fs * 0.012)), kDn = 1 - Math.exp(-1 / (fs * 0.04));

    for (let s = 0; s < nB; s++) {
      c.f0 += (t.f0 - c.f0) * kf;
      c.pressure += (t.pressure - c.pressure) * (t.pressure > c.pressure ? kUp : kDn);
      c.voicing += (t.voicing - c.voicing) * kv;
      c.tension += (t.tension - c.tension) * kv;
      c.aspiration += (t.aspiration - c.aspiration) * kv;
      c.frication += (t.frication - c.frication) * kv;
      c.vibrato += (t.vibrato - c.vibrato) * kv;
      this.lfo += 5.5 / fs; if (this.lfo >= 1) this.lfo -= 1;
      const f0 = c.f0 * (1 + c.vibrato * 0.025 * Math.sin(2 * Math.PI * this.lfo)) * this.jitter;
      const { tp, tn } = glottalShape(c.tension);
      const P = c.pressure, V = c.voicing;
      const fricAmp = 10.5 * c.frication * shape * Math.pow(this.po, 1.5);

      let acc = 0, y0 = 0;
      for (let k = 0; k < os; k++) {
        this.phase += f0 / fi;
        if (this.phase >= 1) { this.phase -= 1; this.jitter = 1 + 0.004 * this._rand(); }
        const g = glottalFlow(this.phase, tp, tn);
        this.nz1 += this.nzK * (this._rand() - this.nz1);          // turbulence: white noise through two one-poles (~8 kHz)
        this.nz2 += this.nzK * (this.nz1 - this.nz2);
        const nz = this.nz2;
        const asp = 0.05 * c.aspiration * nz * (0.3 + 0.7 * g);
        const u = P * (V * g * (1 - 0.85 * Pn) + asp);
        const gEff = V * g + (1 - V) * 0.7;
        const rg = RG_OPEN + (RG_CLOSED - RG_OPEN) * (1 - gEff);
        const hp = nz - this.nzp; this.nzp = nz;                    // turbulence source rises ~+6 dB/oct (dipole-like) below the cut-off
        const inj = fricAmp * hp * (1 - 0.7 * V * (1 - g));
        const y = m.step(u, rg, inj);
        if (k === 0) y0 = y; else acc = y;
      }
      let o;
      if (os === 1) o = y0;
      else { o = 0.25 * this.yPrev + 0.5 * y0 + 0.25 * acc; this.yPrev = acc; }
      const q = this.lp;
      const yl = q.b0 * o + q.b1 * q.x1 + q.b2 * q.x2 - q.a1 * q.y1 - q.a2 * q.y2;
      q.x2 = q.x1; q.x1 = o; q.y2 = q.y1; q.y1 = yl;
      out[off + s] = Math.tanh(OUTPUT_GAIN * yl);
    }
  }
}

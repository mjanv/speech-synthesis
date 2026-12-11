// Tube lab: a bare Kelly–Lochbaum tube of ANY number of sections (1…N), each with its own
// area, with selectable end conditions and sources.  No speech constraints, no nasal branch.
import { TractModel, glottalShape, glottalFlow, C } from './dsp.js';

/** tick rate / audio rate; Δx = C / (fs · ratio) */
export const RATIOS = [2, 1, 0.5, 0.25, 0.125, 0.0625];
export const sectionLength = (fs, ratio) => C / (fs * ratio);      // cm
export const BASE_GAIN = 6;

export class LabSynth {
  constructor(fs, { sections = 8, ratio = 1, seed = 7 } = {}) {
    this.fs = fs; this.n = sections; this.ratio = ratio;
    this.p = { rg: 0.9, lip: 'radiating', source: 'pulse', f0: 110, level: 1, damping: 0.0015, gate: false, tension: 0.5 };
    this.rng = seed >>> 0 || 1;
    this.phase = 0; this.acc = 0; this.yPrev = 0; this.yCur = 0; this.ping = 0; this.peak = 0;
    this.target = new Float64Array(this.n).fill(4);
    this._build(true);
  }

  _build(reset) {
    this.fi = this.fs * this.ratio;
    this.model = new TractModel(this.fi, 0, { sections: this.n, nasal: false });
    this.model.lipMode = this.p.lip;
    this.areas = Float64Array.from(this.target);
    this.model.setDamping(this.p.damping);
    this.model.setAreas(this.areas, 0);
    if (reset) { this.yPrev = this.yCur = 0; }
  }

  setParams(q) {
    let rebuild = false;
    if (q.sections !== undefined && q.sections !== this.n) { this.n = q.sections; rebuild = true; }
    if (q.ratio !== undefined && q.ratio !== this.ratio) { this.ratio = q.ratio; rebuild = true; }
    if (q.areas) { this.target = Float64Array.from(q.areas); if (this.target.length !== this.n) { this.n = this.target.length; rebuild = true; } }
    for (const k of ['rg', 'lip', 'source', 'f0', 'level', 'damping', 'gate', 'tension']) if (q[k] !== undefined) this.p[k] = q[k];
    if (rebuild) this._build(true);
    this.model.lipMode = this.p.lip;
    this.model.setDamping(this.p.damping);
  }

  snap() { this.areas.set(this.target); this.model.setAreas(this.areas, 0); }
  pingNow() { this.ping = 1; }

  _rand() { let x = this.rng; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; this.rng = x; return x / 2147483648 - 1; }

  render(out) {
    const { model: m, p, fs } = this;
    const ka = 1 - Math.exp(-out.length / fs / 0.006);
    for (let i = 0; i < this.n; i++) this.areas[i] += (this.target[i] - this.areas[i]) * ka;
    m.setAreas(this.areas, 0);
    const { tp, tn } = glottalShape(p.tension);
    const gain = BASE_GAIN * p.level;
    for (let s = 0; s < out.length; s++) {
      this.acc += this.ratio;
      let sum = 0, cnt = 0;
      while (this.acc >= 1) {
        this.acc -= 1;
        let u = 0;
        if (p.gate) {
          this.phase += p.f0 / this.fi;
          const wrapped = this.phase >= 1; if (wrapped) this.phase -= 1;
          if (p.source === 'pulse') u = glottalFlow(this.phase, tp, tn);
          else if (p.source === 'clicks') u = wrapped ? 0.15 : 0;
          else if (p.source === 'noise') u = 0.06 * this._rand();
        }
        if (this.ping) { u += 0.15; this.ping = 0; }
        const y = m.step(u, p.rg, 0);
        this.yPrev = this.yCur; this.yCur = y; sum += y; cnt++;
      }
      const o = this.ratio >= 1 ? (cnt ? sum / cnt : this.yCur) : this.yPrev + (this.yCur - this.yPrev) * this.acc;
      const v = Math.tanh(gain * o);
      out[s] = v;
      const a = Math.abs(v); if (a > this.peak) this.peak = a;
    }
  }
}

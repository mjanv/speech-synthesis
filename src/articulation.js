// Articulators → area function, phoneme targets, and a tiny phoneme sequencer.
// This is a deliberately simple, hand-tuned geometric model (doc §12), not an
// anatomical one: three constrictions (tongue body, tongue tip, lips) acting on
// a neutral tube in the log-area domain, plus a jaw term and velum port.

import { PROFILE_N, clamp } from './dsp.js';

export const ART_DEFAULT = {
  tbx: 0.55,   // tongue-body constriction place, 0 = glottis … 1 = lips
  tba: 4.0,    // tongue-body constriction area (cm²)
  jaw: 0,      // 0…1, widens the oral cavity
  lips: 4.0,   // lip opening area (cm²)
  ttx: 0.9,    // tongue-tip place
  tta: 8.0,    // tongue-tip constriction area (≥ local area ⇒ inactive)
  velum: 0,    // velopharyngeal port area (cm²)
};
export const SRC_DEFAULT = { voicing: 1, tension: 0.5, aspiration: 0, frication: 0 };

const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const gauss = (x, mu, sigma) => Math.exp(-0.5 * ((x - mu) / sigma) ** 2);

/** Neutral (schwa-like) area function: 1.6 cm² laryngeal tube opening into a 4.2 cm² tract. */
export const neutralArea = (x) => 1.6 + (4.2 - 1.6) * smoothstep(0.03, 0.15, x);

/** Articulatory parameters → PROFILE_N-point area function (cm²), glottis → lips. */
export function areaProfile(art, n = PROFILE_N) {
  const a = { ...ART_DEFAULT, ...art };
  const ln = new Float64Array(n);
  const lnNeutral = (x) => Math.log(neutralArea(x));
  const sigmaB = 0.12;
  const dB = Math.log(Math.max(a.tba, 0.002)) - lnNeutral(a.tbx);
  const comp = dB < 0 ? -0.3 * dB : 0;               // widen the opposite side (volume conservation)
  const xc = clamp(1 - a.tbx, 0.15, 0.85);
  for (let k = 0; k < n; k++) {
    const x = k / (n - 1);
    ln[k] = lnNeutral(x)
      + gauss(x, a.tbx, sigmaB) * dB
      + comp * gauss(x, xc, 0.14)
      + a.jaw * Math.log(1.8) * smoothstep(0.45, 0.9, x);
  }
  const at = (x) => ln[Math.round(clamp(x, 0, 1) * (n - 1))];
  // lips: pull the last centimetre toward the lip area
  const lipT = Math.log(Math.max(a.lips, 0.002)) - at(1);
  // tip: only ever a constriction
  const tipT = Math.min(0, Math.log(Math.max(a.tta, 0.002)) - at(a.ttx));
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const x = k / (n - 1);
    out[k] = Math.max(0.002, Math.exp(ln[k] + gauss(x, 1, 0.05) * lipT + gauss(x, a.ttx, 0.035) * tipT));
  }
  return out;
}

// ── vowels: three corners of the vowel triangle + mixtures ────────────────
const CORNER = {
  i: { tbx: 0.70, tba: 0.35, jaw: 0.0, lips: 4.5 },
  u: { tbx: 0.50, tba: 0.5, jaw: 0.0, lips: 0.22 },
  a: { tbx: 0.33, tba: 1.3, jaw: 1.0, lips: 8.0 },
};
/** Barycentric mix of the corner vowels i, u, a (weights need not sum to 1). */
export function mixVowel(wi, wu, wa) {
  const s = wi + wu + wa || 1;
  wi /= s; wu /= s; wa /= s;
  const lin = (k) => wi * CORNER.i[k] + wu * CORNER.u[k] + wa * CORNER.a[k];
  const log = (k) => Math.exp(wi * Math.log(CORNER.i[k]) + wu * Math.log(CORNER.u[k]) + wa * Math.log(CORNER.a[k]));
  return { tbx: lin('tbx'), tba: log('tba'), jaw: lin('jaw'), lips: log('lips') };
}
// Position of each vowel in the (i, u, a) triangle.
export const VOWEL_MIX = {
  i: [1, 0, 0], u: [0, 1, 0], a: [0, 0, 1],
  e: [0.68, 0, 0.32], o: [0, 0.6, 0.4], E: [0.4, 0, 0.6], O: [0, 0.4, 0.6],
};
export const vowel = (v) => mixVowel(...VOWEL_MIX[v]);

// ── phonemes ──────────────────────────────────────────────────────────────
const V = (v) => ({ ...vowel(v), velum: 0, voicing: 1, frication: 0, aspiration: 0, dur: 170, trans: 60 });
const NEUTRAL = { tbx: 0.55, tba: 4, jaw: 0.1, lips: 4 };
const C_ = (o) => ({ ...NEUTRAL, velum: 0, voicing: 1, frication: 0, aspiration: 0, dur: 90, trans: 40, ...o });
const TIP = (area, x = 0.9) => ({ ttx: x, tta: area });
const BODY = { tbx: 0.62, tba: 0.004 };

export const PHONEMES = {
  a: V('a'), e: V('e'), i: V('i'), o: V('o'), u: V('u'), E: V('E'), O: V('O'),
  '@': { ...NEUTRAL, velum: 0, voicing: 1, frication: 0, aspiration: 0, dur: 110, trans: 60 },
  m: C_({ lips: 0.004, velum: 1.2, tbx: 0.55, tba: 3, trans: 28 }),
  n: C_({ ...TIP(0.004, 0.88), velum: 1.2, trans: 28 }),
  N: C_({ ...BODY, velum: 1.2, dur: 110 }),
  p: C_({ lips: 0.004, voicing: 0, aspiration: 0.6, frication: 1, dur: 80, trans: 25 }),
  b: C_({ lips: 0.004, voicing: 1, frication: 0.8, dur: 70, trans: 25 }),
  t: C_({ ...TIP(0.004, 0.88), voicing: 0, aspiration: 0.6, frication: 1, dur: 80, trans: 25 }),
  d: C_({ ...TIP(0.004, 0.88), voicing: 1, frication: 0.8, dur: 70, trans: 25 }),
  k: C_({ ...BODY, voicing: 0, aspiration: 0.6, frication: 1, dur: 90, trans: 25 }),
  g: C_({ ...BODY, voicing: 1, frication: 0.8, dur: 80, trans: 25 }),
  s: C_({ ...TIP(0.12, 0.915), voicing: 0, frication: 1, dur: 140 }),
  z: C_({ ...TIP(0.12, 0.915), voicing: 1, frication: 0.7, dur: 120 }),
  S: C_({ ...TIP(0.3, 0.82), lips: 1.6, voicing: 0, frication: 1.6, dur: 140 }),
  Z: C_({ ...TIP(0.3, 0.82), lips: 1.6, voicing: 1, frication: 1.1, dur: 120 }),
  f: C_({ lips: 0.12, voicing: 0, frication: 0.8, dur: 120 }),
  v: C_({ lips: 0.12, voicing: 1, frication: 0.5, dur: 100 }),
  h: { inherit: true, voicing: 0, aspiration: 1, frication: 0, dur: 90, trans: 40 },
  l: C_({ ...TIP(0.4, 0.86), dur: 90 }),
  r: C_({ tbx: 0.64, tba: 0.55, lips: 1.8, dur: 100 }),
  w: C_({ tbx: 0.52, tba: 0.5, lips: 0.3, dur: 90, trans: 50 }),
  y: C_({ tbx: 0.70, tba: 0.4, lips: 4.5, dur: 80, trans: 50 }),
  _: { ...NEUTRAL, rest: true, dur: 120, trans: 40 },
};

const PARAM_KEYS = ['tbx', 'tba', 'jaw', 'lips', 'ttx', 'tta', 'velum', 'voicing', 'tension', 'aspiration', 'frication'];
const LOG_KEYS = new Set(['tba', 'lips', 'tta']);
const BASE = { ...ART_DEFAULT, ...SRC_DEFAULT };

/**
 * Parse "h e' l o" into a timeline.  Tokens are space separated phoneme symbols;
 * a trailing ' stresses the token (longer, higher pitch); "_" is a pause.
 * Returns { duration, at(t) → { art…, src…, pressure, f0 } }.
 */
export function makeSequence(text, baseF0 = 120) {
  const tokens = text.trim().split(/\s+/).filter(Boolean).map((tk) => {
    const stress = tk.endsWith("'");
    const sym = stress ? tk.slice(0, -1) : tk;
    return { sym, stress, def: PHONEMES[sym] };
  }).filter((t) => t.def);

  const lead = 80, tail = 120;
  const frames = [];
  let t = lead;
  let prev = { ...BASE };
  for (let idx = 0; idx < tokens.length; idx++) {
    const { def, stress } = tokens[idx];
    let target = { ...BASE, ...def };
    if (def.inherit) {                      // coarticulation: /h/ takes the articulation of the next phoneme
      const next = tokens.slice(idx + 1).find((x) => !x.def.inherit);
      target = { ...BASE, ...(next ? next.def : PHONEMES['@']), ...def };
      target.lips = (next ? next.def : PHONEMES['@']).lips ?? target.lips;
    }
    let dur = (def.dur ?? 100) * (stress ? 1.3 : 1);
    if (idx === 0 && def.voicing === 0 && def.frication >= 1 && def.aspiration) dur = 45;   // utterance-initial voiceless stop: no long silent closure
    if (idx === 0) prev = target;                 // first phoneme: already in position, no sweep from neutral
    frames.push({ t0: t, dur, trans: Math.min(def.trans ?? 60, dur * 0.7), from: prev, to: target, rest: !!def.rest, stress });
    prev = target;
    t += dur;
  }
  const duration = t + tail;

  const frameAt = (ms) => { let fr = frames[0]; for (const f of frames) if (ms >= f.t0) fr = f; return fr; };
  const state = (ms) => {
    const out = {}, fr = frameAt(ms);
    if (!fr) return { ...BASE };
    const k = ms < fr.t0 ? 0 : clamp((ms - fr.t0) / fr.trans, 0, 1), s = k * k * (3 - 2 * k);
    for (const key of PARAM_KEYS) {
      const a = fr.from[key] ?? BASE[key], b = fr.to[key] ?? BASE[key];
      out[key] = LOG_KEYS.has(key) ? Math.exp(Math.log(a) * (1 - s) + Math.log(b) * s) : a + (b - a) * s;
    }
    return out;
  };

  return {
    duration: duration / 1000,
    at(sec) {
      const ms = sec * 1000;
      const out = state(ms);
      // nasal coarticulation: the velum opens ~40 ms before and closes ~40 ms after the nasal consonant
      out.velum = Math.max(out.velum, state(ms + 40).velum, state(ms - 40).velum);
      out.f0 = baseF0 * (1 - 0.12 * (ms / duration)) * (frameAt(ms)?.stress ? 1.15 : 1);
      const fadeIn = clamp((ms - 30) / 25, 0, 1), fadeOut = clamp((duration - ms) / 100, 0, 1);
      out.pressure = Math.min(fadeIn, fadeOut) * (frameAt(ms)?.rest ? 0 : 1);
      return out;
    },
  };
}

// A complete vowel synthesiser in one file: glottal source → Kelly–Lochbaum tube → WAV.
//   node examples/05-vowel-to-wav.mjs a      → vowel-a.wav   (also i, u)
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const FS = 44100, FI = 2 * FS;                   // the tube runs at 2·fs: Δx = c/FI = 0.40 cm, 44 sections = 17.5 cm
const VOWELS = {                                 // area functions (cm²), 44 sections, glottis → lips
  a: [1.55, 1.53, 1.78, 2.24, 2.7, 2.97, 2.89, 2.59, 2.28, 2, 1.75, 1.56, 1.42, 1.35, 1.33, 1.36, 1.47, 1.63, 1.87, 2.18, 2.56, 3.03, 3.58, 4.19, 4.83, 5.49, 6.14, 6.74, 7.3, 7.77, 8.16, 8.45, 8.66, 8.78, 8.82, 8.8, 8.7, 8.53, 8.3, 8.1, 7.99, 8, 8.03, 8.02],
  i: [1.75, 1.84, 2.29, 3.18, 4.32, 5.48, 6.32, 6.83, 7.33, 7.82, 8.25, 8.57, 8.75, 8.73, 8.52, 8.1, 7.51, 6.79, 5.95, 5.08, 4.19, 3.35, 2.59, 1.94, 1.42, 1.04, 0.76, 0.57, 0.45, 0.39, 0.36, 0.36, 0.4, 0.48, 0.6, 0.79, 1.05, 1.39, 1.79, 2.26, 2.79, 3.35, 3.9, 4.34],
  u: [1.6, 1.63, 1.95, 2.57, 3.29, 3.9, 4.17, 4.16, 4.1, 4, 3.85, 3.63, 3.34, 3, 2.62, 2.23, 1.87, 1.56, 1.31, 1.13, 1.01, 0.96, 0.96, 1.01, 1.13, 1.31, 1.56, 1.87, 2.23, 2.62, 3, 3.34, 3.63, 3.85, 4, 4.09, 4.12, 4.03, 3.68, 2.88, 1.83, 0.89, 0.41, 0.24],
};

export function synthVowel(name, seconds = 1, f0 = 120) {
  const A = VOWELS[name], n = A.length;
  // tube state and lip radiation filter (Flanagan R–L load, bilinear)
  const R = new Float64Array(n), L = new Float64Array(n), R2 = new Float64Array(n), L2 = new Float64Array(n);
  const RN = 128 / (9 * Math.PI ** 2), tau = (8 * Math.sqrt(A[n - 1] / Math.PI)) / (3 * Math.PI * 35000), k = 2 * FI * tau, d0 = (RN + 1) * k + RN;
  const lb0 = ((RN - 1) * k - RN) / d0, lb1 = (-(RN - 1) * k - RN) / d0, la1 = (RN - (RN + 1) * k) / d0;
  let lx = 0, ly = 0, uLast = 0, phase = 0;
  const g = 0.9985, tp = 0.39, tn = 0.16;        // loss per section; glottal pulse opening/closing fractions
  const out = new Float32Array(Math.round(seconds * FS));
  for (let s = 0; s < out.length; s++) {
    const t = s / FS, env = Math.min(1, t / 0.03, (seconds - t) / 0.08);
    let acc = 0;
    for (let sub = 0; sub < 2; sub++) {          // two tube ticks per output sample
      phase += (f0 * (1 + 0.02 * Math.sin(2 * Math.PI * 5.5 * t))) / FI; if (phase >= 1) phase -= 1;
      const gl = phase < tp ? 0.5 * (1 - Math.cos((Math.PI * phase) / tp)) : phase < tp + tn ? Math.cos((0.5 * Math.PI * (phase - tp)) / tn) : 0;
      const x = env * gl, rg = 0.97 - 0.37 * gl; // glottis leakier when open
      R2[0] = g * ((x * (1 + rg)) / (2 * A[0]) + rg * L[0]);
      for (let j = 1; j < n; j++) { const w = ((A[j - 1] - A[j]) / (A[j - 1] + A[j])) * (R[j - 1] - L[j]); R2[j] = g * (R[j - 1] + w); L2[j - 1] = g * (L[j] + w); }
      const aL = R[n - 1], yL = lb0 * aL + lb1 * lx - la1 * ly; lx = aL; ly = yL;
      L2[n - 1] = g * yL; R.set(R2); L.set(L2);
      const u = A[n - 1] * (aL - yL); acc += u - uLast; uLast = u;
    }
    out[s] = acc / 2;                            // average the two ticks (crude decimation)
  }
  let peak = 0; for (const v of out) peak = Math.max(peak, Math.abs(v));
  return out.map((v) => (0.8 * v) / peak);
}

export function wav(samples, fs = FS) {          // 16-bit mono PCM
  const b = Buffer.alloc(44 + 2 * samples.length);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 2 * samples.length, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(fs, 24);
  b.writeUInt32LE(2 * fs, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(2 * samples.length, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + 2 * i));
  return b;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const name = process.argv[2] ?? 'a';
  writeFileSync(`vowel-${name}.wav`, wav(synthVowel(name)));
  console.log(`wrote vowel-${name}.wav`);
}

// Small FFT + analysis helpers for tests.
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const a = i + k, b = i + k + len / 2;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}

/** Magnitude spectrum (Hann-windowed) of a real signal; returns {freqs, mag}. */
export function spectrum(x, fs, window = true) {
  let n = 1; while (n < x.length) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < x.length; i++) re[i] = x[i] * (window ? 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1)) : 1);
  fft(re, im);
  const half = n / 2;
  const freqs = new Float64Array(half), mag = new Float64Array(half);
  for (let i = 0; i < half; i++) { freqs[i] = (i * fs) / n; mag[i] = Math.hypot(re[i], im[i]); }
  return { freqs, mag };
}

export const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

/** Fundamental via normalised autocorrelation; returns {f0, strength}. */
export function pitch(x, fs, fmin = 60, fmax = 500) {
  let e0 = 0; for (const v of x) e0 += v * v;
  let best = 0, bestLag = 0;
  for (let lag = Math.floor(fs / fmax); lag <= Math.floor(fs / fmin); lag++) {
    let s = 0; for (let i = 0; i + lag < x.length; i++) s += x[i] * x[i + lag];
    if (s > best) { best = s; bestLag = lag; }
  }
  return { f0: fs / bestLag, strength: best / e0 };
}

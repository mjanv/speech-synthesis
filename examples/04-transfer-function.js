// Frequency response of a lossless tube by chain (ABCD) matrices, ideal open lips,
// glottis = flow source with reflection rg. Returns |U_lips / U_glottis| for each frequency.
// dx: section length in cm (Δx = c/fi for the Kelly–Lochbaum tube); c in cm/s.
export function tubeResponse(areas, dx, rg, freqs, c = 35000) {
  return freqs.map((f) => {
    const th = (2 * Math.PI * f * dx) / c, cs = Math.cos(th), sn = Math.sin(th);
    let pr = 0, pi = 0, ur = 1, ui = 0;                          // at the lips: p = 0, U = 1
    for (let i = areas.length - 1; i >= 0; i--) {                // propagate towards the glottis
      const A = areas[i];                                        // p' = cos·p + j(sin/A)·U,  U' = j(A·sin)·p + cos·U
      [pr, pi, ur, ui] = [cs * pr - (sn / A) * ui, cs * pi + (sn / A) * ur, cs * ur - A * sn * pi, cs * ui + A * sn * pr];
    }
    const Yg = (areas[0] * (1 - rg)) / (1 + rg);                // source admittance from rg
    return 1 / Math.hypot(ur + Yg * pr, ui + Yg * pi);
  });
}

// Peak picking: local maxima of the response = formants.
export function formants(freqs, mag) {
  const out = [];
  for (let i = 1; i < mag.length - 1; i++) if (mag[i] > mag[i - 1] && mag[i] >= mag[i + 1]) out.push(freqs[i]);
  return out;
}

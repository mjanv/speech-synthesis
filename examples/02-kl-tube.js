// Kelly–Lochbaum tube: per-section loss, radiating lips (Flanagan piston), Norton glottis,
// areas and glottal reflection may change at any time. No nasal branch, no noise source.
// fi: tick rate (Hz); n sections of length Δx = c / fi each (c = 350 m/s).
export function klTube(fi, n) {
  const R = new Float64Array(n), L = new Float64Array(n), R2 = new Float64Array(n), L2 = new Float64Array(n);
  let A = new Float64Array(n).fill(4), lb0 = -1, lb1 = -1, la1 = 0, lx = 0, ly = 0, uLast = 0;
  const RN = 128 / (9 * Math.PI ** 2);           // Flanagan piston-in-baffle load
  return {
    setAreas(areas) {                            // cm², glottis → lips; may change every block
      A = Float64Array.from(areas);
      const tau = (8 * Math.sqrt(A[n - 1] / Math.PI)) / (3 * Math.PI * 35000), k = 2 * fi * tau, d0 = (RN + 1) * k + RN;
      lb0 = ((RN - 1) * k - RN) / d0; lb1 = (-(RN - 1) * k - RN) / d0; la1 = (RN - (RN + 1) * k) / d0;
    },
    step(x, rg, g = 0.9985) {                    // x: glottal flow; rg: glottal reflection; g: loss per section
      R2[0] = g * ((x * (1 + rg)) / (2 * A[0]) + rg * L[0]);             // glottis (Norton source)
      for (let j = 1; j < n; j++) {                                         // junctions
        const w = ((A[j - 1] - A[j]) / (A[j - 1] + A[j])) * (R[j - 1] - L[j]);
        R2[j] = g * (R[j - 1] + w); L2[j - 1] = g * (L[j] + w);
      }
      const aL = R[n - 1], yL = lb0 * aL + lb1 * lx - la1 * ly; lx = aL; ly = yL;   // lips: Γ(z)
      L2[n - 1] = g * yL;
      R.set(R2); L.set(L2);
      const u = A[n - 1] * (aL - yL), y = u - uLast; uLast = u;                    // radiated ≈ dU/dt
      return y;
    },
  };
}

// Lossless tube as an all-pole IIR filter (Levinson step-up from the area function).
// areas: section areas, glottis → lips (any unit); rg: glottal reflection (0…1).
// Ideal open lips. One sample = one round trip per section, so fs = N·c / (2L).
// Returns x[n] (glottal flow) → y[n] (radiated pressure, up to a gain and a delay).
export function allPoleTube(areas, rg) {
  const N = areas.length;
  let a = [1];                                   // step-up recursion, lips → glottis
  for (let m = 1; m <= N; m++) {
    const i = N - m - 1;
    const k = m < N ? (areas[i + 1] - areas[i]) / (areas[i + 1] + areas[i]) : rg;
    const b = [...a, 0];
    for (let j = 1; j <= m; j++) b[j] += k * a[m - j];
    a = b;
  }
  const u = new Float64Array(N);                 // u[j-1] = lip flow u[n-j]
  let last = 0;
  return (x) => {
    let v = x;
    for (let j = 1; j <= N; j++) v -= a[j] * u[j - 1];   // u[n] = x[n] − Σ a_j u[n−j]
    u.copyWithin(1, 0); u[0] = v;
    const y = v - last; last = v;                          // lip radiation ≈ d/dt
    return y;
  };
}

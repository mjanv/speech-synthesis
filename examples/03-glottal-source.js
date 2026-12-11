// Rosenberg-type glottal flow pulse train, normalised to peak 1.
// tension 0 = breathy (long open phase) … 1 = pressed (short open phase).
// Call the returned function once per sample; pass f0 to change the pitch on the fly.
export function glottalSource(fs, tension = 0.5) {
  const oq = 0.85 - 0.45 * tension, sq = 2 + tension;            // open quotient, speed quotient
  const tp = (oq * sq) / (1 + sq), tn = oq / (1 + sq);           // opening and closing fractions of a period
  let phase = 0;
  return (f0) => {
    phase += f0 / fs; if (phase >= 1) phase -= 1;
    if (phase < tp) return 0.5 * (1 - Math.cos((Math.PI * phase) / tp));
    if (phase < tp + tn) return Math.cos((0.5 * Math.PI * (phase - tp)) / tn);
    return 0;                                                     // closed phase
  };
}

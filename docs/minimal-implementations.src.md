# Minimal implementations

Small, **self-contained** implementations of the acoustic tube model, glottal flow x[n] → radiated pressure y[n]. Each file in `examples/` has no imports and can be copied anywhere. They are not simplified sketches: `test/examples.test.js` checks each one against the tested code of the synthesiser in `src/`, to about 1e-12.

The theory behind every line is in the [main document](acoustic-tube-model.md); section numbers below refer to it.

> This page is generated from the files: `node docs/make-minimal-doc.mjs`. Edit the files in `examples/` or the template `docs/minimal-implementations.src.md`, never the generated `.md`.

## Which one?

| need | use | per-sample cost | constraints |
|---|---|---|---|
| fixed vowel shape, smallest code, LPC-style analysis | **1 · all-pole tube** | N multiply-adds | lossless, ideal open lips, fs = N·c/2L, shape must not change while running |
| real synthesis: losses, radiating lips, moving articulators | **2 · Kelly–Lochbaum tube** | ≈ 3N operations | any fs (N follows from the length), no nasal, no noise |
| an excitation | **3 · glottal source** | a few operations | Rosenberg pulse, no aerodynamics |
| formants of a shape without simulating | **4 · transfer function** | N complex 2×2 products per frequency | lossless, ideal open lips |
| hear it | **5 · vowel → WAV** | 1 + 2 + lip filter in one script | /a/, /i/, /u/ |

---

## 1 · All-pole tube (Levinson step-up)

With one sample per round trip through a section, the lossless tube with an ideal open end is exactly an all-pole filter of order N (theory §7.5):

* reflection coefficients from the areas, starting at the lips: k<sub>m</sub> = (A<sub>i+1</sub> − A<sub>i</sub>)/(A<sub>i+1</sub> + A<sub>i</sub>) for the junction between sections i and i+1, with i = N − m − 1; the last one is the glottis, k<sub>N</sub> = r<sub>g</sub>;
* step-up recursion A<sub>m</sub>(z) = A<sub>m−1</sub>(z) + k<sub>m</sub> z⁻¹ Ã<sub>m−1</sub>(z), where Ã is A with its coefficients reversed;
* lip flow u[n] = x[n] − Σ a<sub>j</sub> u[n−j], radiated pressure y[n] = u[n] − u[n−1].

{{code:examples/01-all-pole-tube.js}}

```js
const f = allPoleTube([1.6, 1.4, 1.3, 2.2, 4.8, 7.8, 8.7, 8.0], 0.9);   // /a/-like, 8 sections → fs = 8·35000/35 = 8 kHz
const y = x.map(f);
```

* **Sample rate.** fs = N·c/(2L): about 1 kHz per section for a 17.5 cm tract. For 48 kHz you need N ≈ 48, or resample.
* **What is dropped.** The constant gain Π(1 + ρ<sub>i</sub>) and the pure delay z<sup>−N/2</sup> (theory §7.5); neither changes the spectrum's shape.
* **Do not move the shape while it runs.** The direct-form coefficients change abruptly and the filter can click or misbehave; use the lattice form or the Kelly–Lochbaum tube for moving articulators.

---

## 2 · Kelly–Lochbaum tube

The time-domain tube as the synthesiser runs it: right- and left-going waves R, L with one tick of delay per section each way (Δx = c/f<sub>i</sub>), one-multiplier junctions, the glottis as a Norton source, the lips as Flanagan's radiation load.

{{code:examples/02-kl-tube.js}}

| lines | physics | theory |
|---|---|---|
| `R`, `L` | right- and left-going pressure waves; one array element = one tick of delay | §6.2 |
| `R2[0] = …` | glottis: injects (1 + r<sub>g</sub>)/(2A₁)·x and reflects the returning wave with r<sub>g</sub> | (8.1) |
| junction loop | w = r·(a − b), d = a + w, c′ = b + w with r = (A<sub>j−1</sub> − A<sub>j</sub>)/(A<sub>j−1</sub> + A<sub>j</sub>) | (5.1) |
| `setAreas` | lip reflectance Γ(z) = (b₀ + b₁z⁻¹)/(1 + a₁z⁻¹), bilinear transform of the parallel R–L load | §8.2 |
| `g` | frequency-independent loss per section; 0.9985 ≈ 46 Hz of bandwidth at f<sub>i</sub> = 96 kHz (B = d·f<sub>i</sub>/π) | §10.2 |
| `u`, `y` | lip volume velocity A·(p⁺ − p⁻), then d/dt for the radiated pressure | (4.0), §8.2 |

```js
const t = klTube(96000, 48);            // 48 sections × 0.365 cm = 17.5 cm
t.setAreas(areas);                      // call again whenever the shape changes
for (let n = 0; n < x.length; n++) y[n] = t.step(x[n], 0.9);
// audio at 48 kHz: two ticks per output sample, then average or low-pass and decimate
```

---

## 3 · Glottal source

The Rosenberg-type pulse used everywhere in this project (theory §12.1): a raised-cosine opening, a quarter-cosine closing, a closed phase. The jump of the derivative at closure gives the −12 dB/octave source slope.

{{code:examples/03-glottal-source.js}}

```js
const src = glottalSource(96000, 0.5);
for (let n = 0; n < N; n++) y[n] = t.step(0.8 * src(120), 0.9);   // 120 Hz voice into the tube of §2
```

---

## 4 · Transfer function (chain matrices)

The frequency response of the same lossless tube, from the 2×2 section matrices of theory §4.2, propagated from the lips (p = 0, U = 1) to the glottis, with the source admittance Y<sub>g</sub> = A₁(1 − r<sub>g</sub>)/(1 + r<sub>g</sub>) (theory §9.1). It gives the formants of a shape without simulating anything, and serves as a reference for 1 and 2.

{{code:examples/04-transfer-function.js}}

```js
const freqs = Array.from({ length: 4000 }, (_, i) => i + 1);
const F = formants(freqs, tubeResponse(new Array(48).fill(4), 35000 / 96000, 0.95, freqs));
// → ≈ [500, 1500, 2500, 3500]: the quarter-wave resonator, c / 4L
```

---

## 5 · A complete vowel synthesiser, one file

Source + tube + radiating lips + WAV writer, with nothing imported but Node's `fs`. The glottal reflection follows the pulse (leakier while the glottis is open, theory §8.1), with a little vibrato and an attack/release envelope.

```bash
node examples/05-vowel-to-wav.mjs a     # writes vowel-a.wav (also i, u)
```

{{code:examples/05-vowel-to-wav.mjs}}

---

## 6 · Extensions (fragments for §2)

These are not standalone; they are the pieces of `src/dsp.js` to add to the Kelly–Lochbaum loop, with the same variable names.

**Nasal branch: three-port velum junction** (theory §11.1). At the oral junction `jv` (≈ 45 % of the way from the glottis), replace the ordinary junction by:

```js
// nasal tube: arrays Rm, Lm, Rm2, Lm2 of M sections, areas An (An[0] = velum port), loss gm
if (j === jv) {
  const a = R[j - 1], b = L[j], c = Lm[0], A1 = A[j - 1], A2 = A[j], A3 = An[0];
  const pJ = (2 * (A1 * a + A2 * b + A3 * c)) / (A1 + A2 + A3);   // common pressure, flows sum to zero
  R2[j] = g * (pJ - b); L2[j - 1] = g * (pJ - a); Rm2[0] = gm * (pJ - c);
}
// then run the nasal tube exactly like the oral one (junctions 1…M−1, a radiation filter at the
// nostrils) and add its flow An[M−1]·(aN − yN) to u before the difference.
```

**Turbulence: series pressure source** at junction `j`, just downstream of the narrowest section (theory §12.2):

```js
const w1 = A[j - 1] / (A[j - 1] + A[j]);
R2[j] += g * ps * w1;              // pressure jump p_R − p_L = ps, flow continuous
L2[j - 1] -= g * ps * (1 - w1);
// ps = gain · Po^1.5 · √Ac · max(0, 1 − Ac / 0.5) · (high-passed noise)
```

**Intra-oral pressure** (one state, once per block of duration dt; theory §12.2), which makes plosive bursts and damps voicing during closures:

```js
po += dt * (50 * (Plung - po) - 400 * (Amin + 0.5 * Aport) * po);
const voicingGain = 1 - 0.85 * po / Plung;
```

---

## Porting notes

* **State.** The whole tube state is two arrays of N numbers plus two numbers for the lip filter; the all-pole version keeps N past outputs. Nothing is allocated per sample.
* **Precision.** Double precision is comfortable everywhere. In single precision the lattice and Kelly–Lochbaum forms are robust (|r| < 1 at every junction); the direct form of §1 gets sensitive above order ~20.
* **Per-sample loops.** These are tight numeric loops: C, Rust, Zig, WebAssembly or JavaScript (V8 compiles these well) all run them in real time with a large margin (≈ 22 MFLOP/s for N = 48 at 96 kHz, theory §6.6). On the BEAM (Elixir/Erlang), per-sample loops in pure Elixir are slow; use Nx, a NIF, or render offline.

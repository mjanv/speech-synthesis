# Acoustic tube

A playable Kelly–Lochbaum vocal-tract synthesiser: glottal source, 48-section oral waveguide, nasal branch, turbulence noise, radiation filters. Runs in the browser (AudioWorklet), no dependencies.

```bash
npm run serve        # python3 -m http.server 8000
```

Open <http://localhost:8000>, click once (browsers need a gesture to start audio).

- **Vowel triangle**: press and drag. Hold `Space`, or play pitches on the `A`–`L` row (`↑`/`↓` octave).
- **Tract**: drag on the tube to sculpt the area function freehand. Colour is pressure, orange curve in the spectrum is the analytic transfer function of the current shape.
- **Say something**: type phonemes (`h e' l o`) or use the chips. Consonant buttons play consonant + last vowel.
- **Sliders**: tongue body / tip, jaw, lips, velum, pitch, tension, breathiness, frication, tract length.

**The tube as a digital filter** (`filters.html`): six scenes for the DSP view — the all-pole lattice with samples moving through the z⁻¹ boxes, impulse response converging to the frequency response, poles in the z-plane with |H| drawn from pole distances, pole radius ↔ bandwidth and |k| < 1 ↔ stability, the Levinson step-up building A(z) section by section, and LPC recovering a tube from a synthesised vowel.

**Waves in a tube** (`waves.html`): seven slow-motion scenes with a single sinusoid — a travelling wave, echoes at open/closed ends and at a change of width, echoes lining up into resonance, standing waves, the resonance curve measured by a frequency sweep (dots) against theory (curve), and how a constriction moves the formants. Visual only.

**Speech sounds** (`sounds.html`): a page per family of sounds (vowels, nasals, plosives, fricatives, approximants, /h/): for each sound the tube shape, the exact filter (peaks and zeros), a spectrogram of a syllable synthesised live, and a play button; plus what the model does not cover.

**Tube lab** (`lab.html`): a bare tube of any number of sections, 1 to 64, each with its own area. Not speech: drag the columns, ping the tube, hold a pulse/click/noise source, change the end conditions (glottal reflection, radiating / open / absorbing lips) and the section length Δx. The orange curve is the analytic transfer function; the lane under the tube shows every reflection coefficient r<sub>i</sub>.

Minimal self-contained implementations (all-pole tube, Kelly–Lochbaum loop, glottal source, transfer function, one-file vowel → WAV): `examples/`, documented in [docs/minimal-implementations.md](docs/minimal-implementations.md) (`npm run docs` regenerates it).

Theory and full derivations: [docs/index.html](docs/index.html) (rendered, KaTeX) or the raw [Markdown](docs/acoustic-tube-model.md).

```bash
npm test             # 45 tests, node:test, no dependencies
```

| File | Role |
|---|---|
| `src/dsp.js` | `TractModel` (KL waveguide), `Voice` (source + tract + smoothing) |
| `src/analytic.js` | chain-matrix transfer function, reference for the tests and the UI curve |
| `src/articulation.js` | articulators → area function, phoneme table, sequencer |
| `src/processor.js` | AudioWorklet wrapper |
| `filters.html`, `src/filters.js`, `src/filters-core.js` | digital-filter scenes; the core (areas ↔ k, step-up/down, lattice, Levinson, roots) is tested |
| `waves.html`, `src/waves.js` | slow-motion wave scenes |
| `sounds.html`, `src/sounds.js` | the sounds page (cards generated from `src/`) |
| `src/lab-dsp.js`, `src/lab-processor.js`, `src/lab.js`, `lab.html` | the tube lab (any N, free areas, no nasal branch) |
| `src/app.js`, `index.html` | UI |
| `docs/figures/make-figures.mjs` | generates the SVG schematics of the doc (`node docs/figures/make-figures.mjs`) |

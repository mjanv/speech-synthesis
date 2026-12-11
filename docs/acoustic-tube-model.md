# The acoustic tube model of speech production

Derivation of the Kelly–Lochbaum (KL) vocal-tract waveguide as implemented in this repository, from the linearised fluid equations to the sample-by-sample update loop. Written for a reader fluent in linear systems, z-transforms and transmission lines, and not necessarily in acoustics: **§0 explains the idea with no acoustics and one hand-worked example; §3–§13 then derive everything step by step.**

Every equation here has a counterpart in `src/dsp.js` (time-domain simulation), `src/analytic.js` (frequency-domain reference) or `src/articulation.js` (area-function model). Section 15 maps one to the other. The test-suite checks that the time-domain simulation and the frequency-domain chain-matrix analysis agree (§9.5).

Math renders on GitHub, VS Code (Markdown Preview Enhanced / built-in KaTeX) and Obsidian.

**Code:** small self-contained implementations (all-pole tube, Kelly–Lochbaum loop, glottal source, transfer function, a one-file vowel synthesiser) are on the companion page [Minimal implementations](minimal-implementations.md).

---

## Contents

0. [The big picture (start here)](#0-the-big-picture-start-here)
1. [Notation](#1-notation)
2. [Physical assumptions](#2-physical-assumptions)
   - 2b. [The source–filter model (Fant 1960)](#2b-the-sourcefilter-model-fant-1960)
3. [Acoustic equations in a duct](#3-acoustic-equations-in-a-duct)
4. [Uniform tube](#4-uniform-tube)
5. [Piecewise-constant area function](#5-piecewise-constant-area-function)
6. [Kelly–Lochbaum discretisation](#6-kellylochbaum-discretisation)
7. [Z-domain: resonances, all-pole form, LPC](#7-z-domain-resonances-all-pole-form-lpc)
8. [Boundary conditions: glottis and lips](#8-boundary-conditions-glottis-and-lips)
9. [Frequency-domain reference (chain matrices)](#9-frequency-domain-reference-chain-matrices)
10. [Losses](#10-losses)
11. [Nasal branch](#11-nasal-branch)
12. [Sources: voice and turbulence](#12-sources-voice-and-turbulence)
13. [Perturbation theory: what moves a formant](#13-perturbation-theory-what-moves-a-formant)
14. [The articulatory layer](#14-the-articulatory-layer)
15. [Implementation notes and code map](#15-implementation-notes-and-code-map)
16. [What the model leaves out](#16-what-the-model-leaves-out)
17. [References](#17-references)

---

## 0. The big picture (start here)

This section needs no acoustics. It explains what the model is, why it works, and how the rest of the document is organised. Everything stated here is derived later.

### 0.1 Speech as source + filter

A voice has two physically separate parts.

* **The source.** The vocal folds (in the larynx, at the bottom of the throat) open and close about 100–250 times per second and chop the airflow from the lungs into a train of small puffs. Alone, that is a buzz: a harmonic series whose spacing is the pitch $f_0$. For a few sounds (whispers, /s/, /f/, the burst of /t/) the source is instead turbulent air hissing through a narrow gap.
* **The filter.** The throat, mouth and (optionally) nose form an air-filled duct of changing width, about 17 cm long. A duct *selects frequencies*: it resonates at some and not at others, like blowing across a bottle. The resonances are called **formants** (F1, F2, F3, …). They sit at roughly 500, 1500, 2500 Hz for a neutral duct, and move as the tongue, jaw and lips change the duct's shape. Different formant patterns are different vowels.

Pitch comes from the source; vowel identity comes from the filter. The two are nearly independent, which is why you can sing the same vowel at any pitch. This is the **source–filter model** of speech (Fant 1960), the framework of almost all speech coding, recognition and synthesis; §2b develops it with its equations.

This project builds the filter from physics instead of fitting its response. We write down how sound travels along a duct with a given shape, and let the formants fall out. Moving the tongue is then moving a number in an array.

### 0.2 Why a tube?

At speech frequencies the wavelength is long: at 500 Hz it is 70 cm, at 4 kHz it is still 9 cm. The duct is about 2–3 cm wide. A wave much longer than the duct is wide cannot "see" its cross-section shape; it only travels back and forth along the axis. The sound field then depends on one space coordinate, $x$, and one number per position, the **cross-section area** $A(x)$. That is the whole idea of an **acoustic tube model**: replace the head by $A(x)$ for $0\le x\le L$.

### 0.3 Three ideas that carry everything

**Idea 1: waves go both ways, and changes of width cause echoes.** Inside the tube a pressure wave travels to the right (toward the lips) and another to the left (toward the glottis). Where the width changes, part of an arriving wave carries on and part bounces back. If you have seen a rope change from thin to thick, or a transmission line change impedance, it is the same thing. The fraction reflected is a single number between $-1$ and $+1$, the **reflection coefficient**,
$$r=\frac{A_{\text{before}}-A_{\text{after}}}{A_{\text{before}}+A_{\text{after}}}.$$
A wide opening after a narrow tube gives a negative $r$ (the echo is upside-down); a narrowing gives positive $r$. A fully open end is $r=-1$, a closed end $r=+1$.

**Idea 2: resonance is echoes that line up.** A wave leaves the glottis, runs to the lips, flips sign there (open end, $r=-1$), runs back, and reflects off the nearly closed glottis ($r\approx+1$). After a full round trip of $2L/c$ seconds plus the sign flip, a wave of the right frequency arrives in step with the next wave and they add. That condition gives the quarter-wave formula $F_n=(2n-1)\,c/4L$, i.e. 500, 1500, 2500 Hz for $L=17.5$ cm. Echoes reinforcing each other *is* a formant.

**Idea 3: chop the tube into slices a wave crosses in exactly one sample.** Cut the tube into $N$ slices of length $\Delta x=c/f_i$, where $f_i$ is the sample rate. A wave crosses a slice in one sample, so each slice is *a delay of one sample in each direction* and each boundary between slices is a tiny **two-input, two-output filter with one multiplier** (the reflection coefficient). Wire them in a row and you have a digital filter structure — the **Kelly–Lochbaum ladder** — which in DSP vocabulary is a lattice filter. No numerical approximation of derivatives is involved: for a tube made of straight slices, this structure *is* the exact solution, sampled.

### 0.4 The pipeline

![Signal path of the synthesiser](figures/01-pipeline.svg)

Each box is a few lines of code (`src/dsp.js`) and a section of this document.

### 0.5 A complete worked example: two sections, by hand

Take two cylindrical sections, areas $A_1=1$ and $A_2=3$ (arbitrary units), glottis on the left, lips on the right. Choose the simplest ends: the glottis is closed (reflection $r_g=+1$) and the lips are an ideal open end ($\Gamma=-1$).

*The junction.* $r=\dfrac{A_1-A_2}{A_1+A_2}=\dfrac{1-3}{1+3}=-\tfrac12$. A wave of amplitude $a=1$ arriving from the narrow side produces (equations (5.1) below) a transmitted wave $d=(1+r)a=0.5$ and a reflected wave $c'=r\,a=-0.5$.

*Check with energy.* The power carried by a wave of amplitude $w$ in a section of area $A$ is proportional to $A\,w^2$. Arriving: $1\cdot1^2=1$. Reflected: $1\cdot0.5^2=0.25$. Transmitted: $3\cdot0.5^2=0.75$. Sum out $=1$ = in. ✓ Nothing is created or lost.

*The simulation.* Let $R_1,L_1$ be the right- and left-going waves in section 1 and $R_2,L_2$ in section 2, at the ends where they arrive at junctions. At each tick, (i) the junction computes new outgoing waves from the arriving ones, (ii) the glottis reflects $L_1$ into $R_1$ (since $r_g=1$), (iii) the lips reflect $R_2$ into $L_2$ with a sign flip. Put a single unit puff into the glottis at tick 1:

| tick | $R_1$ | $L_1$ | $R_2$ | $L_2$ | power $\sum A\,w^2$ | what happened |
|---|---|---|---|---|---|---|
| 1 | 1 | 0 | 0 | 0 | 1 | the puff, travelling right |
| 2 | 0 | −0.5 | 0.5 | 0 | 1 | at the step: 0.5 passes, −0.5 returns |
| 3 | −0.5 | 0 | 0 | −0.5 | 1 | −0.5 reflected off glottis; 0.5 flipped at the lips |
| 4 | 0 | −0.5 | −0.5 | 0 | 1 | both travel on, now with negative sign |
| 5 | −0.5 | 0 | 0 | 0.5 | 1 | glottis reflects again; lips flip a second time |
| 6 | 0 | 1 | 0 | 0 | 1 | the two halves merge at the step into one wave |
| 7 | 1 | 0 | 0 | 0 | 1 | identical to tick 1 |

The state repeats every 6 ticks, so the tube rings with period $6/f_i$, i.e. at $f_i/6$ and its odd harmonics. For a *uniform* tube with the same ends the same bookkeeping gives a period of $4N=8$ ticks, i.e. $f_i/8=f_i/(4N)$: the quarter-wave resonance of §0.3. Power stays exactly 1 at every tick, because the structure is lossless. (`test/hand-example.test.js` reproduces this table digit for digit.)

That is the entire method. Real tubes have 48 sections instead of 2, plus a leaky glottis, radiating lips, losses and a nasal side branch; the rest of the document derives each of those.

### 0.6 A dictionary for the signal-processing reader

| Acoustic tube | Digital filter |
|---|---|
| section of tube | one sample of delay each way |
| reflection coefficient $r_i$ | lattice (PARCOR) coefficient $k_i=-r_i$ |
| resonance / formant | pole pair near the unit circle |
| formant bandwidth | pole radius (losses) |
| nasal side-branch | introduces zeros (anti-formants) |
| glottal source | excitation signal |
| radiation at the lips | $\approx$ differentiator (+6 dB/oct) |
| area function $A(x)$ | the coefficients of the all-pole filter, via the Schur/Levinson recursion |
| tract length $L$ | overall frequency scale: all formants $\propto1/L$ |

### 0.7 Phonetics in six lines

* **Glottis**: the gap between the vocal folds. **Larynx**: the box around it. **Pharynx**: the throat above it. **Velum**: the soft palate, a valve to the nose.
* **Vowel**: voiced sound with an open tract; defined by F1 (high $\leftrightarrow$ low tongue) and F2 (front $\leftrightarrow$ back tongue). /i/ = "ee", /a/ = "ah", /u/ = "oo".
* **Plosive** (/p t k b d g/): complete closure, pressure builds, release makes a burst. **Fricative** (/s ʃ f z/): narrow constriction, turbulent hiss. **Nasal** (/m n ŋ/): closure in the mouth, velum open, sound leaves through the nose.
* **Voiced / voiceless**: with / without vocal-fold vibration.

### 0.8 How to read the rest

* **Just the idea:** §0, then §4.3 (the neutral vowel), §6 (the algorithm), §9 (what the formants do).
* **Full derivations in order:** §3 (from air to the wave equation), §4 (one tube), §5 (steps in the tube), §6 (the algorithm), §7 (z-domain view), §8 (ends), §9 (frequency domain), §10 (losses), §11 (nose), §12 (sources), §13 (what moves a formant).
* **What is physics and what was tuned by ear:** §3–§9 are physics; §10.2, §12.2 and §14 are engineering choices and say so.
* Every derivation ends with a boxed result; each is numbered and referred to by number later.

### 0.9 How accurate is it?

Formants of the vowels come out within roughly 10–20 % of measured averages (§14.2); the time-domain simulation reproduces its own chain-matrix analysis to 0.5 % (§9.5). Consonants are rougher, since they rely on aerodynamics that are only sketched (§12.2, §16).

---

## 1. Notation

| Symbol | Meaning | Unit |
|---|---|---|
| $x$ | distance along the tract axis, glottis $x=0$, lips $x=L$ | cm |
| $A(x)$ | cross-section area | cm² |
| $p(x,t)$ | acoustic pressure (deviation from ambient) | Pa |
| $u(x,t)$, $U=Au$ | particle velocity, volume velocity | cm/s, cm³/s |
| $\rho_0$, $c$ | ambient density, speed of sound | 1.14 kg/m³, ≈ 350 m/s (35 °C, moist) |
| $Z_0=\rho_0c/A$, $Y_0=1/Z_0$ | characteristic impedance / admittance of a section | |
| $p^+,p^-$ | right-going / left-going pressure waves ($p=p^++p^-$) | |
| $\Delta x$, $\tau$ | section length, sample period, $\tau=\Delta x/c$ | |
| $f_i$ | internal sample rate of the tract, $f_i=1/\tau$ | Hz |
| $r_i$ | reflection coefficient at the junction between sections $i-1$ and $i$ | |
| $r_g$, $\Gamma(z)$ | glottal reflection coefficient, lip reflectance | |
| $\theta=\omega\tau$ | electrical length of one section | rad |

In the code the impedance scale is normalised to $\rho_0c=1$, so $Y_0=A$ and $U=A(p^+-p^-)$. Frequencies $F_n$ are resonances of the tract; "formant" means a peak of the radiated spectrum envelope.

---

## 2. Physical assumptions

1. **Plane-wave (one-dimensional) propagation.** Above the cut-off of the first transverse mode, sound in a duct is no longer a function of $x$ alone. For a circular duct of radius $a$ the first non-planar mode ($m=1,n=0$, Bessel zero $j'_{1,1}=1.841$) cuts on at
$$f_c=\frac{1.841\,c}{2\pi a}.$$
   With $A=4\ \text{cm}^2$ ($a=1.13$ cm), $f_c\approx 9.1$ kHz; for the widest mouth shapes ($A=10$ cm², $a=1.78$ cm) $f_c\approx 5.7$ kHz. The 1-D model is reasonable up to about 4–5 kHz, which covers F1–F4, and is meaningless above ≈ 8 kHz. The synthesiser therefore low-passes its output at 8 kHz (`Voice`, Butterworth biquad).
2. **Small-signal (linear) acoustics.** Speech at 60–90 dB SPL is 0.02–0.6 Pa against 10⁵ Pa ambient (ratio $<10^{-5}$ at the lips, larger but still $\ll1$ inside the tract); the linearised equations hold. The *glottal source* is not linear (aerodynamics of the vocal folds); it is an input here (§12).
3. **Slowly varying cross-section.** Sections are treated as straight tubes with abrupt steps. Wall slope is ignored: no evanescent-mode coupling at the steps, no conical-section correction (Välimäki & Karjalainen 1994 treat both).
4. **Rigid, smooth, locally reacting walls** with a lumped loss factor (§10).
5. **The area function $A(x)$ is the only vocal-tract input** (plus one nasal-port area). The cross-sectional *shape* does not matter at these frequencies, only the area.

---

## 2b. The source–filter model (Fant 1960)

The tube model is the **filter** half of a larger idea: speech is the output of a linear filter (the vocal tract) driven by a source (the larynx, or turbulence). Chiba & Kajiyama (1941) described vowels as resonances of the vocal tube; Fant's *Acoustic Theory of Speech Production* (1960) turned it into a quantitative theory, with the tract transfer function expressed through its formants, the sources characterised separately, and radiation added as a third factor. Almost every later method — formant synthesisers, linear-predictive coding, cepstral analysis, and this synthesiser — builds on it.

![Source–filter model: source spectrum times tract transfer function times radiation gives the speech spectrum](figures/02-source-filter.svg)

*All curves in the figure are computed by the model in `src/` for the vowel /a/ at $f_0=120$ Hz (the figure is regenerated by `node docs/figures/make-figures.mjs`).*

### 2b.1 Statement

Speech pressure at a distance $r$ is, in the frequency domain, a product of three factors:
$$\boxed{S(f)=U_g(f)\;T(f)\;R(f)}\tag{2b.1}$$
* $U_g(f)$ — the **source**: the volume velocity at the glottis (a pulse train for voiced sounds, noise for whisper and for fricatives).
* $T(f)=U_{\rm lip}(f)/U_g(f)$ — the **filter**: the transfer function of the vocal tract, from volume velocity at the glottis to volume velocity at the lips. It depends only on the area function $A(x)$ (and the nasal port).
* $R(f)=S(f)/U_{\rm lip}(f)$ — **radiation**: from volume velocity at the lips to pressure in the far field. For a small mouth in a baffle, $R(f)=j\omega\rho_0/(2\pi r)$: a differentiator (+6 dB/octave).

Taking logarithms the factors **add**: $\log|S|=\log|U_g|+\log|T|+\log|R|$. This additivity is what makes the model useful for analysis (§2b.7).

### 2b.2 Derivation from the tube model

*Step 1: the tract is a linear, time-invariant two-port.* The sound pressure is small (§2), so the tube equations (3.1)–(3.2) are linear. If the articulators are held fixed over an interval much longer than a pitch period (they move on a ~50–100 ms time scale, a pitch period is 5–10 ms), $A(x)$ does not change in that interval and the system is time-invariant. Its response is fully described by an impulse response $h_t(t)$ or a transfer function $T(\omega)$.

*Step 2: the source is a current source.* If the glottal impedance $Z_g$ is large compared with the tract's input impedance (§8.1: $r_g\to1$) the glottis delivers a prescribed volume velocity $U_g(t)$ whatever the tract does — a Norton source with $Y_g\to0$. Then $U_{\rm lip}(\omega)=T(\omega)\,U_g(\omega)$, and $T$ is exactly the object computed in §9.1 (equation 9.1 without the radiation factor): $T(\omega)=1/\big(U_g^{\rm in}\big)$ with the lip flow normalised to 1.

*Step 3: radiation.* From §8.2, the far-field pressure of a small aperture is $p(t)=\dfrac{\rho_0}{2\pi r}\dfrac{dU_{\rm lip}}{dt}$, i.e. $R(\omega)=j\omega\rho_0/(2\pi r)$.

*Step 4: combine.* In the time domain, with $*$ denoting convolution,
$$s(t)=\big(u_g*h_t*h_r\big)(t),\qquad h_r(t)=\frac{\rho_0}{2\pi r}\,\delta'(t).$$
Convolution is commutative, so the differentiator can be moved to the source: $s=e*h_t$ with the **effective excitation** $e(t)=\dfrac{\rho_0}{2\pi r}\dfrac{du_g}{dt}$ — the *derivative of the glottal flow*, a sequence of sharp negative-going spikes at glottal closure. This is why voice-source research (and the LF model, Fant et al. 1985) works with $du_g/dt$, and why in the figure above the source panel is the flow but the combined spectrum includes $+6$ dB/oct.

### 2b.3 Voiced sounds: a line spectrum sampling the filter

A voiced source is periodic with period $T_0=1/f_0$, so it has a Fourier series $u_g(t)=\sum_kc_ke^{jk\omega_0t}$, $\omega_0=2\pi f_0$. Passing each complex exponential through an LTI system multiplies it by the system's frequency response at that frequency (eigenfunction property), hence
$$s(t)=\sum_{k=1}^{\infty}c_k\,T(k\omega_0)\,R(k\omega_0)\,e^{jk\omega_0t}.\tag{2b.2}$$
The speech spectrum consists of **harmonics at $kf_0$ whose amplitudes are samples of the smooth curve $|c(f)\,T(f)\,R(f)|$**. Consequences:

* Changing the pitch changes the harmonic spacing but not the envelope. Moving the tongue changes the envelope but not the spacing. The two controls are independent — in the UI, the *Pitch* slider moves the grey harmonic comb and leaves the orange curve alone; the articulator sliders do the opposite.
* The envelope is only observed at the harmonics. When $f_0$ is larger than the formant spacing (soprano voices, $f_0>800$ Hz) the formants fall between harmonics and vowels become hard to identify; singers tune $f_0$ or F1 to keep a harmonic near a formant.

### 2b.4 The filter in terms of formants

For a vowel the tract has only poles (§7.1 and §9.3). Each resonance $n$ is a pair of complex-conjugate poles at $s_n=-\pi B_n\pm j2\pi F_n$, with formant frequency $F_n$ and bandwidth $B_n$ (§9.2). Normalising to unity gain at DC, Fant's formant form is
$$T(f)=\prod_{n=1}^{K}\frac{s_ns_n^*}{(s-s_n)(s-s_n^*)}\bigg|_{s=j2\pi f}
\;\Longrightarrow\;
|T(f)|=\prod_{n=1}^{K}\frac{F_n^2+B_n^2/4}{\sqrt{\big[(f-F_n)^2+B_n^2/4\big]\big[(f+F_n)^2+B_n^2/4\big]}}.\tag{2b.3}$$
*Check of the peak height:* at $f=F_n$ the factor is $\approx F_n^2/\big[(B_n/2)(2F_n)\big]=F_n/B_n$, the quality factor $Q_n$ of the resonance: narrow formants are tall. In decibels the product becomes a sum, $20\log|T|=\sum_n20\log|T_n|$: each formant adds an independent bump. Formants above the analysed band contribute a smooth, nearly constant offset, which Fant called the *higher-pole correction* when synthesising with only the first $K$ formants.

The poles are not free: they are fixed by the area function through (7.2). This model is the physics behind the formula; the formant synthesiser merely parameterises the result.

### 2b.5 Spectral slope budget

| factor | slope above its corner | note |
|---|---|---|
| glottal flow $U_g$ | $-12$ dB/oct | derivative jump at closure, §12.1 |
| tract $T$, averaged over formants | $\approx 0$ dB/oct in band | formant peaks of similar height for the neutral tube; losses tilt it slightly |
| radiation $R$ | $+6$ dB/oct | differentiator, §8.2 |
| **speech** | **$\approx-6$ dB/oct** | the familiar slope of the long-term speech spectrum |

### 2b.6 Other sources

Fant's theory is not limited to voicing. The same filter is driven by different sources, which differ in *where they enter* and what spectrum they have:

| sound | source | where | spectrum | filter seen by the source |
|---|---|---|---|---|
| vowel, nasal | periodic glottal flow | glottis | harmonic, $-12$ dB/oct | $T$ (all-pole; nasals add zeros, §11.3) |
| whisper, /h/ | aspiration noise | glottis | broadband | $T$ |
| /s ʃ f/ | turbulence noise | at the constriction | broadband, bump near 3–8 kHz | front cavity only; zeros from the back cavity (§9.3) |
| /t k p/ burst | transient + noise | at the release | impulsive then noise | front cavity |
| /z v/ | both | glottis + constriction | harmonic + noise | $T$ and the front-cavity filter |

A source placed *inside* the tract sees a different transfer function — the poles are the same (they belong to the whole tube) but the zeros move, because the back cavity now acts as a side branch. In the code the noise source is injected at the narrowest section (`inj` in `TractModel.step`, §12.2) and the zeros appear automatically.

### 2b.7 Using the factorisation for analysis

* **Cepstrum.** Because (2b.1) is a product, $\log|S|$ is a sum, and the inverse Fourier transform of $\log|S|$ (the cepstrum) separates a slowly varying part (the filter, low quefrency) from a rapidly varying one (the harmonic comb of the source, a peak at quefrency $1/f_0$). Liftering recovers either.
* **Linear prediction.** Fitting an all-pole model to the spectrum estimates $T$ (§7.5 gives the equivalence with a tube); filtering the signal with the inverse model leaves a residual that approximates the source $e(t)$ — **inverse filtering**.
* **Synthesis.** Build $e(t)$, build $T$ from formants (2b.3) or from an area function (this repository), multiply.

### 2b.8 Where the model fails, and what this code does about it

1. **Source–filter independence is an approximation.** The source of the real larynx is not a pure current source: the acoustic load of the tract (mainly its inertance) skews the glottal pulse and the flow depends on the pressure above the glottis (Rothenberg 1981; Titze 2008 for nonlinear coupling). The *filter* also depends on the source: the glottis is part of the resonator and its opening loads the tract during the open phase, widening the formant bandwidths (§8.1).
   *In this model:* the Norton source with $r_g(t)$ varying with the glottal flow reproduces the second effect crudely; the first (pulse skewing) is absent because $U_g$ is prescribed (§16).
2. **Quasi-stationarity.** Formant transitions in consonants are fast (20–50 ms). *Here:* the area function is smoothed at 8 ms and the tract coefficients are updated every 64 samples; (2b.1) then holds instant by instant to a good approximation.
3. **Nonlinear phenomena** — subharmonics, bifurcations when $f_0$ crosses a formant — are outside a linear filter theory.
4. **Frequency range.** Above ≈ 5 kHz the one-dimensional tube is invalid (§2), so the formant description is meaningful for F1–F4 only.

### 2b.9 Map to the code

| role | where |
|---|---|
| source $U_g$ | `glottalFlow`, `Voice._block` (pulse, aspiration, jitter, vibrato) |
| source–tract coupling | `r_g(t)` and the oral-pressure state in `Voice._block` |
| filter $T$ | `TractModel.step` (time domain), `transfer()` in `analytic.js` (frequency domain) |
| radiation $R$ | lip/nostril filter $\Gamma(z)$ and the first difference at the end of `TractModel.step` |

---

## 3. Acoustic equations in a duct

Goal: three physical laws (mass, momentum, gas) applied to a thin slice of duct, then combined into one equation for the pressure. Each law is derived from scratch; the algebra is shown line by line.

Setup: the duct axis is $x$; its cross-section area $A(x)$ does not change in time; the air has ambient density $\rho_0$ and pressure $P_0$. Sound is a *small* disturbance on top of that: pressure $P_0+p$, density $\rho_0+\rho'$, and a particle velocity $u$ along $x$ (zero without sound). "Small" means $p\ll P_0$, $\rho'\ll\rho_0$, $|u|\ll c$; products of two disturbance quantities are dropped (**linearisation**). The *volume velocity* is $U=A\,u$ (cm³/s): the volume of air crossing a section per second.

### 3.1 Conservation of mass

Look at the slice between $x$ and $x+dx$. Its volume is $A\,dx$ and its mass $M=\rho A\,dx$. Mass can only change by flowing through the two faces. The mass flux (mass per second) through a face is density × velocity × area:
$$\frac{dM}{dt}=\underbrace{(\rho uA)\big|_{x}}_{\text{in at left}}-\underbrace{(\rho uA)\big|_{x+dx}}_{\text{out at right}}=-\frac{\partial(\rho uA)}{\partial x}dx.$$
The left side is $A\,dx\,\partial\rho/\partial t$. Dividing by $dx$:
$$A\frac{\partial\rho}{\partial t}=-\frac{\partial(\rho uA)}{\partial x}.$$
Linearise. Write $\rho=\rho_0+\rho'$. Then $\rho uA=\rho_0uA+\rho'uA$; the second term is a product of two small quantities and is dropped, so $\rho uA\approx\rho_0U$. Also $\partial\rho/\partial t=\partial\rho'/\partial t$ because $\rho_0$ is constant:
$$A\frac{\partial\rho'}{\partial t}=-\rho_0\frac{\partial U}{\partial x}.\tag{3.1a}$$

### 3.2 Equation of state: why $\rho'=p/c^2$

Compressions in a sound wave are too fast for heat to flow between neighbouring parcels of air: the thermal diffusion length at 1 kHz is $\sqrt{2\kappa/\omega}\approx0.08$ mm ($\kappa\approx2.2\times10^{-5}$ m²/s), far below a wavelength. The process is therefore **adiabatic** and reversible, and for an ideal gas
$$P\,\rho^{-\gamma}=\text{const}\quad(\gamma=1.4\text{ for air}).$$
Differentiate: $dP\,\rho^{-\gamma}-\gamma P\rho^{-\gamma-1}d\rho=0$, so $dP/d\rho=\gamma P/\rho$. For small disturbances, evaluate at the ambient state:
$$p=\underbrace{\frac{\gamma P_0}{\rho_0}}_{c^2}\,\rho',\qquad c=\sqrt{\gamma P_0/\rho_0}.$$
Numbers: $P_0=101\,325$ Pa, $\rho_0=1.14$ kg/m³ (warm moist air), $\gamma=1.4$ give $c=\sqrt{1.4\cdot101325/1.14}=352.7$ m/s. (Using $c=331.3\sqrt{1+T/273.15}$ m/s at 35 °C gives the same.) The code uses $c=350$ m/s.

Substitute $\rho'=p/c^2$ in (3.1a):
$$\boxed{\frac{\partial U}{\partial x}=-\frac{A}{\rho_0c^2}\,\frac{\partial p}{\partial t}}\tag{3.1}$$
Meaning: if more air flows into a slice than out, the pressure in it rises.

### 3.3 Conservation of momentum (Newton's law on the slice)

The slice has mass $\rho_0A\,dx$ and acceleration $\partial u/\partial t$ (the convective term $u\,\partial u/\partial x$ is second order and dropped). The force along $x$ has three parts:

1. pressure on the left face: $+p(x)A(x)$ (pushes the slice to the right);
2. pressure on the right face: $-p(x+dx)A(x+dx)$;
3. pressure on the curved side wall. The wall is tilted; its area projected on the $x$-axis is the difference of the end areas, $A(x+dx)-A(x)=\dfrac{\partial A}{\partial x}dx$. The $x$-component of the force on the air is $+p\,\dfrac{\partial A}{\partial x}dx$ (for an expanding tube the wall pushes the air forward).

Sum, using $(pA)|_{x+dx}=pA+\frac{\partial(pA)}{\partial x}dx$:
$$F=pA-\Big[pA+\frac{\partial(pA)}{\partial x}dx\Big]+p\frac{\partial A}{\partial x}dx
=-\Big(p\frac{\partial A}{\partial x}+A\frac{\partial p}{\partial x}\Big)dx+p\frac{\partial A}{\partial x}dx=-A\frac{\partial p}{\partial x}dx.$$
(The $p\,\partial_xA$ terms cancel — the force on the side wall exactly compensates the change of face area.) Newton: $\rho_0A\,dx\,\partial u/\partial t=-A\,\partial p/\partial x\,dx$, i.e. $\rho_0\,\partial_tu=-\partial_xp$. Multiply by $A$ and use $U=Au$ ($A$ is constant in time):
$$\boxed{\frac{\partial p}{\partial x}=-\frac{\rho_0}{A}\frac{\partial U}{\partial t}}\tag{3.2}$$
Meaning: a pressure gradient accelerates the air.

### 3.4 Transmission-line analogy and Webster's equation

(3.1) and (3.2) are formally the **telegrapher's equations**: $p\leftrightarrow$ voltage, $U\leftrightarrow$ current, with

* series inductance per unit length $\mathcal L'=\rho_0/A$ — the **inertance**, the mass of air to accelerate (narrow tube = large inertance);
* shunt capacitance per unit length $\mathcal C'=A/(\rho_0c^2)$ — the **compliance**, the air spring (wide tube = soft spring).

Their product gives the wave speed, $1/\sqrt{\mathcal L'\mathcal C'}=c$, and their ratio the **characteristic impedance** $Z_0=\sqrt{\mathcal L'/\mathcal C'}=\rho_0c/A$ (admittance $Y_0=1/Z_0=A/\rho_0c$). Every electrical idea about transmission lines — reflection at an impedance step, standing waves, ABCD matrices — carries over.

*Single equation for $p$.* Multiply (3.2) by $A$ and differentiate with respect to $x$:
$$\frac{\partial}{\partial x}\Big(A\frac{\partial p}{\partial x}\Big)=-\rho_0\frac{\partial^2U}{\partial x\,\partial t}.$$
Differentiate (3.1) with respect to $t$: $\partial_x\partial_tU=-\dfrac{A}{\rho_0c^2}\partial_t^2p$. Insert:
$$\boxed{\frac1A\frac{\partial}{\partial x}\Big(A\frac{\partial p}{\partial x}\Big)=\frac1{c^2}\frac{\partial^2p}{\partial t^2}}\tag{3.3}$$
This is **Webster's horn equation** (Webster 1919). Expanding the left side gives $p_{xx}+(\ln A)'\,p_x=c^{-2}p_{tt}$: the area enters only through $(\ln A)'$, the *relative* rate of widening. For constant $A$ it reduces to the ordinary wave equation $p_{xx}=c^{-2}p_{tt}$. Everything below is a way to solve (3.3) for the $A(x)$ chosen by the articulators.

### 3.5 What the derivation assumed

Planar wavefronts (no dependence on the position across the duct), slowly varying $A(x)$, rigid walls, no losses. §2 gives the numbers for when this holds; §10 adds losses back.

---

## 4. Uniform tube

### 4.1 Travelling waves

For constant $A$, (3.3) is $p_{xx}=c^{-2}p_{tt}$. *Claim:* $p=f(t-x/c)+g(t+x/c)$ solves it for any twice-differentiable $f,g$. Check for $f$: $\partial_xp=-f'/c$, $\partial_x^2p=f''/c^2$ and $\partial_t^2p=f''$, so $p_{xx}=c^{-2}p_{tt}$ ✓; the same for $g$ (the sign of $x$ flips twice). $f$ is a wave moving to the right at speed $c$, $g$ one moving to the left. Write $p^+=f$, $p^-=g$.

Volume velocity from (3.2): $\partial_tU=-\dfrac{A}{\rho_0}\partial_xp=-\dfrac{A}{\rho_0}\Big(-\dfrac{f'}{c}+\dfrac{g'}{c}\Big)=\dfrac{A}{\rho_0c}(f'-g')$. Integrating in time (no static flow):
$$p=p^++p^-,\qquad U=Y_0\,(p^+-p^-),\qquad Y_0=\frac{A}{\rho_0c}.\tag{4.0}$$
A right-going wave has $U=Y_0p$ (pressure and flow in phase); a left-going wave has $U=-Y_0p$. This **sign asymmetry** is what makes reflections possible.

### 4.2 Sinusoidal steady state and the chain (ABCD) matrix

For time dependence $e^{j\omega t}$ and wavenumber $k=\omega/c$, the waves become $P^+e^{-jkx}$ and $P^-e^{jkx}$:
$$P(x)=P^+e^{-jkx}+P^-e^{jkx},\qquad U(x)=Y_0\big(P^+e^{-jkx}-P^-e^{jkx}\big).$$
A tube of length $\ell$ runs from $x=0$ (input) to $x=\ell$ (output); let $\theta=k\ell$. *Goal:* express $(P,U)$ at the input in terms of $(P,U)$ at the output.

*Step 1: solve for the wave amplitudes from the output.* Add and subtract the two equations at $x=\ell$ (call $P_\ell=P(\ell)$, $U_\ell=U(\ell)$):
$$P^+e^{-j\theta}=\tfrac12\big(P_\ell+Z_0U_\ell\big),\qquad P^-e^{j\theta}=\tfrac12\big(P_\ell-Z_0U_\ell\big).$$
*Step 2: evaluate at $x=0$.* $P(0)=P^++P^-$ and $U(0)=Y_0(P^+-P^-)$, where $P^+=e^{j\theta}\cdot\frac12(P_\ell+Z_0U_\ell)$ and $P^-=e^{-j\theta}\cdot\frac12(P_\ell-Z_0U_\ell)$:
$$P(0)=\tfrac12\big(P_\ell+Z_0U_\ell\big)e^{j\theta}+\tfrac12\big(P_\ell-Z_0U_\ell\big)e^{-j\theta}=P_\ell\cos\theta+jZ_0U_\ell\sin\theta,$$
$$U(0)=\tfrac12\big(Y_0P_\ell+U_\ell\big)e^{j\theta}-\tfrac12\big(Y_0P_\ell-U_\ell\big)e^{-j\theta}=jY_0P_\ell\sin\theta+U_\ell\cos\theta.$$
$$\boxed{\begin{bmatrix}P(0)\\U(0)\end{bmatrix}=\underbrace{\begin{bmatrix}\cos\theta&jZ_0\sin\theta\\ jY_0\sin\theta&\cos\theta\end{bmatrix}}_{\mathbf M(\theta,Z_0)}\begin{bmatrix}P(\ell)\\U(\ell)\end{bmatrix}}\tag{4.1}$$
$\det\mathbf M=\cos^2\theta+\sin^2\theta=1$ (a lossless two-port is reciprocal). Cascaded tubes multiply their matrices. With loss (§10), $j\theta\to\gamma\ell=\alpha\ell+j\theta$ so $\cos\theta\to\cosh\gamma\ell$, $j\sin\theta\to\sinh\gamma\ell$.

### 4.3 The neutral vowel: two derivations of the formulas

*Boundary conditions.* The glottis is a very small opening compared with the tract, so $U(0)\approx0$ (rigid end). At the lips the air radiates freely, and for a small radiation impedance $P(\ell)\approx0$ (open end; §8.2 refines this).

*Derivation A (ABCD).* From (4.1) with $P(\ell)=0$: $U(0)=\cos\theta\,U(\ell)$. For $U(0)=0$ with $U(\ell)\neq0$ we need $\cos\theta=0$:
$$\frac{\omega\ell}{c}=\frac{(2n-1)\pi}{2}\;\Rightarrow\;\boxed{F_n=\frac{(2n-1)\,c}{4\ell}},\qquad n=1,2,3,\dots\tag{4.2}$$
*Derivation B (echo bookkeeping).* A wave leaving the glottis travels to the lips (phase $e^{-jk\ell}$), reflects with coefficient $r_{\rm lip}=-1$ (open end), returns ($e^{-jk\ell}$) and reflects off the glottis with $r_g=+1$. It sustains itself if the round trip multiplies it by exactly 1: $r_gr_{\rm lip}e^{-2jk\ell}=1\Rightarrow e^{-2jk\ell}=-1\Rightarrow2k\ell=(2n-1)\pi$ ✓ same as (4.2).

The pressure standing-wave shape for the $n$-th resonance is $p(x)\propto\cos(k_nx)$ — a maximum at the closed glottis, zero at the open lips — which §13 uses.

![Standing waves of pressure and volume velocity in a closed-open tube, first three resonances](figures/06-standing-waves.svg)

*Numbers.* $\ell=17.5$ cm, $c=350$ m/s: $F_n=500,\,1500,\,2500,\,3500$ Hz, the formants of the neutral vowel /ə/ for an adult male. The real lip load acts like extra tube length, the **end correction** $\Delta\ell\approx0.6a$ ($a$ = lip radius; Levine & Schwinger 1948), lowering them by $\Delta\ell/\ell$. Our model gives 504, 1488, 2486, 3479 Hz for the neutral tube of §14, and 480, 1427, 2388 Hz for a uniform 4 cm² tube (lossless, $r_g=0.9$): about 4 % below 500/1500/2500, i.e. $\Delta\ell\approx0.7$ cm $=0.6a$ for $a=1.13$ cm.

*Scaling.* All formants are proportional to $1/\ell$ (and to $c$): a child's shorter tract has higher formants; breathing helium (c ≈ 970 m/s) raises them by ×2.8 (the "Donald Duck" effect).

---

## 5. Piecewise-constant area function

### 5.1 The idea and the junction conditions

Approximate $A(x)$ by $N$ cylinders of equal length $\Delta x$, with areas $A_1,\dots,A_N$ from glottis to lips. (The code is 0-based, $A_0\dots A_{N-1}$; the documentation is 1-based for readability.) Inside each cylinder the solution is (4.0)–(4.1). At each step the matching conditions are:

* **Pressure continuity** $p_{i-1}=p_i$: the air at the step has negligible mass, so there is no pressure jump across it.
* **Flow continuity** $U_{i-1}=U_i$: mass conservation with negligible compressibility in the infinitely thin step.

(Real steps add a small lumped inertance and excite evanescent modes; both are ignored, as in all KL-type models.)

![A smooth area function approximated by N cylinders of equal length](figures/03-staircase.svg)

### 5.2 Scattering at a junction (full derivation)

At the junction between section $i-1$ (left) and $i$ (right), four waves meet:

| name | which wave | direction |
|---|---|---|
| $a=p^+_{i-1}$ | in the left tube, moving right | **arrives** |
| $b=p^-_{i}$ | in the right tube, moving left | **arrives** |
| $c'=p^-_{i-1}$ | in the left tube, moving left | **leaves** |
| $d=p^+_{i}$ | in the right tube, moving right | **leaves** |

($c'$ is used instead of $c$ to avoid confusion with the sound speed.) Arriving waves are given; leaving waves are unknown.

![Four waves meeting at the junction between two tubes, with the matching conditions and their solution](figures/04-junction.svg)

 Using (4.0) on each side, the two conditions are
$$\underbrace{a+c'}_{p_{i-1}}=\underbrace{d+b}_{p_i},\qquad \underbrace{A_{i-1}(a-c')}_{U_{i-1}\cdot\rho_0c}=\underbrace{A_i(d-b)}_{U_i\cdot\rho_0c}.$$
*Solve.* From the first, $c'=d+b-a$. Insert in the second:
$$A_{i-1}\big(a-d-b+a\big)=A_i(d-b)\;\Longrightarrow\;2A_{i-1}a-A_{i-1}b-A_{i-1}d=A_id-A_ib$$
$$\Longrightarrow\;d\,(A_{i-1}+A_i)=2A_{i-1}a+(A_i-A_{i-1})\,b.$$
Define
$$\boxed{r_i=\frac{A_{i-1}-A_i}{A_{i-1}+A_i}}\tag{5.0}$$
Then $\dfrac{2A_{i-1}}{A_{i-1}+A_i}=1+r_i$ and $\dfrac{A_i-A_{i-1}}{A_{i-1}+A_i}=-r_i$, so
$$\boxed{\begin{aligned}d&=(1+r_i)\,a-r_i\,b=a+r_i(a-b),\\ c'&=d+b-a=r_i\,a+(1-r_i)\,b=b+r_i(a-b).\end{aligned}}\tag{5.1}$$
Both outputs share the term $w=r_i(a-b)$: a **one-multiplier** junction (cost: 1 multiply, 3 adds).

*Reading the result.* If only $a$ arrives ($b=0$): the transmitted wave is $d=(1+r_i)a$ and the reflected one $c'=r_ia$. If only $b$ arrives (from the right): by symmetry swap the roles, with $r\to-r$.

| situation | $A_i/A_{i-1}$ | $r_i$ | behaviour |
|---|---|---|---|
| no change | 1 | 0 | wave passes unchanged |
| slight widening | $>1$ | small, negative | small inverted echo |
| big widening | $\gg1$ | $\to-1$ | open end: inverted total reflection, $p\to0$ |
| narrowing | $<1$ | positive | echo of same sign |
| closure | $\to0$ | $\to+1$ | rigid wall: total reflection, $p$ doubles |

Every $r_i$ lies strictly in $(-1,1)$ for positive areas, which is what makes the cascade stable (§5.3).

### 5.3 Energy conservation: normalised waves (full algebra)

The acoustic power through a section is $pU=Y_0(p^{+2}-p^{-2})$ (right-going minus left-going), and in the units used here $Y_0=A$. Define *power-normalised* waves $\tilde w=\sqrt A\,w$, so that power is $\tilde p^{+2}-\tilde p^{-2}$. Normalise the junction variables with the area of the tube they live in:
$$\tilde a=\sqrt{A_{i-1}}\,a,\quad\tilde c'=\sqrt{A_{i-1}}\,c',\quad\tilde b=\sqrt{A_i}\,b,\quad\tilde d=\sqrt{A_i}\,d.$$
Then from (5.1):
$$\tilde c'=\sqrt{A_{i-1}}\big(r_ia+(1-r_i)b\big)=r_i\tilde a+(1-r_i)\sqrt{\tfrac{A_{i-1}}{A_i}}\;\tilde b,$$
$$\tilde d=\sqrt{A_i}\big((1+r_i)a-r_ib\big)=(1+r_i)\sqrt{\tfrac{A_i}{A_{i-1}}}\;\tilde a-r_i\tilde b.$$
Now $1-r_i=\dfrac{2A_i}{A_{i-1}+A_i}$ and $1+r_i=\dfrac{2A_{i-1}}{A_{i-1}+A_i}$, hence
$$(1-r_i)\sqrt{\tfrac{A_{i-1}}{A_i}}=\frac{2\sqrt{A_{i-1}A_i}}{A_{i-1}+A_i}=(1+r_i)\sqrt{\tfrac{A_i}{A_{i-1}}}.$$
And since $1-r_i^2=\dfrac{4A_{i-1}A_i}{(A_{i-1}+A_i)^2}$, this common factor equals $\sqrt{1-r_i^2}$:
$$\begin{bmatrix}\tilde c'\\\tilde d\end{bmatrix}=\underbrace{\begin{bmatrix}r_i&\sqrt{1-r_i^2}\\\sqrt{1-r_i^2}&-r_i\end{bmatrix}}_{\mathbf S_i}\begin{bmatrix}\tilde a\\\tilde b\end{bmatrix}.$$
*Orthogonality:* $\mathbf S_i^T\mathbf S_i=\begin{bmatrix}r^2+1-r^2&r\sqrt{1-r^2}-\sqrt{1-r^2}\,r\\\cdot&1-r^2+r^2\end{bmatrix}=\mathbf I$. Therefore $\tilde c'^2+\tilde d^2=\tilde a^2+\tilde b^2$: power leaving equals power arriving. *The junction stores no energy and loses none.* Check with §0.5: $r=-\tfrac12$, $A=(1,3)$, $a=1$, $b=0$: $\tilde a=1$, $\tilde c'=r\tilde a=-0.5$, $\tilde d=\sqrt{A_i}\,d=\sqrt3\cdot0.5=0.866$, so $\tilde c'^2+\tilde d^2=0.25+0.75=1=\tilde a^2$ ✓.

*Consequences.* A cascade of orthogonal junctions and pure delays is a lossless (paraunitary) system. It cannot be unstable, for any areas, and *time-varying* areas keep it stable in the normalised form. The code uses un-normalised pressure waves (cheaper: no square roots); they differ from the normalised ones by a diagonal scaling $\sqrt{A_i}$ that changes when areas change, so with moving articulators the energy is no longer exactly conserved — a parametric effect that smoothing the areas keeps inaudible (random-area stress test in `test/tube.test.js`).

### 5.4 Link to Webster's equation: the continuum limit

Is the staircase a faithful model of a smooth tube? Work in units $\rho_0=c=1$. Define forward and backward waves by $p=F+B$ and $U=A(F-B)$ (generalising (4.0) to varying $A$). Insert in (3.1) and (3.2) (with $A$ static):

* (3.2): $\partial_x(F+B)=-\partial_t(F-B)$.
* (3.1): $\partial_x\big[A(F-B)\big]=-A\,\partial_t(F+B)$, i.e. $A(F_x-B_x)+A'(F-B)=-A(F_t+B_t)$; divide by $A$: $F_x-B_x+\dfrac{A'}{A}(F-B)=-F_t-B_t$.

The two equations are $F_x+B_x+F_t-B_t=0$ (from (3.2)) and $F_x-B_x+F_t+B_t+\frac{A'}{A}(F-B)=0$ (from (3.1)). Adding them gives $2F_x+2F_t+\frac{A'}{A}(F-B)=0$; subtracting the first from the second gives $2B_t-2B_x+\frac{A'}{A}(F-B)=0$. Put $\kappa\equiv\dfrac{A'}{2A}=\tfrac12(\ln A)'$ and restore $c$:
$$\boxed{\;F_t+c\,F_x=-c\,\kappa\,(F-B),\qquad B_t-c\,B_x=-c\,\kappa\,(F-B)\;}\tag{5.4}$$
Two uncoupled transport equations (speeds $\pm c$) coupled by the single coefficient $\kappa$. Two effects of $\kappa$:

* *Green's law.* Neglect $B$: $F_t+cF_x=-c\kappa F$ gives $F\propto e^{-\int\kappa dx}=A^{-1/2}$: a pressure wave in a widening tube loses amplitude as $A^{-1/2}$ (energy flux $\propto A\,F^2$ stays constant).
* *Reflection.* The forward wave feeds the backward one at the rate $-c\kappa F$: a widening ($\kappa>0$) generates **negative** echoes, a narrowing positive ones.

*Compare with the junction.* Concentrate the widening into one step $A_i=A_{i-1}+\Delta A$. Then
$$r_i=\frac{A_{i-1}-A_i}{A_{i-1}+A_i}=-\frac{\Delta A}{2A_{i-1}+\Delta A}\approx-\frac{\Delta A}{2A_{i-1}}\approx-\tfrac12\,\Delta\ln A,$$
which is $-\kappa\,\Delta x$ with $\Delta\ln A=2\kappa\Delta x$: the same reflection. And the transmission $1+r_i\approx1-\tfrac12\Delta\ln A\approx(A_{i-1}/A_i)^{1/2}$: Green's law. The staircase thus carries the same two effects as (5.4), concentrated at the steps, and converges to (3.3) as $\Delta x\to0$ for smooth $A(x)$.

---

## 6. Kelly–Lochbaum discretisation

### 6.1 Choosing the time step

A wave crosses one section in $\Delta x/c$. Choose the sample period equal to that,
$$\tau=\frac{\Delta x}{c}\quad\Longleftrightarrow\quad\Delta x=\frac{c}{f_i},\;f_i=1/\tau.$$
Consequences:

* each section is **exactly one sample of delay in each direction** — no interpolation, no approximation of derivatives. For a tube of straight pieces, the scheme is exact (it samples the analytic solution);
* the total length is $L=Nc/f_i$: **tract length is quantised** in steps of $\Delta x$. At $f_i=48$ kHz, $\Delta x=0.73$ cm, a 17.5 cm tract is $N=24$ sections and one section changes $L$ by 4 % (≈ 20 Hz on F1). The code therefore runs the tract at $f_i=2f_s$ ($\Delta x=0.365$ cm, 2 % steps), see §15.

### 6.2 State variables

Let $R_i[n]$ be the right-going wave at the **right end** of section $i$ (about to arrive at junction $i+1$) and $L_i[n]$ the left-going wave at its **left end** (about to arrive at junction $i$). Waves *leaving* a junction are written with a prime. A wave leaving junction $i$ into section $i$ at tick $n$ is at the right end of section $i$ at tick $n+1$ (one delay): $R_i[n+1]=R_i'[n]$, and similarly $L_{i-1}[n+1]=L'_{i-1}[n]$.

### 6.3 The update

```
for each interior junction j = 1 … N-1       # between section j-1 and section j
    a = R[j-1];   b = L[j]                   # arriving waves
    w = r[j] · (a − b)                       # the single multiplication
    R'[j]   = a + w                          # leaves j into section j        (d  in 5.1)
    L'[j-1] = b + w                          # leaves j into section j-1      (c' in 5.1)
R'[0]   = glottal source term + r_g · L[0]   # §8.1
L'[N-1] = Γ{ R[N-1] }                        # §8.2
R ← g·R';  L ← g·L'                          # the delay; g = 1−d is the loss (§10)
```
Each primed value is used only on the next tick, so the order inside a tick does not matter; the code keeps two buffers and swaps them.

### 6.4 Signal-flow graph

![Kelly–Lochbaum ladder signal-flow graph with glottis and lip terminations](figures/05-kl-ladder.svg)

The structure is a **lattice filter**: forward and backward paths with cross-coupling coefficients $r_j$ — the same signal-flow graph as the normalised lattice used for linear prediction (§7.3).

### 6.5 A complete numerical trace

§0.5 lists the first ticks of a two-section tube. Steps for tick 2 → 3 of that table, in full: state $(R_1,L_1,R_2,L_2)=(0,-0.5,0.5,0)$. Junction: $a=R_1=0$, $b=L_2=0$, $w=0$, so $R'_2=0$ and $L'_1=0$. Glottis ($r_g=1$, no new source): $R'_1=r_gL_1=-0.5$. Lips ($\Gamma=-1$): $L'_2=-R_2=-0.5$. New state $(-0.5,0,0,-0.5)$ ✓ as in the table. The test `test/hand-example.test.js` runs this trace in code and compares it with the table.

### 6.6 Cost and implementation

Per tick: $N$ junctions (1 mult, 3 adds each), the three-port nasal junction, $M$ nasal sections, plus the boundary filters: ≈ $3(N+M)$ multiply-adds. At $f_i=96$ kHz, $N=48$, $M=30$: 22 MFLOP/s — negligible against a modern CPU.

---

## 7. Z-domain: resonances, all-pole form, LPC

### 7.1 Notation for this section

To avoid index confusion, define the reflection coefficient of the junction *following* section $i$ as $\rho_i=\dfrac{A_i-A_{i+1}}{A_i+A_{i+1}}$, $i=1\dots N-1$ (so $\rho_i=r_{i+1}$ of (5.0)). Let $F_i(z)$ and $B_i(z)$ be the right- and left-going waves **at the left end** of section $i$. One section is $z^{-1}$ each way, so at its right end the right-going wave is $z^{-1}F_i$ and the left-going wave arriving at its left end satisfies $B_i=z^{-1}B_i^{\rm R}$.

### 7.2 Chain-scattering form of a junction

Solve (5.1) the other way round: express the **left-side** waves $(a,c')$ through the **right-side** waves $(d,b)$. From $d=(1+\rho)a-\rho b$: $a=\dfrac{d+\rho b}{1+\rho}$. Then $c'=\rho a+(1-\rho)b=\dfrac{\rho d+\rho^2b+(1-\rho)(1+\rho)b}{1+\rho}=\dfrac{\rho d+b}{1+\rho}$:
$$\begin{bmatrix}a\\c'\end{bmatrix}=\frac1{1+\rho_i}\begin{bmatrix}1&\rho_i\\\rho_i&1\end{bmatrix}\begin{bmatrix}d\\b\end{bmatrix}.$$
Here $a=z^{-1}F_i$ (right-going wave at the right end of section $i$), $c'=B_i^{\rm R}=z\,B_i$, $d=F_{i+1}$, $b=B_{i+1}$. Hence
$$\begin{bmatrix}F_i\\B_i\end{bmatrix}=\frac1{1+\rho_i}\begin{bmatrix}z&z\rho_i\\z^{-1}\rho_i&z^{-1}\end{bmatrix}\begin{bmatrix}F_{i+1}\\B_{i+1}\end{bmatrix}.$$

### 7.3 The Schur recursion

Let $\Gamma_i=B_i/F_i$ be the **reflectance seen at the left end of section $i$**. Dividing the two rows above:
$$\Gamma_i=\frac{\rho_iF_{i+1}z^{-1}+z^{-1}B_{i+1}}{zF_{i+1}+z\rho_iB_{i+1}}=z^{-2}\,\frac{\rho_i+\Gamma_{i+1}}{1+\rho_i\Gamma_{i+1}}.\tag{7.1}$$
This is the classical **Schur / lattice recursion**; $z^{-2}$ is the round-trip delay of one section. It starts from the lips with $\Gamma_N=z^{-2}\Gamma_{\rm lip}$ (the wave at the left end of section $N$ goes down and back, $z^{-2}$, and reflects once; $\Gamma_{\rm lip}=-1$ for an ideal open end) and runs towards the glottis. The glottal termination $F_1=u+r_gB_1$ closes the loop:
$$B_1=\Gamma_1F_1\;\Rightarrow\;F_1(1-r_g\Gamma_1)=u\;\Rightarrow\;\frac{F_1}{u}=\frac1{1-r_g\Gamma_1(z)}.$$
The **resonances (poles) are the zeros of**
$$D(z)\equiv1-r_g\,\Gamma_1(z)=0.\tag{7.2}$$

### 7.4 Example: the uniform tube

All $\rho_i=0$: (7.1) reduces to $\Gamma_i=z^{-2}\Gamma_{i+1}$, so $\Gamma_1=z^{-2(N-1)}\Gamma_N=-z^{-2N}$ (ideal lips). With $r_g=1$: $D(z)=1+z^{-2N}=0\Rightarrow z^{2N}=-1\Rightarrow z=e^{j(2n-1)\pi/(2N)}$, i.e.
$$f_n=\frac{(2n-1)\,f_i}{4N}=\frac{(2n-1)\,c}{4L}\quad(L=Nc/f_i)$$
— the quarter-wave formula (4.2) from a purely discrete-time computation ✓. With $r_g<1$ the roots move inside the unit circle: $z^{2N}=-r_g\Rightarrow|z|=r_g^{1/(2N)}$, i.e. a decay of $\ln r_g/(2N)$ nepers per sample, which is the bandwidth formula of §9.2.

### 7.5 Relation to linear prediction (derivation)

Use the half-sample convention (original Kelly–Lochbaum: one section $=z^{-1/2}$ each way, so round trip $=z^{-1}$ and (7.1) reads $\Gamma_i=z^{-1}(\rho_i+\Gamma_{i+1})/(1+\rho_i\Gamma_{i+1})$). The code's convention is the same in the variable $w=z^{-2}$, so everything below holds with $z^{-1}\to w$.

For a polynomial $A(z)=\sum_{k=0}^ma_kz^{-k}$ of degree $m$ let $\tilde A(z)=z^{-m}A(1/z)$ denote its reversal. *Claim:* with ideal lips ($\Gamma_N=-z^{-1}$),
$$\Gamma_{N-m}(z)=-z^{-1}\frac{\tilde A_m(z)}{A_m(z)},\qquad A_0=1,\quad A_{m+1}(z)=A_m(z)-\rho\;z^{-1}\tilde A_m(z),\tag{7.3}$$
with $\rho=\rho_{N-m-1}$. *Induction:* true for $m=0$. If true for $m$, (7.1) gives
$$\Gamma_{N-m-1}=z^{-1}\frac{\rho+\Gamma_{N-m}}{1+\rho\Gamma_{N-m}}=z^{-1}\frac{\rho A_m-z^{-1}\tilde A_m}{A_m-\rho z^{-1}\tilde A_m}.$$
The denominator is $A_{m+1}$. For the numerator: reverse $A_{m+1}$: $\tilde A_{m+1}(z)=z^{-(m+1)}\big[A_m(1/z)-\rho\,z\,\tilde A_m(1/z)\big]$; since $\tilde A_m(1/z)=z^{m}A_m(z)$ and $z^{-m}A_m(1/z)=\tilde A_m(z)$, this equals $z^{-1}\tilde A_m(z)-\rho A_m(z)$. So the numerator is $-\tilde A_{m+1}$ and the claim holds for $m+1$ ∎.

Finally the glottal loop: $D=1-r_g\Gamma_1=1+r_gz^{-1}\tilde A_{N-1}/A_{N-1}$, so the pole polynomial is
$$D_N(z)=A_{N-1}(z)+r_g\,z^{-1}\tilde A_{N-1}(z)\qquad\Longleftrightarrow\qquad H(z)=\frac{G\,z^{-N/2}}{D_N(z)}.$$
This is the **step-up (Levinson) recursion of linear prediction**, $A_{m+1}(z)=A_m(z)+k_{m+1}z^{-1}\tilde A_m(z)$, with PARCOR coefficients $k=-\rho_i$ for the tube interior and $k=+r_g$ at the glottal end (sign and ordering conventions differ between texts; Markel & Gray 1976, ch. 4). Hence:

* **LPC ↔ tube.** An all-pole model of order $N$ is a lossless tube of $N$ sections; its reflection coefficients are the PARCORs and the areas follow from $A_{i+1}/A_i=(1-\rho_i)/(1+\rho_i)$.
* **Caveats.** The identification assumes a fixed source/radiation spectrum (a pre-emphasis), no losses and no nasal branch; the areas recovered from speech are not unique and are a poor estimate of the true tract (Sondhi 1979).

---

## 8. Boundary conditions: glottis and lips

### 8.1 Glottis: a Norton source with source reflectance $r_g$

*Model.* The larynx is a volume-velocity source $U_g(t)$ (the flow the vibrating folds would push into a short circuit) in parallel with a source admittance $Y_g=1/Z_g$ (air that leaks back through the glottis instead of going into the tract). This is a **Norton equivalent**: a current source with a shunt admittance, in the electrical analogy of §3.4.

*Derivation.* At the first section ($Y_0=A_1$) the pressure is $p=p^++p^-$ and the flow into the tract is $U=Y_0(p^+-p^-)$ by (4.0). Kirchhoff's current law at the node: the source current splits between the shunt admittance (flow $Y_gp$) and the tract:
$$U=U_g-Y_g\,p\quad\Longrightarrow\quad Y_0(p^+-p^-)=U_g-Y_g(p^++p^-).$$
Collect $p^+$ on the left: $(Y_0+Y_g)\,p^+=U_g+(Y_0-Y_g)\,p^-$. Divide by $Y_0+Y_g$:
$$p^+=\frac{U_g}{Y_0+Y_g}+r_g\,p^-,\qquad r_g=\frac{Y_0-Y_g}{Y_0+Y_g}=\frac{Z_g-Z_0}{Z_g+Z_0}.$$
The returning wave $p^-$ is reflected with coefficient $r_g$ (the same impedance-step formula as a junction), and the source adds $U_g/(Y_0+Y_g)$. Using $1+r_g=2Y_0/(Y_0+Y_g)$:
$$\boxed{R'_1=\frac{1+r_g}{2A_1}\,U_g+r_g\,L_1}\tag{8.1}$$
(`R2[0] = u·(1+rg)/(2·A[0]) + rg·L[0]` in `TractModel.step`). A closed glottis ($Z_g\to\infty$) gives $r_g\to1$: the usual rigid end, a pressure maximum. A wide-open glottis has $Z_g\to0$ or small, $r_g\to-1$ for the physical limit of a free end, but in practice the glottal opening is much narrower than the tract and $r_g\in[0.6,0.97]$ for all phases of phonation. The code lets $r_g$ follow the flow:
$$r_g=r_{\rm open}+(r_{\rm closed}-r_{\rm open})\,(1-g_{\rm eff}),\quad r_{\rm open}=0.6,\ r_{\rm closed}=0.97,\ g_{\rm eff}=V\,g(\phi)+0.7(1-V),$$
with $g(\phi)\in[0,1]$ the normalised glottal flow (§12.1) and $V$ the voicing amount. During the open phase of each cycle, the glottal loss is greater: formant bandwidths are larger when the glottis is open (the well-known open-phase bandwidth increase). This is a heuristic coupling, not a derivation: a real $Z_g$ depends on the instantaneous glottal area $A_g(t)$ through a flow-dependent (Bernoulli) resistance and an inertance, §16.

Note the $1/A_1$ in (8.1): for the same $U_g$ a narrow larynx tube yields more pressure — as it should.

### 8.2 Lips: radiation from a circular piston in an infinite baffle

At the open end the tube radiates into free space. For small apertures ($ka\ll1$) the standard model is a circular piston of radius $a=\sqrt{A_N/\pi}$ in an infinite baffle, which presents a load (Morse & Ingard 1968, §7.4; Levine & Schwinger 1948 for the unflanged case):
$$Z_r(\omega)=\frac{\rho_0c}{A}\Big[R_1(2ka)+jX_1(2ka)\Big],\quad R_1(x)=1-\frac{2J_1(x)}{x},\ \ X_1(x)=\frac{2H_1(x)}{x},$$
with $J_1$ the Bessel and $H_1$ the Struve function. Small-$x$ expansion:
$$\frac{Z_r}{Z_0}\;\approx\;\frac{(ka)^2}{2}+j\,\frac{8\,ka}{3\pi}\qquad(ka\ll1).\tag{8.2}$$
The imaginary part is an acoustic mass (inertance) — the air in front of the aperture that moves with it — and the real part is radiated power.

*Derivation of the real part, from radiated power.* A piston of radius $a\ll\lambda$ in an infinite baffle with volume-velocity amplitude $U$ is a point source radiating into a half-space. The Rayleigh integral $p(\mathbf r)=\dfrac{j\omega\rho_0}{2\pi}\displaystyle\int u\,\dfrac{e^{-jkR}}{R}dS$ reduces, for $ka\ll1$ (all $R\approx r$), to $|p|=\omega\rho_0|U|/(2\pi r)$. The intensity (amplitude convention) is $I=|p|^2/(2\rho_0c)$ and the power through the hemisphere
$$W=2\pi r^2I=\frac{\omega^2\rho_0\,|U|^2}{4\pi c}.$$
The same power is dissipated in the load: $W=\tfrac12\operatorname{Re}(Z_r)\,|U|^2$. Equate: $\operatorname{Re}Z_r=\dfrac{\omega^2\rho_0}{2\pi c}=\dfrac{\rho_0c\,k^2}{2\pi}$. Divide by $Z_0=\rho_0c/A$: $\operatorname{Re}Z_r/Z_0=\dfrac{k^2A}{2\pi}=\dfrac{k^2\pi a^2}{2\pi}=\dfrac{(ka)^2}{2}$ ✓.

*Derivation of the imaginary part (end correction).* Close to the aperture the air moves as an almost incompressible lump, so the load is a pure inertance equal to that of a tube of extra length $\Delta L$: $Z_{\rm im}=j\omega\rho_0\Delta L/A$. Normalised, $Z_{\rm im}/Z_0=k\,\Delta L$. For a rigid piston ($u$ uniform over the aperture) the kinetic-energy integral gives $\Delta L=8a/(3\pi)=0.849\,a$, hence $Z_{\rm im}/Z_0=8ka/(3\pi)$ ✓. For comparison, Rayleigh's uniform-pressure estimate is $\pi a/4=0.785\,a$ and the exact value for a tube with an infinite flange is $0.8216\,a$ (Norris & Sheng 1989); the piston value is within 3 %. (An unflanged tube has $\Delta L=0.6133\,a$, the origin of the $0.6a$ of §4.3.)

**Flanagan's parallel R–L fit.** Flanagan (1972) approximates the load by a resistor $R_r$ in parallel with an inductor $L_r$:
$$\frac{Z_r(s)}{Z_0}=\frac{\tilde R\,\tau_r s}{\tilde R+\tau_r s},\qquad \tilde R=\frac{128}{9\pi^2}\approx1.441,\quad \tau_r=\frac{8a}{3\pi c}.$$
Expanding in $s=j\omega$: $\tilde R\tau_rs/(\tilde R+\tau_rs)=j\omega\tau_r+\omega^2\tau_r^2/\tilde R+O(\omega^3)$. Match to (8.2): $\omega\tau_r=8ka/(3\pi)$ ✓ and $\omega^2\tau_r^2/\tilde R=(ka)^2\cdot\tfrac{64}{9\pi^2}\cdot\tfrac{9\pi^2}{128}=(ka)^2/2$ ✓ — both leading terms agree with the piston solution. The corner is at $ka=\tilde R/(\omega\tau_r/ka)=1.441\cdot3\pi/8\approx1.70$; above it the real fit tends to $1.44Z_0$ (reflectance $+0.18$) where the true piston tends to $Z_0$ (reflectance 0), so the model slightly over-reflects at high $ka$. For a 4 cm² mouth, $ka=1.7$ is at $f=1.7c/(2\pi a)\approx8.4$ kHz — beyond the band where the 1-D tube is useful anyway.

**Reflectance.** For a tube of impedance $Z_0$ terminated by $Z_r$, the pressure reflection coefficient is $\Gamma=(Z_r-Z_0)/(Z_r+Z_0)$ (the same formula as (8.1)'s $r_g$, or the junction (5.0) written with impedances). With $\tilde z=Z_r/Z_0=\dfrac{\tilde R\tau_rs}{\tilde R+\tau_rs}$:
$$\Gamma(s)=\frac{\tilde z-1}{\tilde z+1}=\frac{\tilde R\tau_rs-\tilde R-\tau_rs}{\tilde R\tau_rs+\tilde R+\tau_rs}=\frac{(\tilde R-1)\tau_rs-\tilde R}{(\tilde R+1)\tau_rs+\tilde R}.$$
$\Gamma(0)=-1$ (open end at DC) and $|\Gamma|<1$ for all $\omega$ (passive). *Bilinear transform:* substitute $\tau_rs=\kappa\,\dfrac{1-z^{-1}}{1+z^{-1}}$ with $\kappa=2f_i\tau_r$, multiply numerator and denominator by $(1+z^{-1})$:
$$\Gamma(z)=\frac{(\tilde R-1)\kappa(1-z^{-1})-\tilde R(1+z^{-1})}{(\tilde R+1)\kappa(1-z^{-1})+\tilde R(1+z^{-1})}
=\frac{[(\tilde R-1)\kappa-\tilde R]+[-(\tilde R-1)\kappa-\tilde R]\,z^{-1}}{[(\tilde R+1)\kappa+\tilde R]+[\tilde R-(\tilde R+1)\kappa]\,z^{-1}}.$$
Dividing by the constant term $d_0$ of the denominator:
$$\Gamma(z)=\frac{b_0+b_1z^{-1}}{1+a_1z^{-1}},\quad
b_0=\frac{(\tilde R-1)\kappa-\tilde R}{d_0},\ b_1=\frac{-(\tilde R-1)\kappa-\tilde R}{d_0},\ a_1=\frac{\tilde R-(\tilde R+1)\kappa}{d_0},\ d_0=(\tilde R+1)\kappa+\tilde R.$$
(`radiationCoeffs`.) The pole at $z=-a_1$ is inside the unit circle for all $\kappa>0$, and $\Gamma(1)=-1$ exactly. Because $b_0\ne0$ the filter has direct feed-through, but there is no delay-free loop: $\Gamma$ acts on $R_N[n]$ and its output enters $L'_N$, which is read only at the next tick. Its coefficients depend on $A_N$ and are recomputed once per 64-sample block.

At 500 Hz and $A=4$ cm² $|\Gamma|=0.990$; at 3 kHz it is 0.76. Radiation is thus a weak loss for F1 and a significant one for F3–F4.

**Radiated pressure.** A small source of volume velocity $U$ radiating into a half-space (baffle) produces far-field pressure $p(r,t)=\dfrac{\rho_0}{2\pi r}\dfrac{dU}{dt}$ (the time-domain form of $|p|=\omega\rho_0|U|/2\pi r$ above). The flow leaving the tube follows from (4.0): the right-going wave at the lip is $p^+=R_N$ and the reflected one is $p^-=\Gamma R_N$, so
$$U_{\rm out}=Y_0\,(p^+-p^-)=A_N\,(R_N-\Gamma R_N)=A_N(1-\Gamma)R_N,$$
and the synthesiser outputs $\tfrac{d}{dt}U_{\rm out}$ via a first difference $y[n]=U_{\rm out}[n]-U_{\rm out}[n-1]$ at the internal rate,
plus the nostril term (§11). A first-difference has $|1-e^{-j\theta}|=2\sin(\theta/2)$ and so is a $+6$ dB/oct differentiator in-band. The source-filter result is the well-known cascade: glottal flow $\to$ tract $\to$ **differentiator** ($+6$ dB/oct from radiation). The frequency-domain reference (§9) includes the same factor.

---

## 9. Frequency-domain reference (chain matrices)

### 9.1 Transfer function

For sections $1…N$ and the load (8.2) at the lips, propagate $(P,U)$ **from the lips backwards** using (4.1), starting with $U_{\rm lip}=1$ and $P_{\rm lip}=Z_r(\omega)\cdot1$:
$$\begin{bmatrix}P_g\\U_g\end{bmatrix}=\prod_{i=1}^{N}\mathbf M_i\begin{bmatrix}Z_r\\1\end{bmatrix},\qquad
\mathbf M_i=\begin{bmatrix}\cosh\gamma\Delta x&Z_i\sinh\gamma\Delta x\\Y_i\sinh\gamma\Delta x&\cosh\gamma\Delta x\end{bmatrix},\ \gamma=\alpha+\frac{j\omega}{c}.$$
Add the glottal Norton source: $U_s=U_g+Y_gP_g$, $Y_g=A_1(1-r_g)/(1+r_g)$. Then
$$\boxed{H(\omega)=\frac{p_{\rm rad}}{U_s}\;\propto\;2\sin\frac{\theta}{2}\;\frac{U_{\rm lip}}{U_s}=\frac{2\sin(\theta/2)}{U_g+Y_gP_g}},\qquad\theta=\frac{\omega}{f_i}.\tag{9.1}$$
With the nasal branch (§11) the numerator becomes $1+k$, where $k=U_{\rm nostril}/U_{\rm lip}$ is fixed by the common junction pressure. (The constant of proportionality — $\rho_0/(2\pi r)$ times the sampling rate — is irrelevant for the shape.) The radiation load is evaluated with the warped frequency $s=j\,2f_i\tan(\theta/2)$ so that it matches the bilinear-transformed filter exactly; everything else is exact in $\theta=\omega\Delta x/c=\omega\tau$, because the KL network *is* the discretised tube at the section level.

### 9.2 Formants and bandwidths

Peaks of $|H|$ are the formants. Lossless, ideally terminated: $F_n=(2n-1)c/4L$.

*Bandwidth from the round-trip loss (derivation).* A mode that loses a fraction of its amplitude on each round trip — the product $G$ of $r_g$, the lip reflectance $|\Gamma|$ and the wall loss $g^{2N}$ — has an envelope that falls by $G$ every $T_{\rm rt}=2L/c$, i.e. $e^{-\sigma t}$ with $\sigma=-\ln G/T_{\rm rt}$. The free response is $x(t)=e^{-\sigma t}\cos\omega_0t$ for $t\ge0$, with Fourier transform near $\omega_0$
$$X(\omega)\approx\int_0^\infty\tfrac12e^{-\sigma t}e^{j\omega_0t}e^{-j\omega t}dt=\frac{1}{2\,[\sigma+j(\omega-\omega_0)]},\qquad|X|^2\propto\frac1{\sigma^2+(\omega-\omega_0)^2}.$$
The power is half its peak value when $|\omega-\omega_0|=\sigma$: a full width of $2\sigma$ rad/s, i.e. $\sigma/\pi$ Hz:
$$B=\frac{\sigma}{\pi}=-\frac{c\,\ln G}{2\pi L}.$$
Example, $L=17.5$ cm, $G=r_g=0.9$: $B=35000\cdot0.105/(2\pi\cdot17.5)=33$ Hz. In the code the formant displayed in the UI (orange curve) is exactly (9.1).

### 9.3 Zeros

The tube between glottis and lips has no zeros (all-pole) as long as the source is at the glottis and the output at the lips and there are no side branches. Zeros appear (i) with a side branch — the nasal tract (§11) — and (ii) when the source is not at the glottis: turbulence noise (§12.2), whose source is in the middle of the tube, produces **zeros** where the back cavity's impedance, seen from the source, is infinite — the resonances of the back cavity closed at the constriction end ($U=P_s/(Z_{\rm front}+Z_{\rm back})\to0$). That is why $/s/$ and $/\int/$ are shaped mainly by the front cavity.

*Transfer function from a series source (derivation).* Put a series pressure source $p_s$ at junction $j$. Looking towards the lips, propagate the state from the lip load (with $U_{\rm lip}=1$) back to the junction, as in §9.1: $(P_f,U_f)$. Looking towards the glottis, the back chain $\mathbf M_b=\begin{bmatrix}a&b\\c&d\end{bmatrix}$ (product of the section matrices from the glottis to the junction) must satisfy the passive Norton glottis, $U_g+Y_gP_g=0$, with $(P_g,U_g)=\mathbf M_b\,(p_L,U)^T$. This gives $p_L=-U\,Z_b$, $Z_b=\dfrac{d+Y_gb}{c+Y_ga}$. The source makes $p_R=p_L+p_s$ and the flows match, $(p_R,U)=U_{\rm lip}\,(P_f,U_f)$, hence
$$\boxed{\frac{U_{\rm lip}}{p_s}=\frac1{P_f+Z_b\,U_f}}\tag{9.2}$$
Its poles are those of the whole tube; its **zeros** are where $Z_b\to\infty$, i.e. $c+Y_ga=0$: the resonances of the back cavity closed at the junction. (`transferSource` in `analytic.js`; the speech-sounds page plots it for fricatives and for the burst of plosives.)

### 9.4 Spatial aliasing and band limits

Given $\theta=\omega\tau$ per section the frequency response of the discrete network is periodic with period $f_i$ and mirror-symmetric about $f_i/2$. We run at $f_i=2f_s$ and low-pass the decimated signal (the plane-wave model is invalid above ≈ 8 kHz in any case), so these images are removed.

### 9.5 Agreement between time and frequency domain

`test/tube.test.js` drives the KL network with a unit impulse (fixed $r_g$, lossless) for several area functions (uniform, /a/, /i/, a fricative-like shape), takes the FFT, and compares the first four peaks with (9.1): the agreement is within 0.5 % + 2 Hz. A second test does the same with the nasal port open at 1 cm². The two code paths share only constants and the nasal area profile, so this confirms (a) the junction algebra, (b) the glottal Norton termination, (c) the lip filter, (d) the three-port junction.

---

## 10. Losses

### 10.1 Physics

Three mechanisms attenuate plane waves in the vocal tract:

* **Viscous and thermal boundary layers** (Kirchhoff): for a circular tube of radius $a$,
$$\alpha_{\rm vt}(\omega)=\frac{1}{ac}\sqrt{\frac{\omega\nu}{2}}\Big(1+\frac{\gamma-1}{\sqrt{\rm Pr}}\Big)\quad[\text{Np/m}],$$
  $\nu\approx1.7\times10^{-5}$ m²/s the kinematic viscosity, Pr ≈ 0.72. *Derivation of the viscous part:* next to a wall the air must stop (no-slip), so the oscillating velocity $u_0e^{j\omega t}$ of the core flow is reduced in a thin layer: $u(y)=u_0\big(1-e^{-(1+j)y/\delta}\big)$, with $\delta=\sqrt{2\nu/\omega}$ (0.14 mm at 1 kHz) the layer thickness. The wall shear stress is $\eta\,\partial_yu|_0=\eta(1+j)u_0/\delta$, so the time-averaged power dissipated per unit wall area is $\tfrac12\operatorname{Re}[\tau u_0^*]=\eta|u_0|^2/(2\delta)$ ($\eta=\rho_0\nu$). Per unit length of tube (perimeter $2\pi a$) this is $\pi a\eta|u_0|^2/\delta$. The power travelling down the tube is $W=\tfrac12\,p\,U=\tfrac12\rho_0c\,|u_0|^2\pi a^2$ (using $p=\rho_0cu_0$ for a travelling wave). Power decays as $e^{-2\alpha x}$, so $2\alpha W=$ dissipation per length:
$$\alpha_v=\frac{\pi a\eta|u_0|^2/\delta}{2\cdot\tfrac12\rho_0c|u_0|^2\pi a^2}=\frac{\nu}{c\,a\,\delta}=\frac1{ac}\sqrt{\frac{\omega\nu}{2}}.$$
The thermal boundary layer (heat conduction to the wall) contributes the same form multiplied by $(\gamma-1)/\sqrt{\rm Pr}$, giving the bracket above (Kirchhoff 1868; Morse & Ingard 1968, §6.4). At 500 Hz and $a=1.2$ cm, $\alpha_{\rm vt}\approx0.057$ Np/m, i.e. a bandwidth $B=\alpha c/\pi\approx6$ Hz; at 3 kHz, 15 Hz. ∝ $\sqrt f$.
* **Wall vibration** (yielding soft tissue): acts as a compliance in parallel with the tube. It raises F1 slightly and, via its resistive part, widens low formants (measured $B_1\approx$ 30–60 Hz; Fant 1960, Flanagan 1972).
* **Glottal and radiation loss**: §8. At low frequency, the glottal loss $\ln r_g$ dominates for F1.

The measured bandwidths of the real tract at F1 are ≈ 50–100 Hz; viscous/thermal loss alone is much too small, and wall + glottal losses supply most of it.

### 10.2 What the code does

A single, frequency-independent per-section amplitude factor $g=1-d$ multiplies every wave at every tick. Per unit length, $\alpha_{\rm eq}=-\ln g/\Delta x\approx d\,f_i/c$ Np/cm, and since it is the same $\alpha$ for all frequencies the bandwidth it adds is
$$B_{\rm wall}=\frac{\alpha_{\rm eq}c}{\pi}=\frac{d\,f_i}{\pi}.$$
The default $d=0.0015$ at $f_i=96$ kHz gives 46 Hz; adding the glottal term (≈ 50 Hz for a mean $r_g\approx0.85$ via §9.2) gives ≈ 100 Hz for F1 — somewhat broader than the 50–80 Hz usually measured; lower the slider to taste. Real bandwidths grow with frequency; here only the lip radiation term does (§16). The nasal tract is lossier (mucosa, turbinates): its factor is $g_{\rm nasal}=1-\min(0.06,\,0.02+3d)$. The extra 0.02 was chosen by ear and by level: with the lighter loss first tried, the nasal murmur came out only 5 dB below the vowel and was heard as a vowel; at 0.02 it is ≈ 13 dB below, in the 10–20 dB range typical of real nasals.

The *Wall loss per section* slider in the UI sets $d$ (0 → lossless, 0.01 → strongly damped, "stuffed" vowel).

---

## 11. Nasal branch

### 11.1 Three-port junction

At the velopharyngeal port the oral tube (sections $j-1$ and $j$) and the first section of the nasal tract (area $A_n$, the port opening) meet. Let $a_k$ be the waves arriving at the junction along each of the three ports $k\in\{1,2,3\}$ with admittances $Y_k=A_k$, and $b_k$ those leaving. Pressure continuity: $a_k+b_k=p_J$ for all $k$. Flow conservation: $\sum_kY_k(a_k-b_k)=0$. Substituting $b_k=p_J-a_k$:
$$\boxed{p_J=\frac{2\sum_kY_ka_k}{\sum_kY_k},\qquad b_k=p_J-a_k}\tag{11.1}$$
![Three-port velum junction: oral tube on both sides and the nasal tube above](figures/07-nasal-junction.svg)

With two ports this is (5.1) again ($p_J=2(A_{i-1}a+A_ib)/(A_{i-1}+A_i)$, $d=p_J-b$, $c'=p_J-a$ ✓). Port 3 arrivals: the left-going wave $L^{\rm n}_0$ of the nasal tract. The code always uses (11.1) at the junction $j_v=\operatorname{round}(0.45N)$ — about 8 cm from the glottis — and simply lets $A_n$ be tiny ($10^{-4}$ cm²) when the velum is closed; the junction then degenerates smoothly into (5.1).

### 11.2 Nasal tract geometry

$M=\operatorname{round}(0.63\,N)$ sections (11 cm at 17.5 cm oral length), area $A^{\rm n}_k=1.4+2.6\sin\!\big(\pi\,(k/(M-1))^{0.8}\big)$ cm² for $k\ge1$: a 1.4 cm² nostril end, widening to ≈ 4 cm² in the nasal cavities. Section 0 has the area of the port. The nasal tract has its own radiation filter $\Gamma$ at the nostrils and its flow adds to the lip flow before differentiation.

### 11.3 Acoustic consequences

A side branch of input admittance $Y_n(\omega)$ in parallel with the oral path at $x_v$:

* the oral output has **zeros** where $Y_n\to\infty$ (the branch shorts the junction: the nasal tract's own resonances seen from the port, $Z_n^{\rm in}=0$) — these pull energy out of the vowel spectrum (typically a zero near 700–1500 Hz, depending on nasal length and port area);
* extra **poles** appear: the coupled system has more resonances (nasal formants near 250–300 Hz, strongest in /m n ŋ/);
* the sound radiates both from lips and nostrils. For /m/ the lips are shut ($A\to0.004$ cm²) and everything leaves via the nostrils: the "nasal murmur".

*Derivation of the zeros.* Insert a shunt admittance $Y_n$ at the junction between the glottal-side matrix $\mathbf M_b$ and the lip-side matrix $\mathbf M_f$ (each a product of (4.1) matrices):
$$\begin{bmatrix}P_g\\U_g\end{bmatrix}=\mathbf M_b\begin{bmatrix}1&0\\Y_n&1\end{bmatrix}\mathbf M_f\begin{bmatrix}Z_r\\1\end{bmatrix}.$$
A shunt admittance leaves the pressure unchanged and adds $Y_nP_J$ to the flow, where $P_J=(\mathbf M_f[Z_r;1]^T)_1$ is the junction pressure. With $\mathbf M_b=\begin{bmatrix}m_{11}&m_{12}\\m_{21}&m_{22}\end{bmatrix}$ and $U_J$ the junction flow, $U_g=m_{21}P_J+m_{22}(U_J+Y_nP_J)$. The transfer function is $H\propto1/U_g$ (output flow fixed at 1), so as $|Y_n|\to\infty$, $U_g\to\infty$ and $H\to0$: **a zero of the output wherever the side branch has infinite admittance**, i.e. where its input impedance vanishes, $Z_n^{\rm in}(\omega)=0$. For a nasal tube open at the nostrils and joined at the port, $Z_n^{\rm in}=jZ_n\tan(\omega\ell_n/c)$ (ideal), which vanishes at $\omega\ell_n/c=n\pi$, i.e. $f=nc/(2\ell_n)\approx1.6$ kHz for $\ell_n=11$ cm, shifted down by the finite port and the oral-side loading to the 700–1500 Hz range quoted above.

A **narrow** port gives weak coupling: a high-Q, weakly excited extra resonance. In `analytic.js` the nasal branch is dropped (`nasal:false`) when the port is < 0.03 cm² so that the spurious narrow nasal peak does not confuse the formant picker; the time-domain model keeps it.

---

## 12. Sources: voice and turbulence

### 12.1 Glottal flow

The input to the tract is the glottal volume velocity $U_g(t)$, a periodic pulse train with fundamental $f_0$ and open quotient $O_q$. A Rosenberg-type pulse is used (Rosenberg 1971): within a cycle $\phi\in[0,1)$,
$$g(\phi)=\begin{cases}\tfrac12\big(1-\cos(\pi\phi/t_p)\big)&0\le\phi<t_p\\[2pt]\cos\!\big(\tfrac{\pi}{2}\,(\phi-t_p)/t_n\big)&t_p\le\phi<t_p+t_n\\[2pt]0&\text{otherwise (closed phase)}\end{cases}$$
with opening fraction $t_p=O_q\,s/(1+s)$, closing fraction $t_n=O_q/(1+s)$, speed quotient $s=2+T$ and $O_q=0.85-0.45\,T$ where $T\in[0,1]$ is the *tension* slider (breathy → pressed). The flow is continuous; its derivative has a jump at closure of size $\pi/(2t_nT_0)$, which is the principal excitation of the tract (the "main excitation" of the LF model). *Why $-12$ dB/oct (derivation).* Let $g(t)$ be periodic with period $T$ and Fourier coefficients $c_k=\frac1T\int_0^Tg\,e^{-j\Omega t}dt$, $\Omega=2\pi k/T$. Integrate by parts once: $\int g\,e^{-j\Omega t}dt=\Big[\tfrac{g\,e^{-j\Omega t}}{-j\Omega}\Big]+\tfrac1{j\Omega}\int g'e^{-j\Omega t}dt$; the bracket vanishes (periodic, continuous). Again: $\int g'e^{-j\Omega t}dt=\Big[\tfrac{g'e^{-j\Omega t}}{-j\Omega}\Big]+\tfrac1{j\Omega}\int g''e^{-j\Omega t}dt$. If $g'$ is continuous except for one jump $J$ (at closure), the bracket contributes $J\,e^{-j\Omega t_c}/(j\Omega)$ and the last integral decays faster in $k$. Therefore
$$|c_k|\approx\frac{|J|}{T\,\Omega^2}=\frac{|J|\,T}{4\pi^2k^2}\quad(k\gg1/t_n):\qquad\text{amplitude}\propto k^{-2}\;=\;-12\text{ dB/octave}.$$
For the pulse above, only the closure has a derivative jump (at $\phi=0$ and at the peak both one-sided derivatives are $0$), of size $|J|=\pi/(2t_nT)$ in $dg/dt$, so $|c_k|\approx1/(8\pi t_nk^2)$. Radiation multiplies by $\omega\propto k$ (a differentiator), leaving $-6$ dB/oct, as in real speech above the first formants. Tension shortens $O_q$ and so raises the high harmonics and reduces the level of the first harmonic relative to the second ($H_1-H_2$ falls), as in real voices.

This is a shape model, not the more usual LF model (Fant, Liljencrants & Lin 1985), which has a continuous return phase and an extra parameter $t_a$. The LF derivative is the better source for studying voice quality; swapping `glottalFlow` for it is local.

Control of $f_0$: smoothing 20 ms; vibrato $\delta f_0/f_0=0.025\,v\,\sin2\pi\,5.5t$; per-cycle jitter $\pm0.4\%$.

### 12.2 Turbulence (fricatives, bursts, aspiration)

Fricatives and bursts come from turbulent jets at a constriction. The **Reynolds number** through a constriction of area $A_c$ and flow $U$: ${\rm Re}=Ud_h/(\nu A_c)$ with $d_h$ the hydraulic diameter; turbulence needs ${\rm Re}$ of order $10^3$ (Stevens 1998, ch. 8). Radiated noise power grows roughly as $\Delta P^{3}A_c$, i.e. the source pressure amplitude as $\Delta P^{3/2}A_c^{1/2}$ (Stevens 1971; 1998), where $\Delta P$ is the pressure drop across the constriction.

The model has no aerodynamics (no pressure/flow state), so it substitutes a hand-built source:

1. Find the narrowest section $m$ in the front 60 % of the tract (smallest $A_c$); the source junction is $j=m+1$.
2. Source amplitude $\propto F\;P^{3/2}\;\sqrt{A_c}\,\big(1-A_c/A_{\rm crit}\big)_+$ with $A_{\rm crit}=0.5$ cm², $P$ the lung-pressure control and $F$ the *frication gain*. The factor vanishes both when the tract is closed (no flow) and when it is wide open (no turbulence), and peaks near 0.1–0.2 cm² — where /s/ and /ʃ/ constrictions are.
3. White noise is low-passed by two one-pole sections at 8 kHz and then differentiated (a $+6$ dB/oct tilt, like the dipole-like spectrum of a turbulent jet), and enters as an **exact series pressure source** $p_s$ at the junction $j$ just downstream of the constriction. *Derivation:* a series source makes the pressure jump across the junction, $p_R-p_L=p_s$, with continuous flow. In wave variables, with $a,b$ arriving and $c',d$ leaving as in (5.1), $c'=d+b-a-p_s$ and $A_{j-1}(a-c')=A_j(d-b)$, whose solution is
$$d=(1+r_j)\,a-r_j\,b+\frac{A_{j-1}}{A_{j-1}+A_j}\,p_s,\qquad c'=r_j\,a+(1-r_j)\,b-\frac{A_j}{A_{j-1}+A_j}\,p_s.$$
   So the update is $R'_j\mathrel{+}=p_sA_{j-1}/(A_{j-1}+A_j)$ and $L'_{j-1}\mathrel{-}=p_sA_j/(A_{j-1}+A_j)$ (`TractModel.step`). The tract then filters it exactly as it filters anything else; the zeros noted in §9.3 shape the spectrum, and the frequency-domain counterpart is `transferSource()` (checked against the simulation in `test/lab.test.js`).
4. When voicing is on, the noise is multiplied by $1-0.7V(1-g)$: pulse-modulated noise for voiced fricatives.

**Intra-oral pressure.** A one-state aerodynamic model gives bursts a physical cause: $\dot P_o=50\,(P_l-P_o)-400\,(A_c+\tfrac12A_{\rm port})\,P_o$ (rates in s⁻¹, $A$ in cm²). The lungs fill the mouth through the glottis; the narrowest constriction and the velum port drain it. A closure drives $P_o\to P_l$; on release $P_o$ falls in ≈ 10 ms. The noise source amplitude uses $P_o^{3/2}$ instead of $P_l^{3/2}$, and voicing is attenuated by $1-0.85\,P_o/P_l$, so voiced stops lose their voicing during closure (the transglottal pressure drop collapses). Voiceless stops also carry aspiration (0.6) that continues into the vowel onset. As the closure releases, $A_c$ sweeps through the noise-producing range in 25 ms; *aspiration* (the /h/ source) is noise added at the glottis, modulated by $0.3+0.7g$.

The approach is a perceptual approximation, not a physical model. A real aerodynamic model (Birkholz, Jackèl & Kröger 2007) solves the flow through the glottis and constrictions with a Bernoulli and a dissipative term and builds up oral pressure during stops.

---

## 13. Perturbation theory: what moves a formant

*Question.* If the tongue narrows the tube slightly at $x_0$, which formants go up and which go down, and by how much? We want an answer that does not require re-solving the tube.

*Step 1: eigenproblem.* Write $p(x,t)=p(x)e^{j\omega t}$ in Webster's equation (3.3) and multiply by $A$: $(Ap')'+k^2Ap=0$ with $k=\omega/c$. With the boundary conditions $p'(0)=0$ (closed glottis) and $p(\ell)=0$ (open lips) this is a Sturm–Liouville eigenproblem, $-(Ap')'=\lambda Ap$, $\lambda=k^2$; the formants are the eigenvalues.

*Step 2: Rayleigh quotient.* Multiply by $p$ and integrate over $[0,\ell]$, integrating the first term by parts:
$$-\int_0^\ell p\,(Ap')'\,dx=-\big[A\,p\,p'\big]_0^\ell+\int_0^\ell A\,p'^2\,dx=\lambda\int_0^\ell A\,p^2\,dx.$$
The boundary term vanishes ($p'(0)=0$ at $x=0$, $p(\ell)=0$ at $x=\ell$), so
$$\lambda=\frac{N[p;A]}{D[p;A]},\quad N=\int_0^\ell A\,p'^2\,dx,\quad D=\int_0^\ell A\,p^2\,dx.$$
*Step 3: stationarity.* The quotient is *stationary* with respect to $p$ at an eigenfunction (the classical Rayleigh–Ritz result: the first variation of $\lambda[p]$ vanishes there, for trial functions satisfying $p(\ell)=0$). Therefore, when $A\to A+\delta A$, the eigenfunction changes by $\delta p=O(\delta A)$ but this changes $\lambda$ only at second order; to first order only the *explicit* dependence on $A$ counts:
$$\delta\lambda=\frac{\delta N-\lambda\,\delta D}{D}=\frac{\int\delta A\,(p'^2-\lambda p^2)\,dx}{\int A\,p^2\,dx},\qquad
\frac{\delta F_n}{F_n}=\frac12\frac{\delta\lambda}{\lambda}=\frac{\int\delta A\,\big(p'^2/\lambda-p^2\big)\,dx}{2\int A\,p^2\,dx}$$
(because $F\propto\sqrt\lambda$, $\delta F/F=\delta\lambda/(2\lambda)$). *Step 4: evaluate for the uniform tube.* For the uniform tube $p_n=\cos k_nx$, $k_n\ell=(2n-1)\pi/2$, $\int Ap^2=A\ell/2$ and $p'^2/\lambda-p^2=-\cos2k_nx$:
$$\boxed{\frac{\delta F_n}{F_n}=-\frac1{A\ell}\int_0^\ell\delta A(x)\,\cos(2k_nx)\,dx}\tag{13.1}$$
(Schroeder 1967; Fant 1960; Mrayati, Carré & Guérin 1988 build "distinctive regions" from the sign changes of this kernel.)

Reading (13.1):

* $\delta A<0$ (constriction) at a point where $\cos2k_nx=+1$ **raises** $F_n$; where it is $-1$ **lowers** $F_n$. Since $\cos2k_nx=1-2\sin^2k_nx=2p^2/p_{\max}^2-1$, the kernel is $+1$ at pressure antinodes (and so velocity nodes) and $-1$ at velocity antinodes. *Constrict where the volume velocity is large and the formant goes down; constrict where the pressure is large and it goes up.*
* At the lips $x=\ell$, $\cos2k_n\ell=\cos(2n-1)\pi=-1$ for **all** $n$: a lip constriction lowers *all* formants. The sign at the glottis is $+1$ for all $n$: a glottal-end constriction raises all of them. This is the acoustic reason why lip rounding lowers all formants (as in /u/). The glottal-end result is consistent with the role of the epilarynx tube in bringing F3 and F4 together (Sundberg 1974), though a 1.6 cm² tube against 4.2 cm² is too large a perturbation for first-order theory to be quantitative.
* For F1 ($n=1$): the kernel $\cos(\pi x/\ell)$ is positive for the back half and negative for the front half, so a pharyngeal constriction raises F1 and an oral/labial one lowers it (/a/ has a narrow pharynx and a wide mouth: high F1; /i/ and /u/ have a narrow oral part: low F1).
* For F2 ($n=2$): the kernel is $\cos(3\pi x/\ell)$, which changes sign twice. At a palatal constriction ($x\approx0.7\ell$) it is $\cos(2.1\pi)=+0.95$, so the constriction *raises* F2 — /i/'s high F2. At a velar–upper-pharyngeal one ($x\approx0.45$–$0.5\ell$) it is $\cos(1.35\pi)=-0.45$ to $0$, so F2 falls (/u/, /o/).

This first-order picture is what the vowel triangle is tuned against.

---

## 14. The articulatory layer

The area function is a function of articulators. Everything here is hand-designed, in `src/articulation.js`; it is not an anatomical model and it is not fitted to MRI data. Its job is to produce plausible area functions with a handful of *meaningful* controls.

### 14.1 Area function

On a normalised axis $x\in[0,1]$ (glottis → lips), with $G(x;\mu,\sigma)=\exp\!\big[-\tfrac12((x-\mu)/\sigma)^2\big]$ and $s(x;a,b)$ a smoothstep, build $\ln A$ additively (so effects multiply areas and areas stay positive):

$$\ln A(x)=\ln A_0(x)\;+\;G(x;x_b,0.12)\,\delta_b\;+\;\kappa\,G(x;1-x_b,0.14)\;+\;J\ln1.8\;s(x;0.45,0.9)\;+\;G(x;1,0.05)\,\delta_\ell\;+\;G(x;x_t,0.035)\,\delta_t.$$

* **Neutral shape** $A_0(x)=1.6+2.6\,s(x;0.03,0.15)$ cm²: a 1.6 cm² laryngeal tube (≈ 2 cm) opening into a 4.2 cm² tract.
* **Tongue body**: constriction of place $x_b$ and area $A_b$: $\delta_b=\ln A_b-\ln A_0(x_b)$ (either sign).
* **Volume compensation**: when $\delta_b<0$ the tongue moves air volume elsewhere: a widening $\kappa=-0.3\,\delta_b$ is added at the mirror position $1-x_b$ (the pharynx widens when the tongue fronts for /i/, and the mouth when the tongue retracts). Crude but it gets F3 and the F1–F2 spread roughly right.
* **Jaw** $J\in[0,1]$: widens the oral half by a factor 1.8.
* **Lips**: $\delta_\ell=\ln A_\ell-\ln A(1)_{\rm pre}$ — the area at the very end is set exactly to $A_\ell$.
* **Tongue tip** $(x_t,A_t)$: only ever a constriction, $\delta_t=\min\big(0,\ln A_t-\ln A_{\rm pre}(x_t)\big)$.
* All areas are clamped at $\ge 0.002$ cm² (total closure leaks 0.2 mm² so that $|r|<1$).

The 64-point profile is resampled to the $N$ sections of the current tract by log-linear interpolation (`resampleProfile`).

### 14.2 The vowel triangle

Three corner vowels are specified by $(x_b,A_b,J,A_\ell)$:

| | $x_b$ | $A_b$ (cm²) | $J$ | $A_\ell$ (cm²) |
|---|---|---|---|---|
| /i/ | 0.70 | 0.35 | 0 | 4.5 |
| /u/ | 0.50 | 0.50 | 0 | 0.22 |
| /a/ | 0.33 | 1.30 | 1 | 8.0 |

Other vowels are barycentric mixtures: linear for $x_b$ and $J$, geometric (log) for areas. /e/ = (0.68 i, 0.32 a), /o/ = (0.6 u, 0.4 a), /ɛ/ = (0.4 i, 0.6 a), /ɔ/ = (0.4 u, 0.6 a). Formants of the resulting tubes (lossy: $d=0.0015$, $r_g=0.85$; peaks of (9.1) with the velum closed) against average adult-male values (Peterson & Barney 1952):

| vowel | model F1/F2/F3 (Hz) | Peterson–Barney |
|---|---|---|
| /ɑ/ ("a") | 663 / 1175 / 2564 | 730 / 1090 / 2440 |
| /i/ | 223 / 2343 / 2699 | 270 / 2290 / 3010 |
| /u/ | 330 / 932 / 2712 | 300 / 870 / 2240 |
| neutral | 504 / 1488 / 2486 | (500 / 1500 / 2500, theory) |
| /e/ | 367 / 1756 / 2568 | — |
| /o/ | 463 / 959 / 2726 | — |

Good to roughly ±10–20 % on F1/F2; F3 of /i/ and /u/ is off by 10–20 % — the compensation rule is too crude to resolve the third formant, which depends on the shape of the front cavity.

### 14.3 Consonants and the sequencer

Each phoneme is a target of (articulators + voicing + frication + aspiration), with a duration and a transition time (`PHONEMES`). Stops: closure area 0.004 cm² at the lips, tongue tip (alveolar, $x_t=0.88$) or body (velar, $x_b=0.62$), 25 ms transition; voiceless stops have $V=0$ (so closure is silent) and frication gain 0.9, so the release produces a burst; voiced ones have $V=1$, gain 0.35. Fricatives: tip constriction 0.12 cm² at $x_t=0.87$ (/s/) or 0.3 cm² at 0.86 with lip rounding 1.6 cm² (/ʃ/). Nasals: closure plus velum opening 1.2 cm². /h/ copies the articulation of the next phoneme (coarticulation) with $V=0$ and aspiration 1. Transitions use a smoothstep $3s^2-2s^3$ (geometric for areas). Pitch: linear declination $f_0\,(1-0.12\,t/T)$, stressed tokens ×1.15.

---

## 15. Implementation notes and code map

| Topic | Where |
|---|---|
| $\Delta x=c/f_i$, section counts, $\Gamma(z)$ coefficients, glottal pulse | `src/dsp.js` (`sectionCount`, `radiationCoeffs`, `glottalFlow`) |
| KL update (§6), glottis (§8.1), lips (§8.2), nasal junction (§11.1) | `TractModel.step` |
| Voice: source, noise, $r_g$ coupling, smoothing, decimation | `Voice.render`, `Voice._block` |
| Chain matrices (§9) | `src/analytic.js` (`transfer`, `findPeaks`) |
| Area function, vowels, phonemes, sequencer (§14) | `src/articulation.js` |
| AudioWorklet glue | `src/processor.js` |
| UI, canvases | `src/app.js`, `index.html` |
| Digital-filter page: lattice, poles, Levinson, LPC (§7) | `filters.html`, `src/filters-core.js` (tested: lattice = direct form, same formants as the KL tube, Levinson recovers k) |
| Speech-sounds page (cards generated from the model) | `sounds.html`, `src/sounds.js` |
| Tube lab: any number of sections $N\ge1$, free areas, selectable ends | `src/lab-dsp.js`, `src/lab.js`, `lab.html`; tests `test/lab.test.js` check $F_n=(2n-1)f_i/(4N)$ for $N=1,2,3,5,12$ and simulation vs. chain matrices for arbitrary shapes |
| Tests | `test/tube.test.js` (`npm test`) |

**Internal rate.** $f_i=2f_s$ for $f_s<88.2$ kHz, else $f_s$. Of each pair of internal ticks the output takes $0.25\,y_{\rm prev}+0.5\,y_0+0.25\,y_1$ (3-tap half-band-ish low-pass) and then an 8 kHz second-order Butterworth. The residual alias energy lies above 8 kHz where the tube model is meaningless anyway.

**Parameter smoothing.** Area function: one-pole smoothing of the section areas (linear, not log) with time constant 8 ms, once per 64-sample block (including re-computation of $r_i$ and the lip filters). $f_0$ 20 ms; voicing/tension/aspiration/frication 10 ms; lung pressure 12 ms attack, 40 ms release. Tract length changes rebuild the model (state is cleared; a short click is possible).

**Tract length quantisation.** $N=\operatorname{round}(L f_i/c)$; the effective length is $N c/f_i$ (17.5 cm → 17.50 cm at $f_s=48$ kHz, $N=48$; at 44.1 kHz $f_i=88.2$ kHz, $N=44$, 17.46 cm; a requested 14 cm becomes $N=35$, 13.9 cm).

**Stability.** $|r_i|<1$ by construction; waves are multiplied by $g<1$; $\Gamma(z)$ is stable. The tests drive the model with random area functions spanning 0.002–60 cm² (changing 20 times) and random excitation, and check for finiteness and boundedness.

---

## 16. What the model leaves out

* **Aerodynamics.** There is no pressure and flow state: no subglottal pressure, no Bernoulli glottis, no oral pressure build-up during stops. Frication and bursts are driven by a hand-built function of constriction area (§12.2). Consequence: no *nonlinear source–tract interaction* — the tract does not skew the glottal pulse. Ishizaka & Flanagan (1972) and Birkholz et al. (2007) include these effects.
* **Frequency-dependent loss.** One loss factor $g$ for all frequencies. Real losses grow like $\sqrt f$ (viscous/thermal), the wall impedance gives a different, resonant, dependence.
* **Wall vibration** (compliance of the soft walls shifts F1 up 3–5 %).
* **Conical/curved geometry.** Fixing $\Delta x=c/f_i$ means no fractional delays; a smooth tract sampled in 0.36 cm steps is fine for formants but, e.g., a very narrow sudden constriction has the wrong end-correction (lumped inertance at the step). Välimäki & Karjalainen (1994) add conical sections and fractional-delay filters.
* **Side cavities**: piriform sinuses (zeros at ≈ 4–5 kHz), valleculae, paranasal sinuses (nasal zeros).
* **Subglottal tract** (the trachea gives poles at ≈ 600, 1500, 2300 Hz and zeros affecting breathy voices).
* **3-D effects** above the cut-off (§2) and the lip's directivity: the far-field of a lip opening is not a baffled piston at high $ka$.
* **Articulation**: the area-function model has no constraint from anatomy. It cannot produce the full range of natural phonemes (no true /θ ð ʃ tʃ/ place distinctions, /f v/ via a lip constriction instead of the teeth, /r/ approximated).
* **Prosody**: only a declination and a crude stress.

---

## 17. References

* Kelly, J. L., Lochbaum, C. C. (1962). *Speech synthesis.* Proc. 4th Int. Congress on Acoustics, Copenhagen, paper G42, 1–4.
* Fant, G. (1960). *Acoustic Theory of Speech Production.* Mouton, The Hague.
* Flanagan, J. L. (1972). *Speech Analysis, Synthesis and Perception*, 2nd ed. Springer. (Radiation load, losses, wall impedance, nasal tract.)
* Webster, A. G. (1919). Acoustical impedance, and the theory of horns and of the phonograph. *Proc. Natl. Acad. Sci. USA* 5, 275–282.
* Morse, P. M., Ingard, K. U. (1968). *Theoretical Acoustics.* McGraw-Hill. (Radiation impedance of a baffled piston; boundary-layer attenuation.)
* Levine, H., Schwinger, J. (1948). On the radiation of sound from an unflanged circular pipe. *Phys. Rev.* 73, 383–406.
* Markel, J. D., Gray, A. H. (1976). *Linear Prediction of Speech.* Springer. (Lattice / tube equivalence.)
* Wakita, H. (1973). Direct estimation of the vocal tract shape by inverse filtering of acoustic speech waveforms. *IEEE Trans. Audio Electroacoust.* 21(5), 417–427.
* Sondhi, M. M. (1979). Estimation of vocal-tract areas: the need for acoustical measurements. *IEEE Trans. ASSP* 27(3), 268–273.
* Smith, J. O. *Physical Audio Signal Processing.* W3K Publishing, online (ccrma.stanford.edu/~jos/pasp/). (Digital waveguides, Kelly–Lochbaum junction, scattering and passivity.)
* Välimäki, V., Karjalainen, M. (1994). Improving the Kelly–Lochbaum vocal tract model using conical tube sections and fractional delay filtering techniques. *Proc. ICSLP*, Yokohama, 615–618.
* Stevens, K. N. (1998). *Acoustic Phonetics.* MIT Press. (Turbulence noise, nasalisation, vowel acoustics.)
* Stevens, K. N. (1971). Airflow and turbulence noise for fricative and stop consonants: static considerations. *J. Acoust. Soc. Am.* 50, 1180–1192.
* Stevens, K. N., House, A. S. (1955). Development of a quantitative description of vowel articulation. *J. Acoust. Soc. Am.* 27, 484–493.
* Schroeder, M. R. (1967). Determination of the geometry of the human vocal tract by acoustic measurements. *J. Acoust. Soc. Am.* 41, 1002–1010. (Perturbation of formants by area changes.)
* Mrayati, M., Carré, R., Guérin, B. (1988). Distinctive regions and modes: a new theory of speech production. *Speech Communication* 7, 257–286.
* Fant, G., Liljencrants, J., Lin, Q. (1985). A four-parameter model of glottal flow. *STL-QPSR* 26(4), 1–13.
* Rosenberg, A. E. (1971). Effect of glottal pulse shape on the quality of natural vowels. *J. Acoust. Soc. Am.* 49, 583–590.
* Ishizaka, K., Flanagan, J. L. (1972). Synthesis of voiced sounds from a two-mass model of the vocal cords. *Bell Syst. Tech. J.* 51(6), 1233–1268.
* Story, B. H. (2005). A parametric model of the vocal tract area function for vowel and consonant simulation. *J. Acoust. Soc. Am.* 117(5), 3231–3254.
* Birkholz, P., Jackèl, D., Kröger, B. J. (2007). Simulation of losses due to turbulence in the time-varying vocal system. *IEEE Trans. Audio Speech Lang. Process.* 15(4), 1218–1226.
* Sundberg, J. (1974). Articulatory interpretation of the "singing formant". *J. Acoust. Soc. Am.* 55, 838–844.
* Birkholz, P. (2013). Modeling consonant–vowel coarticulation for articulatory speech synthesis. *PLoS ONE* 8(4): e60603.
* Rothenberg, M. (1981). Acoustic interaction between the glottal source and the vocal tract. In K. N. Stevens & M. Hirano (eds.), *Vocal Fold Physiology*, University of Tokyo Press, 305–328.
* Titze, I. R. (2008). Nonlinear source–filter coupling in phonation: theory. *J. Acoust. Soc. Am.* 123, 2733–2749.
* Chiba, T., Kajiyama, M. (1941). *The Vowel: Its Nature and Structure.* Tokyo-Kaiseikan.
* Peterson, G. E., Barney, H. L. (1952). Control methods used in a study of the vowels. *J. Acoust. Soc. Am.* 24, 175–184.

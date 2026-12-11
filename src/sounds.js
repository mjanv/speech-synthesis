// "Speech sounds in the tube model": one card per sound, everything computed live from src/.
import { Voice, internalRate, sectionCount, resampleProfile, C, clamp } from './dsp.js';
import { transfer, transferSource, findPeaks, linspace } from './analytic.js';
import { areaProfile, makeSequence, ART_DEFAULT, SRC_DEFAULT, PHONEMES } from './articulation.js';

const FS = 48000, FI = internalRate(FS), N = sectionCount(17.5, FI), DX = C / FI;       // section length, cm
const FREQS = linspace(40, 8000, 800);
const FMAX = 8000;

// ── phoneme → articulation ───────────────────────────────────────────────
function artOf(sym, over = {}) {
  const base = PHONEMES[sym].inherit ? { ...PHONEMES.a, ...PHONEMES[sym] } : PHONEMES[sym];
  return { ...ART_DEFAULT, ...SRC_DEFAULT, ...base, ...over };
}
const minSection = (areas) => { let m = 1e9, k = N - 1; for (let i = Math.floor(0.4 * N); i < N; i++) if (areas[i] < m) { m = areas[i]; k = i; } return { k, area: m }; };

// ── analysis shown on each card ──────────────────────────────────────────
function dipsOf(db, freqs, fmin = 300, fmax = 6500) {
  const out = [];
  for (let i = 3; i < db.length - 3; i++) {
    if (freqs[i] < fmin || freqs[i] > fmax) continue;
    if (db[i] < db[i - 1] && db[i] <= db[i + 1]) {
      let hi = -1e9; for (let k = Math.max(0, i - 25); k < Math.min(db.length, i + 25); k++) hi = Math.max(hi, db[k]);
      if (hi - db[i] > 8) out.push(freqs[i]);
    }
  }
  return out;
}
function analyse(card) {
  const art = artOf(card.sym, card.over);
  const prof = areaProfile(art), areas = resampleProfile(prof, N);
  let H, label, junction = null, facts = [];
  if (card.mode === 'vowel') {
    H = transfer(areas, FREQS, { fi: FI, damping: 0.0015, rg: 0.85, port: 0, nasal: false });
    label = 'tract transfer function T(f)   [glottal source]';
  } else if (card.mode === 'nasal') {
    H = transfer(areas, FREQS, { fi: FI, damping: 0.0015, rg: 0.85, port: art.velum, nasal: true });
    label = 'T(f) with the velum open   [lips + nostrils]';
  } else {
    const a2 = card.release ? resampleProfile(areaProfile(artOf(card.sym, { ...card.release })), N) : areas;
    const { k } = minSection(a2);
    junction = clamp(k + 1, 1, N - 1);
    H = transferSource(a2, junction, FREQS, { fi: FI, damping: 0.0015, rg: 0.85 });
    label = card.release ? 'burst filter: noise source at the released constriction → lips' : 'noise filter: source at the constriction → lips';
    const Lf = (N - junction) * DX;
    facts.push(`front cavity ${Lf.toFixed(1)} cm · c/4L ≈ ${Math.round(C / (4 * Math.max(Lf, DX)))} Hz`);
  }
  const db = Array.from(H, (v) => 20 * Math.log10(v + 1e-30));
  const peaks = findPeaks(FREQS, H, 150, 7500, 6, 40);
  const dips = card.mode === 'nasal' || card.mode === 'burst' || card.mode === 'noise' ? dipsOf(db, FREQS) : [];
  return { art, prof, db, peaks, dips, label, junction, facts };
}

// ── synthesis of the example syllable ────────────────────────────────────
function renderSequence(text, f0 = 120) {
  const seq = makeSequence(text, f0), v = new Voice(FS), out = new Float32Array(Math.ceil(seq.duration * FS));
  for (let i = 0; i < out.length; i += 128) {
    const p = seq.at(i / FS);
    v.setParams({ profile: areaProfile({ ...ART_DEFAULT, ...p }), f0: p.f0, pressure: p.pressure * 0.8, voicing: p.voicing, tension: p.tension, aspiration: p.aspiration, frication: p.frication, velum: p.velum });
    if (i === 0) v.snap();
    v.render(out.subarray(i, Math.min(i + 128, out.length)));
  }
  return out;
}
function renderCustom(card) {
  const art = artOf(card.sym, card.over), v = new Voice(FS), out = new Float32Array(Math.round(FS * (card.dur ?? 0.7)));
  v.setParams({ profile: areaProfile(art), f0: 120, pressure: 0, voicing: art.voicing, tension: art.tension, aspiration: art.aspiration, frication: art.frication, velum: art.velum }); v.snap();
  for (let i = 0; i < out.length; i += 128) {
    const t = i / FS, dur = out.length / FS;
    v.setParams({ pressure: 0.8 * Math.min(1, t / 0.05, (dur - t) / 0.1) });
    v.render(out.subarray(i, Math.min(i + 128, out.length)));
  }
  return out;
}

// ── tiny FFT + spectrogram ───────────────────────────────────────────────
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k), a = i + k, b = i + k + len / 2;
      const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
}
function spectrogram(x, win = 512, hop = 128) {
  const bins = Math.floor((FMAX / FS) * win), frames = Math.max(1, Math.floor((x.length - win) / hop));
  const mag = new Float32Array(frames * bins), re = new Float64Array(win), im = new Float64Array(win);
  let mx = -1e9;
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < win; i++) { re[i] = x[f * hop + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (win - 1))); im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < bins; b++) { const d = 20 * Math.log10(Math.hypot(re[b], im[b]) + 1e-9); mag[f * bins + b] = d; if (d > mx) mx = d; }
  }
  return { mag, frames, bins, mx };
}

// ── drawing ──────────────────────────────────────────────────────────────
const fitCanvas = (cv, w, h) => { const d = Math.min(2, devicePixelRatio || 1); cv.width = w * d; cv.height = h * d; return [cv.getContext('2d'), d]; };

function drawTube(cv, an) {
  const [c, d] = fitCanvas(cv, 320, 96); const W = cv.width, H = cv.height;
  const x0 = 8 * d, x1 = W - 8 * d, cy = H * 0.66, s = 17 * d, P = an.prof.length;
  const wallPath = (sign) => { c.beginPath(); for (let k = 0; k < P; k++) { const x = x0 + (k / (P - 1)) * (x1 - x0), y = cy + sign * Math.sqrt(an.prof[k] / Math.PI) * s; k ? c.lineTo(x, y) : c.moveTo(x, y); } };
  c.beginPath(); for (let k = 0; k < P; k++) { const x = x0 + (k / (P - 1)) * (x1 - x0); k ? c.lineTo(x, cy - Math.sqrt(an.prof[k] / Math.PI) * s) : c.moveTo(x, cy - Math.sqrt(an.prof[k] / Math.PI) * s); }
  for (let k = P - 1; k >= 0; k--) c.lineTo(x0 + (k / (P - 1)) * (x1 - x0), cy + Math.sqrt(an.prof[k] / Math.PI) * s);
  c.closePath(); c.fillStyle = 'rgba(255,166,87,.16)'; c.fill();
  c.strokeStyle = '#c9d1d9'; c.lineWidth = 1.6 * d; wallPath(-1); c.stroke(); wallPath(1); c.stroke();
  const xv = x0 + 0.45 * (x1 - x0);
  if (an.art.velum > 0.03) {          // nasal branch
    const w = Math.max(2 * d, Math.sqrt(an.art.velum / Math.PI) * s * 1.2);
    c.fillStyle = 'rgba(86,211,100,.75)'; c.fillRect(xv - w / 2, 14 * d, w, cy - 14 * d - Math.sqrt(an.prof[Math.round(0.45 * (P - 1))] / Math.PI) * s);
    c.strokeStyle = '#56d364'; c.lineWidth = 1.5 * d; c.beginPath(); c.moveTo(xv, 14 * d); c.lineTo(x1 - 10 * d, 14 * d); c.stroke();
    c.fillStyle = '#56d364'; c.font = `${10 * d}px system-ui`; c.fillText('nose', x1 - 36 * d, 10 * d);
  }
  if (an.junction) {                   // noise source marker
    const x = x0 + (an.junction / N) * (x1 - x0);
    c.fillStyle = '#ff7b72'; c.beginPath(); c.moveTo(x, cy - 3 * s + 2 * d); c.lineTo(x - 5 * d, cy - 3 * s - 8 * d); c.lineTo(x + 5 * d, cy - 3 * s - 8 * d); c.closePath(); c.fill();
    c.font = `${10 * d}px system-ui`; c.fillText('noise source', Math.min(x + 8 * d, W - 70 * d), cy - 3 * s - 2 * d);
  }
  c.fillStyle = '#5c6773'; c.font = `${10 * d}px system-ui`; c.fillText('glottis', x0, H - 4 * d); c.textAlign = 'end'; c.fillText('lips', x1, H - 4 * d); c.textAlign = 'start';
}
function drawFilter(cv, an) {
  const [c, d] = fitCanvas(cv, 320, 110), W = cv.width, H = cv.height;
  const X = (f) => (f / FMAX) * W; c.font = `${10 * d}px system-ui`;
  c.strokeStyle = '#1e252e'; c.fillStyle = '#5c6773'; c.lineWidth = d;
  for (let f = 0; f <= 8000; f += 1000) { c.beginPath(); c.moveTo(X(f), 0); c.lineTo(X(f), H); c.stroke(); c.fillText(f / 1000 + 'k', X(f) + 2 * d, H - 3 * d); }
  const mx = Math.max(...an.db), Y = (v) => H * (0.1 + 0.8 * clamp((mx - v) / 60, 0, 1));
  c.beginPath(); c.moveTo(0, H); an.db.forEach((v, i) => c.lineTo(X(FREQS[i]), Y(v))); c.lineTo(W, H); c.closePath(); c.fillStyle = 'rgba(255,166,87,.15)'; c.fill();
  c.beginPath(); an.db.forEach((v, i) => (i ? c.lineTo(X(FREQS[i]), Y(v)) : c.moveTo(X(FREQS[i]), Y(v)))); c.strokeStyle = '#ffa657'; c.lineWidth = 2 * d; c.stroke();
  c.fillStyle = '#ffa657'; c.textAlign = 'center';
  an.peaks.slice(0, 4).forEach((f, i) => c.fillText(`${Math.round(f)}`, X(f), (10 + (i % 2) * 11) * d));
  c.fillStyle = '#58a6ff'; an.dips.slice(0, 3).forEach((f) => { c.beginPath(); c.arc(X(f), Y(an.db[Math.round(((f - 40) / (8000 - 40)) * (FREQS.length - 1))]) + 2 * d, 3.5 * d, 0, 7); c.fill(); c.fillText(`${Math.round(f)}`, X(f), H - 14 * d); });
  c.textAlign = 'start';
}
function drawSpec(cv, sg, an) {
  cv.width = sg.frames; cv.height = sg.bins;
  const c = cv.getContext('2d'), img = c.createImageData(sg.frames, sg.bins), lo = sg.mx - 70;
  for (let f = 0; f < sg.frames; f++) for (let b = 0; b < sg.bins; b++) {
    const t = clamp((sg.mag[f * sg.bins + b] - lo) / 70, 0, 1), o = 4 * ((sg.bins - 1 - b) * sg.frames + f);
    img.data[o] = 255 * Math.min(1, t * 1.6); img.data[o + 1] = 255 * Math.max(0, t * 1.5 - 0.5) ** 1.2; img.data[o + 2] = 255 * Math.max(0, t - 0.8) * 2 + 40 * (1 - t); img.data[o + 3] = 255;
  }
  c.putImageData(img, 0, 0);
}

// ── page content ─────────────────────────────────────────────────────────
const P = (...a) => a.join('');
const FAMILIES = [
  {
    id: 'vowels', title: 'Vowels  /a e i o u/', intro: P(
      '<p><b>Configuration.</b> Open tract (no constriction below about 0.3 cm²), velum closed, vocal folds vibrating. <b>Source:</b> periodic glottal flow. <b>Filter:</b> all-pole — the radiated spectrum is a harmonic comb under a smooth envelope with peaks F1, F2, F3… (theory §2b, §9).</p>',
      '<p><b>What the formants mean.</b> F1 rises when the tract is wide open at the front and narrow at the back (low vowels: jaw down, pharynx narrow), and falls for high vowels. F2 rises when the main constriction moves forward (palatal /i/) and falls when it moves back and the lips round (/u/). Lip rounding lowers every formant — it is a constriction at the point where the volume velocity is largest (perturbation rule, theory §13).</p>',
      '<p><b>In the model.</b> Three corner vowels /i u a/ are set by tongue-body place and constriction, jaw and lip opening; /e o ɛ ɔ/ are mixtures of the corners (the vowel triangle in the synthesiser). The curve under each card is the exact transfer function of that shape.</p>',
      '<div id="vowel-table"></div>'),
    cards: [
      { sym: 'a', ipa: 'a', title: 'open, back', mode: 'vowel', play: "a'", note: 'Jaw open, narrow pharynx: high F1, F2 close to F1.' },
      { sym: 'i', ipa: 'i', title: 'close, front', mode: 'vowel', play: "i'", note: 'Palatal constriction, wide pharynx: low F1, high F2.' },
      { sym: 'u', ipa: 'u', title: 'close, back, rounded', mode: 'vowel', play: "u'", note: 'Rounded lips (0.2 cm²) and a back constriction lower F1 and F2.' },
      { sym: 'e', ipa: 'e', title: 'close-mid, front', mode: 'vowel', play: "e'", note: '68 % /i/ + 32 % /a/ in the vowel triangle.' },
      { sym: 'o', ipa: 'o', title: 'close-mid, back', mode: 'vowel', play: "o'", note: '60 % /u/ + 40 % /a/.' },
      { sym: '@', ipa: 'ə', title: 'neutral (schwa)', mode: 'vowel', play: "@'", note: 'The unperturbed tube: formants near 500 / 1500 / 2500 Hz, the quarter-wave series.' },
    ],
  },
  {
    id: 'nasals', title: 'Nasals  /m n ŋ/', intro: P(
      '<p><b>Configuration.</b> The oral tract is <i>closed</i> at the lips (/m/), the tongue tip (/n/) or the tongue body (/ŋ/), and the velum is open (port ≈ 1.2 cm²). All sound leaves through the nose. <b>Source:</b> voicing.</p>',
      '<p><b>Acoustics.</b> The closed oral cavity is a <i>side branch</i> of the nose-bound path. Where that branch resonates it shorts the junction, so the output has <b>zeros</b> (antiformants, blue dots in the plots) — the longer the closed branch, the lower the zero: roughly 1 kHz for /m/ and 1.5–2 kHz for /n/, and still higher (and weaker) for /ŋ/, whose closed branch is the shortest (Fant 1960; Stevens 1998; compare with the dots computed here). The nasal tract itself adds a strong low-frequency resonance near 250–300 Hz and heavily damped higher ones, so the <b>murmur</b> is a low, dark hum about 10–20 dB below the neighbouring vowels. The place of articulation is carried mostly by the <b>formant transitions</b> of the adjacent vowels, not by the murmur.</p>',
      '<p><b>In the model.</b> Three-port velum junction (theory §11.1); nasal tract of 11 cm with extra mucosal loss so that the murmur sits about 13 dB below the vowel (§10.2). The velum opens ~40 ms <i>before</i> and closes ~40 ms <i>after</i> the closure, nasalising the neighbouring vowels — without this, "mama" sounds like "lala".</p>'),
    cards: [
      { sym: 'm', ipa: 'm', title: 'bilabial', mode: 'nasal', play: "m a' m a", note: 'Lips closed: the longest oral side branch, so the lowest zero.' },
      { sym: 'n', ipa: 'n', title: 'alveolar', mode: 'nasal', play: "n a' n a", note: 'Tongue tip closure at 88 % of the tract: shorter branch, higher zero.' },
      { sym: 'N', ipa: 'ŋ', title: 'velar', mode: 'nasal', play: "a' N a'", note: 'Tongue-body closure far back: the shortest branch, the highest zero.' },
    ],
  },
  {
    id: 'plosives', title: 'Plosives  /p t k b d g/', intro: P(
      '<p>A plosive is an event in four phases: <b>closure</b> (the tube is shut, pressure builds in the mouth), <b>burst</b> (the release: a short transient plus noise from the opening constriction), <b>aspiration</b> (noise through the glottis and the narrow opening while the folds are still apart) and <b>voicing onset</b>. The gap between release and voicing onset is the <i>voice onset time</i>, the main cue of voiced versus voiceless.</p>',
      '<p><b>Place of articulation</b> is in the burst spectrum. The noise is produced at the release point and filtered only by the cavity <i>in front of</i> it: for /p b/ there is no front cavity — a flat, weak spectrum; for /t d/ a short cavity (≈ 2 cm): energy above 3–4 kHz; for /k g/ a long one (≈ 6 cm): a compact peak at 2–3 kHz. The plots show that filter computed for the released shape (noise source at the constriction, theory §9.3).</p>',
      '<p><b>In the model.</b> A one-state aerodynamic model: oral pressure P<sub>o</sub> fills through the glottis and drains through the narrowest constriction (<span class="eq">dP<sub>o</sub>/dt = 50(P<sub>l</sub> − P<sub>o</sub>) − 400(A<sub>c</sub> + ½A<sub>port</sub>)P<sub>o</sub></span>). A closure drives P<sub>o</sub> up; on release the noise amplitude ∝ P<sub>o</sub><sup>3/2</sup> makes the burst and decays in ~10 ms. Voicing is attenuated by (1 − 0.85 P<sub>o</sub>/P<sub>l</sub>), so voiced stops lose voicing in the closure, and voiceless stops carry aspiration that runs into the vowel.</p>'),
    cards: [
      { sym: 'p', ipa: 'p', title: 'voiceless bilabial', mode: 'burst', release: { lips: 0.15 }, play: "p a'", note: 'No front cavity: flat, weak burst, then aspiration.' },
      { sym: 'b', ipa: 'b', title: 'voiced bilabial', mode: 'burst', release: { lips: 0.15 }, play: "a' b a'", note: 'Voicing continues (weakly) through the closure; short onset delay.' },
      { sym: 't', ipa: 't', title: 'voiceless alveolar', mode: 'burst', release: { tta: 0.15 }, play: "t a'", note: 'Short front cavity: bright burst.' },
      { sym: 'd', ipa: 'd', title: 'voiced alveolar', mode: 'burst', release: { tta: 0.15 }, play: "a' d a'", note: 'As /t/ with a voice bar in the closure.' },
      { sym: 'k', ipa: 'k', title: 'voiceless velar', mode: 'burst', release: { tba: 0.15 }, play: "k a'", note: 'Long front cavity: compact mid-frequency burst.' },
      { sym: 'g', ipa: 'g', title: 'voiced velar', mode: 'burst', release: { tba: 0.15 }, play: "a' g a'", note: 'As /k/ with a voice bar.' },
    ],
  },
  {
    id: 'fricatives', title: 'Fricatives  /s z ʃ ʒ f v/', intro: P(
      '<p><b>Configuration.</b> A narrow constriction (0.1–0.3 cm²) with air forced through it. <b>Source:</b> turbulence just downstream of the constriction — noise, not periodic. For /z ʒ v/ voicing is added on top.</p>',
      '<p><b>Acoustics.</b> The noise only sees the part of the tube <i>in front of</i> the constriction: its resonances (poles of the whole tube) are excited, but the cavity <i>behind</i> the source contributes <b>zeros</b> at its own resonances (blue dots). A short front cavity gives high-frequency noise (/s/: ≈ 1.5 cm → energy at 5–8 kHz); a longer one with rounded lips gives lower noise (/ʃ/: ≈ 3 cm → 2.5–4 kHz); with no front cavity at all (/f v/, lip constriction) the spectrum is flat and weak. The estimate <span class="eq">F ≈ c/4L<sub>f</sub></span> shown in each card is the quarter-wave resonance of that front cavity.</p>',
      '<p><b>In the model.</b> An exact series pressure source (theory §12.2) is injected at the junction after the narrowest section; its amplitude ∝ F·P<sub>o</sub><sup>3/2</sup>·√A<sub>c</sub>(1 − A<sub>c</sub>/0.5 cm²)<sub>+</sub> and its spectrum rises like a dipole at +6 dB/oct up to about 8 kHz. Voiced fricatives get pulse-modulated noise.</p>'),
    cards: [
      { sym: 's', ipa: 's', title: 'voiceless alveolar', mode: 'noise', play: "a' s a'", note: 'Short front cavity, tip 1.5 cm from the lips: the highest noise.' },
      { sym: 'z', ipa: 'z', title: 'voiced alveolar', mode: 'noise', play: "a' z a'", note: 'Same filter; voice bar below and modulated noise.' },
      { sym: 'S', ipa: 'ʃ', title: 'voiceless post-alveolar', mode: 'noise', play: "a' S a'", note: 'Longer front cavity, rounded lips: lower noise, louder.' },
      { sym: 'Z', ipa: 'ʒ', title: 'voiced post-alveolar', mode: 'noise', play: "a' Z a'", note: 'As /ʃ/ with voicing.' },
      { sym: 'f', ipa: 'f', title: 'voiceless labiodental', mode: 'noise', play: "a' f a'", note: 'Lip constriction approximates the lip–teeth gap: no front cavity, flat and weak.' },
      { sym: 'v', ipa: 'v', title: 'voiced labiodental', mode: 'noise', play: "a' v a'", note: 'As /f/ plus voicing.' },
    ],
  },
  {
    id: 'approximants', title: 'Approximants  /w j r l/', intro: P(
      '<p>Approximants are vowel-like consonants: a constriction that is not narrow enough for turbulence, with voicing. They are filters like vowels, but they move fast.</p>',
      '<ul><li><b>/w/</b> is /u/ with the lips almost closed (0.3 cm²) — F1, F2 very low, rising quickly into the vowel.</li><li><b>/j/</b> (as in "yes") is /i/ with a palatal constriction.</li><li><b>/r/</b> is characterised by a very low F3, produced in the real tract by a bunched or retroflex tongue with a second constriction in the pharynx. The model uses a single narrow tongue-body constriction with rounded lips — it lowers F3 but is a crude approximation.</li><li><b>/l/</b>: the tongue tip touches the ridge and air flows around its sides. A one-dimensional tube cannot represent two parallel paths; the model uses an apical constriction of 0.4 cm² which gives the right dark spectrum and the typical formant glide, but not the side-branch zeros of a real /l/.</li></ul>'),
    cards: [
      { sym: 'w', ipa: 'w', title: 'labial-velar glide', mode: 'vowel', play: "w a'", note: '/u/-like, F1 and F2 start very low.' },
      { sym: 'y', ipa: 'j', title: 'palatal glide', mode: 'vowel', play: "y a'", note: '/i/-like: high F2 gliding down.' },
      { sym: 'r', ipa: 'ɹ', title: 'rhotic (approximate)', mode: 'vowel', play: "r a'", note: 'Low F3 is the signature of /r/.' },
      { sym: 'l', ipa: 'l', title: 'lateral (approximate)', mode: 'vowel', play: "l a'", note: 'Apical constriction instead of side channels.' },
    ],
  },
  {
    id: 'glottal', title: '/h/ and whisper', intro: P(
      '<p>Here the source is <b>aspiration noise at the glottis</b>, not periodic: turbulence as the air passes the open glottis. The noise sees the <i>full tract</i>, exactly like the voiced source, so it has the formants of whatever vowel the tract is shaped for — a whispered vowel is a vowel with its harmonic comb replaced by noise. /h/ is therefore just a noise-excited copy of the next vowel (coarticulation: in the model /h/ takes the articulation of the following phoneme).</p>',
      '<p>Test of the source–filter idea: the formants stay where they are when the source changes from pulses to noise (compare the two /a/ cards).</p>'),
    cards: [
      { sym: 'h', ipa: 'h', title: 'glottal fricative', mode: 'vowel', play: "h a'", over: {}, note: 'Aspiration noise shaped by the following vowel.' },
      { sym: 'a', ipa: 'a (whispered)', title: 'voicing off, aspiration on', mode: 'vowel', custom: { dur: 0.8 }, over: { voicing: 0, aspiration: 1 }, note: 'Same filter as the voiced /a/, noise source.' },
    ],
  },
];

// ── render page ──────────────────────────────────────────────────────────
const main = document.getElementById('main');
main.innerHTML = P(
  '<h1 style="margin:.2em 0">How speech sounds are modelled by the tube</h1>',
  '<p class="lead">Every consonant and vowel is a choice of three things: a <b>tube shape</b> A(x) (which fixes the filter), a <b>source</b> (periodic pulses, noise at the glottis, or noise at a constriction) and <b>how it moves</b> in time. This page goes through the families of sounds and shows, for each, the shape, the resulting filter, and the spectrogram of a syllable <i>synthesised right now in your browser</i> by the model — press ▶ to hear it.</p>',
  '<div class="callout">Reading the cards: the <b>tube</b> drawing is the area function (green = nose; red triangle = where the turbulence source acts). The <b>filter</b> plot is the exact analytic transfer function of that shape (orange; numbers are peak frequencies in Hz; blue dots are zeros). The <b>spectrogram</b> (0–8 kHz, time →) is computed from the audio generated by the model for the syllable shown in the heading.</div>',
  '<h2 id="map">The map of what is modelled</h2>',
  '<table><tr><th class="l">manner \\ place</th><th>bilabial</th><th>labiodental</th><th>alveolar</th><th>post-alveolar</th><th>palatal</th><th>velar</th><th>glottal</th></tr>',
  '<tr><td class="l">plosive</td><td class="ok">p b</td><td>–</td><td class="ok">t d</td><td>–</td><td>–</td><td class="ok">k g</td><td class="no">ʔ ✗</td></tr>',
  '<tr><td class="l">nasal</td><td class="ok">m</td><td>–</td><td class="ok">n</td><td>–</td><td class="no">ɲ ✗</td><td class="ok">ŋ</td><td></td></tr>',
  '<tr><td class="l">fricative</td><td class="no">ɸ β ✗</td><td class="part">f v ~</td><td class="ok">s z</td><td class="ok">ʃ ʒ</td><td class="no">ç ✗</td><td class="no">x ✗</td><td class="ok">h</td></tr>',
  '<tr><td class="l">approximant</td><td class="ok">w</td><td></td><td class="part">l ~ r ~</td><td></td><td class="ok">j</td><td></td><td></td></tr>',
  '<tr><td class="l">vowels</td><td colspan="7" class="ok">i e ɛ a ɔ o u ə  (any point of the vowel triangle), plus nasalised variants</td></tr></table>',
  '<p><span class="ok">✓ modelled</span> · <span class="part">~ approximated</span> · <span class="no">✗ not available</span></p>',
  '<h3>Three questions that classify any sound</h3>',
  '<table><tr><th class="l">question</th><th>answers</th><th class="l">what it changes in the model</th></tr>',
  '<tr><td class="l">Where is the source?</td><td>glottis · constriction</td><td class="l">where energy enters the tube: at the glottis (poles only) or at a junction inside it (adds zeros from the back cavity)</td></tr>',
  '<tr><td class="l">What is the source?</td><td>periodic · noise · both</td><td class="l">voicing V, aspiration H, frication F — three numbers</td></tr>',
  '<tr><td class="l">What is the shape?</td><td>open · narrow · closed · velum open</td><td class="l">area function A(x) and the velum port: poles, zeros, loss</td></tr></table>',
);
const cardEls = [];
for (const fam of FAMILIES) {
  const sec = document.createElement('section'); sec.id = fam.id;
  sec.innerHTML = `<h2>${fam.title}</h2>${fam.intro}<div class="grid"></div>`;
  main.appendChild(sec);
  const grid = sec.querySelector('.grid');
  for (const card of fam.cards) {
    const el = document.createElement('div'); el.className = 'card';
    el.innerHTML = `<h4>/${card.ipa}/ <small>${card.title}</small></h4>
      <div class="cap">tube</div><canvas class="c-tube"></canvas>
      <div class="cap">filter</div><canvas class="c-filter"></canvas>
      <div class="cap">spectrogram · <span class="syl"></span></div><canvas class="c-spec" style="height:96px;image-rendering:auto"></canvas>
      <div class="facts"></div><div class="params"></div><p>${card.note}</p>
      <button class="play">▶ play</button>`;
    grid.appendChild(el); cardEls.push({ card, el });
  }
}
const miss = document.createElement('section'); miss.id = 'missing';
miss.innerHTML = P(
  '<h2>What the tube model does not do (yet)</h2>',
  '<ul>',
  '<li><b>Affricates</b> /tʃ dʒ/ are a plosive followed by a fricative; they work as sequences: ',
  '<button class="play" data-seq="a\' t S a\'">▶ a-tʃ-a</button> <button class="play" data-seq="a\' d Z a\'">▶ a-dʒ-a</button> <button class="play" data-seq="a\' t s a\'">▶ a-ts-a</button></li>',
  '<li><b>Trills</b> (/r/ in Spanish, uvular /ʀ/) need an articulator that vibrates in the airflow: it needs the aerodynamics the model only sketches.</li>',
  '<li><b>Clicks, ejectives, implosives</b> change the pressure by moving a closed volume (tongue suction, larynx); the model has one pressure state, driven only by the lungs.</li>',
  '<li><b>Laterals</b>: side channels need a two-path (non-1-D) model; /l/ is approximated by an apical constriction.</li>',
  '<li><b>Palatal, velar and bilabial fricatives</b> (ç, x, ɸ): possible as new targets of the same machinery — they only need place, area and a source — but they are not in the phoneme table.</li>',
  '<li><b>Prosody</b> beyond a declination line and a stress flag; <b>tone</b> languages need f<sub>0</sub> contours per syllable.</li>',
  '</ul>',
  '<p>More: <a href="docs/index.html#2b-the-sourcefilter-model-fant-1960">source–filter theory</a>, <a href="docs/index.html#12-sources-voice-and-turbulence">turbulence and oral pressure</a>, <a href="docs/index.html#11-nasal-branch">the nasal branch</a>, <a href="docs/index.html#13-perturbation-theory-what-moves-a-formant">what moves a formant</a>.</p>');
main.appendChild(miss);

// audio
let actx = null;
function playBuffer(data) {
  actx ||= new AudioContext({ sampleRate: FS });
  if (actx.state === 'suspended') actx.resume();
  let pk = 0; for (const v of data) pk = Math.max(pk, Math.abs(v));
  const buf = actx.createBuffer(1, data.length, FS), ch = buf.getChannelData(0), g = pk > 0 ? 0.6 / pk : 1;
  for (let i = 0; i < data.length; i++) ch[i] = data[i] * g;
  const src = actx.createBufferSource(); src.buffer = buf; src.connect(actx.destination); src.start();
}
main.querySelectorAll('button[data-seq]').forEach((b) => b.addEventListener('click', () => playBuffer(renderSequence(b.dataset.seq))));

// fill cards progressively
const fmtHz = (a, n = 4) => a.slice(0, n).map((f) => Math.round(f)).join(' · ');
const REF = { a: [730, 1090, 2440], i: [270, 2290, 3010], u: [300, 870, 2240] };
(async () => {
  const vowelRows = [];
  for (const { card, el } of cardEls) {
    const an = analyse(card);
    drawTube(el.querySelector('.c-tube'), an);
    drawFilter(el.querySelector('.c-filter'), an);
    const audio = card.custom ? renderCustom({ ...card, ...card.custom }) : renderSequence(card.play);
    drawSpec(el.querySelector('.c-spec'), spectrogram(audio), an);
    el.querySelector('.syl').textContent = card.custom ? 'sustained, whispered' : card.play.replace(/'/g, '');
    const facts = [];
    if (card.mode === 'vowel' || card.mode === 'nasal') facts.push(`peaks (Hz): ${fmtHz(an.peaks)}`);
    else facts.push(`filter peaks (Hz): ${fmtHz(an.peaks)}`);
    if (an.dips.length) facts.push(`zeros (Hz): ${fmtHz(an.dips, 3)}`);
    facts.push(...an.facts);
    el.querySelector('.facts').innerHTML = facts.join('<br>');
    const a = an.art, f = (x, d = 2) => (+x).toFixed(d);
    el.querySelector('.params').textContent = `tongue body x=${f(a.tbx)} A=${f(a.tba)} · tip x=${f(a.ttx)} A=${f(a.tta)} · lips ${f(a.lips)} · jaw ${f(a.jaw, 1)} · velum ${f(a.velum, 1)} | V=${f(a.voicing, 1)} H=${f(a.aspiration, 1)} F=${f(a.frication, 1)}`;
    el.querySelector('.play').addEventListener('click', () => playBuffer(audio));
    if (card.sym in REF && card.mode === 'vowel' && !card.over?.aspiration) vowelRows.push([card.ipa, an.peaks, REF[card.sym]]);
    else if (['e', 'o', '@'].includes(card.sym) && card.mode === 'vowel') vowelRows.push([card.ipa, an.peaks, null]);
    await new Promise(requestAnimationFrame);
  }
  const t = document.getElementById('vowel-table');
  if (t) t.innerHTML = '<table><tr><th>vowel</th><th>model F1 / F2 / F3 (Hz)</th><th>Peterson &amp; Barney male average</th></tr>'
    + vowelRows.map(([v, p, r]) => `<tr><td>/${v}/</td><td>${p.slice(0, 3).map(Math.round).join(' / ')}</td><td>${r ? r.join(' / ') : '—'}</td></tr>`).join('') + '</table>';
})();

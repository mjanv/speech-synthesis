// Generates the SVG schematics used in docs/acoustic-tube-model.md.
//   node docs/figures/make-figures.mjs
// Curves in the source–filter figure come from the actual model (src/), not from sketches.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Voice, resampleProfile, internalRate, sectionCount, glottalShape, glottalFlow } from '../../src/dsp.js';
import { transfer, linspace } from '../../src/analytic.js';
import { areaProfile, ART_DEFAULT, PHONEMES, SRC_DEFAULT } from '../../src/articulation.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const C = { src: '#2563eb', tube: '#ea580c', rad: '#16a34a', ink: '#1f2937', dim: '#6b7280', line: '#cbd5e1', bg: '#ffffff', soft: '#f1f5f9', warn: '#dc2626' };

// ── tiny SVG toolkit ─────────────────────────────────────────────────────
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const markup = (s) => esc(s)
  .replace(/_\{([^}]*)\}/g, '<tspan baseline-shift="sub" font-size="70%">$1</tspan>')
  .replace(/\^\{([^}]*)\}/g, '<tspan baseline-shift="super" font-size="70%">$1</tspan>');
const text = (x, y, s, o = {}) => `<text x="${x}" y="${y}" font-size="${o.size ?? 14}" text-anchor="${o.anchor ?? 'middle'}" fill="${o.fill ?? C.ink}" font-weight="${o.weight ?? 'normal'}" font-style="${o.italic ? 'italic' : 'normal'}">${markup(s)}</text>`;
const line = (x1, y1, x2, y2, o = {}) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${o.stroke ?? C.ink}" stroke-width="${o.w ?? 1.6}"${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}${o.arrow ? ' marker-end="url(#ah)"' : ''}/>`;
const rect = (x, y, w, h, o = {}) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.r ?? 8}" fill="${o.fill ?? C.soft}" stroke="${o.stroke ?? C.line}" stroke-width="${o.w ?? 1.5}"/>`;
const circle = (x, y, r, o = {}) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${o.fill ?? C.bg}" stroke="${o.stroke ?? C.ink}" stroke-width="${o.w ?? 1.6}"/>`;
const path_ = (d, o = {}) => `<path d="${d}" fill="${o.fill ?? 'none'}" stroke="${o.stroke ?? C.ink}" stroke-width="${o.w ?? 1.8}" stroke-linejoin="round"${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}${o.arrow ? ' marker-end="url(#ah)"' : ''}/>`;
const svg = (w, h, body, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${C.ink}"/></marker></defs>
<rect x="0.75" y="0.75" width="${w - 1.5}" height="${h - 1.5}" rx="12" fill="${C.bg}" stroke="${C.line}" stroke-width="1.5"/>
${body}
</svg>
`;
const save = (name, content) => { fs.writeFileSync(path.join(dir, name), content); console.log('wrote', name); };
const adder = (x, y) => circle(x, y, 9) + line(x - 5, y, x + 5, y, { w: 1.4 }) + line(x, y - 5, x, y + 5, { w: 1.4 });
const mulbox = (x, y, label, w = 54) => rect(x - w / 2, y - 14, w, 28, { r: 5, fill: '#fff', stroke: C.ink, w: 1.4 }) + text(x, y + 5, label, { size: 13 });

// plotting helper: a framed panel with axes
function panel(x, y, w, h, { title, color, xlabel = '', ylabel = '' }) {
  return rect(x, y, w, h, { fill: '#fff', r: 6 }) + (title ? text(x + w / 2, y - 8, title, { size: 13, weight: '600', fill: color ?? C.ink }) : '')
    + (xlabel ? text(x + w / 2, y + h + 15, xlabel, { size: 11, fill: C.dim }) : '')
    + (ylabel ? `<text x="${x - 8}" y="${y + h / 2}" font-size="11" fill="${C.dim}" text-anchor="middle" transform="rotate(-90 ${x - 8} ${y + h / 2})">${markup(ylabel)}</text>` : '');
}

// ═══ 1. pipeline ═════════════════════════════════════════════════════════
{
  const W = 900, H = 330; let b = '';
  const box = (x, y, w, h, t1, t2, col) => rect(x, y, w, h, { fill: '#fff', stroke: col, w: 2 }) + text(x + w / 2, y + h / 2 - (t2 ? 3 : -5), t1, { size: 14, weight: '600', fill: col }) + (t2 ? text(x + w / 2, y + h / 2 + 15, t2, { size: 11.5, fill: C.dim }) : '');
  b += box(30, 30, 150, 56, 'Articulators', 'tongue · jaw · lips · velum', C.ink);
  b += box(240, 30, 150, 56, 'Area function', 'A(x),  x ∈ [0, L]', C.tube);
  b += line(180, 58, 240, 58, { arrow: true });
  b += box(30, 140, 150, 56, 'Lungs', 'pressure P', C.ink);
  b += box(240, 140, 150, 56, 'Glottal source', 'U_{g}(t),  f_{0}', C.src);
  b += line(180, 168, 240, 168, { arrow: true });
  b += box(240, 250, 150, 56, 'Turbulence noise', 'at the narrowest section', C.src);
  // oral tube
  b += rect(470, 125, 220, 86, { fill: '#fff7ed', stroke: C.tube, w: 2 });
  b += text(580, 150, 'Oral tube', { size: 15, weight: '600', fill: C.tube });
  b += text(580, 170, 'N sections · Kelly–Lochbaum', { size: 12, fill: C.dim });
  b += text(580, 190, 'r_{i} from A(x)', { size: 12, fill: C.dim });
  b += line(315, 86, 315, 100, { stroke: C.dim, dash: '5 4' }) + line(315, 100, 650, 100, { stroke: C.dim, dash: '5 4' }) + line(650, 100, 650, 125, { stroke: C.dim, dash: '5 4', arrow: true });
  b += text(400, 94, 'sets the reflection coefficients', { size: 11, fill: C.dim, anchor: 'start' });
  b += line(390, 168, 470, 168, { arrow: true });
  b += line(390, 278, 580, 278, {}) + line(580, 278, 580, 211, { arrow: true });
  // nasal tube
  b += rect(470, 30, 220, 56, { fill: '#fff7ed', stroke: C.tube, w: 2 });
  b += text(580, 55, 'Nasal tube', { size: 15, weight: '600', fill: C.tube });
  b += text(580, 73, 'M sections · velum port', { size: 12, fill: C.dim });
  b += line(540, 125, 540, 86, { arrow: true, stroke: C.ink });
  b += text(526, 118, 'velum', { size: 11, fill: C.dim, anchor: 'start' });
  // radiation
  b += box(740, 125, 130, 86, 'Radiation', 'Γ(z),  d/dt', C.rad);
  b += line(690, 168, 740, 168, { arrow: true });
  b += box(740, 30, 130, 56, 'Nostril', 'radiation', C.rad);
  b += line(690, 58, 740, 58, { arrow: true });
  b += line(870, 58, 890, 58, {}) + line(890, 58, 890, 250, {}) + line(890, 250, 823, 250, { arrow: true });
  b += circle(805, 250, 18) + text(805, 255, '+', { size: 18 });
  b += line(805, 211, 805, 232, { arrow: true });
  b += text(805, 296, 'sound', { size: 14, weight: '600' });
  b += line(805, 268, 805, 282, {});
  b += text(805, 108, '', {});
  save('01-pipeline.svg', svg(W, H, b, 'Signal path of the synthesiser'));
}

// ═══ 2. source–filter (data from the model) ═════════════════════════════
{
  const W = 940, H = 480, fs = 48000, f0 = 120;
  let b = '';
  // data
  const { tp, tn } = glottalShape(0.5);
  const art = { ...ART_DEFAULT, ...PHONEMES.a };
  const prof = areaProfile(art);
  const fi = internalRate(fs), n = sectionCount(17.5, fi);
  const freqs = linspace(60, 5000, 800);
  const H_ = transfer(resampleProfile(prof, n), freqs, { fi, damping: 0.0015, rg: 0.85, port: 0, nasal: false });
  const tractDb = Array.from(H_, (v, i) => 20 * Math.log10(v / (2 * Math.abs(Math.sin(Math.PI * freqs[i] / fi))) + 1e-30)); // remove the d/dt factor
  const harm = []; for (let k = 1; f0 * k <= 5000; k++) harm.push(f0 * k);
  // source harmonics from a numerical Fourier series of one pulse
  const M = 4096, g = Array.from({ length: M }, (_, i) => glottalFlow(i / M, tp, tn));
  const ck = (k) => { let re = 0, im = 0; for (let i = 0; i < M; i++) { re += g[i] * Math.cos(2 * Math.PI * k * i / M); im -= g[i] * Math.sin(2 * Math.PI * k * i / M); } return Math.hypot(re, im) / M; };
  const srcDb = harm.map((_, i) => 20 * Math.log10(ck(i + 1)));
  const tractAt = (f) => { let j = 0; while (j < freqs.length - 2 && freqs[j + 1] < f) j++; const t = (f - freqs[j]) / (freqs[j + 1] - freqs[j]); return tractDb[j] * (1 - t) + tractDb[j + 1] * t; };
  const radDb = (f) => 20 * Math.log10(f / 1000);
  const outDb = harm.map((f, i) => srcDb[i] + tractAt(f) + radDb(f));

  const colX = [48, 270, 492, 714], pw = 190, ph = 105, y1 = 70, y2 = 250;
  // titles
  const heads = [['Source', 'glottal flow  U_{g}', C.src], ['Filter', 'vocal tract  T(f)', C.tube], ['Radiation', 'lips  R(f)', C.rad], ['Speech', 'pressure  p(t)', C.ink]];
  heads.forEach(([t, s, col], i) => { b += text(colX[i] + pw / 2, 28, t, { size: 16, weight: '700', fill: col }) + text(colX[i] + pw / 2, 46, s, { size: 12, fill: C.dim }); });
  // operators
  for (const [x, s] of [[colX[1] - 16, '×'], [colX[2] - 16, '×'], [colX[3] - 16, '=']]) b += text(x, y1 + ph / 2 + 8, s, { size: 26, fill: C.ink }) + text(x, y2 + ph / 2 + 8, s === '=' ? '=' : '+', { size: 26, fill: C.ink });
  b += text(8, y1 - 24, '', {});
  // row labels
  b += `<text x="14" y="${y1 + ph / 2}" font-size="11" fill="${C.dim}" transform="rotate(-90 14 ${y1 + ph / 2})" text-anchor="middle">time domain</text>`;
  b += `<text x="14" y="${y2 + ph / 2}" font-size="11" fill="${C.dim}" transform="rotate(-90 14 ${y2 + ph / 2})" text-anchor="middle">spectrum (dB)</text>`;

  // time-domain: glottal pulse train
  {
    const x = colX[0]; b += panel(x, y1, pw, ph, { color: C.src, xlabel: '25 ms' });
    const T = 1 / f0, span = 0.025; let d = '';
    for (let i = 0; i <= 300; i++) { const t = (i / 300) * span; const ph_ = (t / T) % 1; const v = glottalFlow(ph_, tp, tn); const X = x + 8 + (t / span) * (pw - 16), Y = y1 + ph - 14 - v * (ph - 36); d += (i ? 'L' : 'M') + X.toFixed(1) + ' ' + Y.toFixed(1); }
    b += path_(d, { stroke: C.src, w: 2 });
    b += text(x + pw - 8, y1 + 16, 'period 1/f_{0}', { size: 11, anchor: 'end', fill: C.dim });
  }
  // time-domain: tube drawing (area function)
  {
    const x = colX[1]; b += panel(x, y1, pw, ph, { color: C.tube, xlabel: 'glottis → lips' });
    const cy = y1 + ph / 2 - 4; let top = '', bot = '';
    for (let k = 0; k < 64; k++) { const X = x + 10 + (k / 63) * (pw - 20); const r = Math.sqrt(prof[k] / Math.PI) * 9; top += (k ? 'L' : 'M') + X.toFixed(1) + ' ' + (cy - r).toFixed(1); bot = (k ? 'L' : 'M') + X.toFixed(1) + ' ' + (cy + r).toFixed(1) + (k ? bot.replace(/^M/, 'L') : ''); }
    let botRev = ''; for (let k = 63; k >= 0; k--) { const X = x + 10 + (k / 63) * (pw - 20); const r = Math.sqrt(prof[k] / Math.PI) * 9; botRev += (k === 63 ? 'L' : 'L') + X.toFixed(1) + ' ' + (cy + r).toFixed(1); }
    b += path_(top + botRev + 'Z', { fill: '#ffedd5', stroke: C.tube, w: 2 });
    b += text(x + pw / 2, y1 + ph - 22, 'vowel /a/', { size: 11, fill: C.dim });
  }
  // time-domain: radiation (differentiator)
  {
    const x = colX[2]; b += panel(x, y1, pw, ph, { color: C.rad });
    b += text(x + pw / 2, y1 + 46, 'd/dt', { size: 26, fill: C.rad, weight: '600' });
    b += text(x + pw / 2, y1 + 72, '+6 dB / octave', { size: 12, fill: C.dim });
  }
  // time-domain: actual output
  {
    const x = colX[3]; b += panel(x, y1, pw, ph, { color: C.ink, xlabel: '25 ms' });
    const v = new Voice(fs); v.setParams({ profile: prof, f0, pressure: 0.8, voicing: 1, tension: 0.5, velum: 0, vibrato: 0 }); v.snap();
    const o = new Float32Array(fs); v.render(o); const seg = o.slice(Math.round(fs * 0.4), Math.round(fs * 0.425));
    let mx = 0; for (const s of seg) mx = Math.max(mx, Math.abs(s)); let d = '';
    seg.forEach((s, i) => { const X = x + 8 + (i / (seg.length - 1)) * (pw - 16), Y = y1 + ph / 2 - (s / mx) * (ph / 2 - 12); d += (i ? 'L' : 'M') + X.toFixed(1) + ' ' + Y.toFixed(1); });
    b += path_(d, { stroke: C.ink, w: 1.6 });
  }
  // spectra
  const FX = (x, f) => x + 8 + (f / 5000) * (pw - 16);
  const stem = (x, y, hgt, ys, col) => { let s = ''; ys.forEach((db, i) => { const X = FX(x, harm[i]); const yy = Math.max(0, Math.min(1, (db - ys.lo) / (ys.hi - ys.lo))); s += line(X, y + hgt - 6, X, y + hgt - 6 - yy * (hgt - 18), { stroke: col, w: 2 }); }); return s; };
  const axisK = (x, y) => [0, 1, 2, 3, 4, 5].map((k) => text(FX(x, k * 1000), y + ph + 14, `${k}k`, { size: 10, fill: C.dim })).join('');
  {   // source spectrum: harmonics, −12 dB/oct
    const x = colX[0]; b += panel(x, y2, pw, ph, { color: C.src }); b += axisK(x, y2);
    srcDb.lo = Math.min(...srcDb) - 2; srcDb.hi = Math.max(...srcDb) + 2; b += stem(x, y2, ph, srcDb, C.src);
    b += text(x + pw - 8, y2 + 16, '−12 dB/oct', { size: 11, anchor: 'end', fill: C.src });
    b += text(x + pw / 2, y2 + ph + 28, 'harmonics k·f_{0}', { size: 11, fill: C.dim });
  }
  {   // tract transfer function
    const x = colX[1]; b += panel(x, y2, pw, ph, { color: C.tube }); b += axisK(x, y2);
    const lo = -45, hi = Math.max(...tractDb) + 3; let d = '';
    freqs.forEach((f, i) => { const yy = Math.max(0, Math.min(1, (tractDb[i] - (hi + lo)) / (hi - (hi + lo)))); const Y = y2 + ph - 6 - yy * (ph - 18); d += (i ? 'L' : 'M') + FX(x, f).toFixed(1) + ' ' + Y.toFixed(1); });
    b += path_(d, { stroke: C.tube, w: 2 });
    ['F1', 'F2', 'F3', 'F4'].forEach((lab, i) => { const fm = [663, 1175, 2564, 3553][i]; b += text(FX(x, fm), y2 + 14, lab, { size: 10.5, fill: C.tube, weight: '600' }); });
  }
  {   // radiation
    const x = colX[2]; b += panel(x, y2, pw, ph, { color: C.rad }); b += axisK(x, y2);
    let d = ''; for (let f = 100; f <= 5000; f += 50) { const db = radDb(f), yy = (db + 20) / 40; const Y = y2 + ph - 6 - yy * (ph - 18); d += (f === 100 ? 'M' : 'L') + FX(x, f).toFixed(1) + ' ' + Y.toFixed(1); }
    b += path_(d, { stroke: C.rad, w: 2 });
  }
  {   // output
    const x = colX[3]; b += panel(x, y2, pw, ph, { color: C.ink }); b += axisK(x, y2);
    outDb.lo = Math.max(...outDb) - 55; outDb.hi = Math.max(...outDb) + 2; b += stem(x, y2, ph, outDb, C.ink);
    let d = ''; freqs.forEach((f, i) => { const db = tractDb[i] + radDb(f); const hi_ = Math.max(...tractDb.map((t, j) => t + radDb(freqs[j]))); const yy = Math.max(0, Math.min(1, (db - (hi_ - 55)) / 57)); const Y = y2 + ph - 6 - yy * (ph - 18); d += (i ? 'L' : 'M') + FX(x, f).toFixed(1) + ' ' + Y.toFixed(1); });
    b += path_(d, { stroke: C.tube, w: 1.4, dash: '4 3' });
    b += text(x + pw / 2, y2 + ph + 28, 'harmonics under the tract envelope', { size: 11, fill: C.dim });
  }
  // takeaway strip
  b += rect(48, 405, 856, 58, { fill: '#f8fafc', r: 8 });
  b += text(260, 429, 'S(f) = U_{g}(f) · T(f) · R(f)', { size: 15, weight: '600' }) + text(690, 429, 'log S = log U_{g} + log T + log R', { size: 15, weight: '600' });
  b += text(476, 451, 'pitch = spacing of harmonics (source)   ·   vowel = position of formants F1, F2, … (filter)', { size: 12.5, fill: C.dim });
  save('02-source-filter.svg', svg(W, H, b, 'Source–filter model of speech: source spectrum times vocal tract filter times radiation'));
}

// ═══ 3. staircase approximation ═════════════════════════════════════════
{
  const W = 900, H = 450; let b = '';
  const prof = areaProfile({ ...ART_DEFAULT, ...PHONEMES.a });
  const N = 24, x0 = 70, x1 = 840, gy = 40, gh = 170;
  b += text(450, 24, 'A smooth area function A(x) replaced by N cylinders of equal length Δx = c / f_{i}', { size: 15, weight: '600' });
  // axes
  b += line(x0, gy + gh, x1 + 10, gy + gh, { arrow: true }) + line(x0, gy + gh, x0, gy - 6, { arrow: true });
  b += text(x1 + 4, gy + gh + 4, 'x', { size: 14, italic: true }) + text(x0 + 8, gy - 2, 'A(x)  [cm²]', { size: 12, anchor: 'start' });
  b += text(x0 + 6, gy + gh + 18, 'glottis', { size: 12, fill: C.dim, anchor: 'start' }) + text(x1, gy + gh + 18, 'lips', { size: 12, fill: C.dim, anchor: 'end' });
  const amax = 11, Y = (a) => gy + gh - (a / amax) * gh;
  let d = ''; for (let k = 0; k < 64; k++) d += (k ? 'L' : 'M') + (x0 + (k / 63) * (x1 - x0)).toFixed(1) + ' ' + Y(prof[k]).toFixed(1);
  const areas = resampleProfile(prof, N);
  let st = ''; for (let i = 0; i < N; i++) { const xa = x0 + (i / N) * (x1 - x0), xb = x0 + ((i + 1) / N) * (x1 - x0); st += (i ? 'L' : 'M') + xa.toFixed(1) + ' ' + Y(areas[i]).toFixed(1) + 'L' + xb.toFixed(1) + ' ' + Y(areas[i]).toFixed(1); }
  b += path_(st, { stroke: C.src, w: 2.2 }) + path_(d, { stroke: C.tube, w: 2.2, dash: '6 4' });
  b += rect(120, gy + 6, 260, 46, { fill: '#fff', r: 6 }) + line(132, gy + 22, 164, gy + 22, { stroke: C.tube, w: 2.2, dash: '6 4' }) + text(172, gy + 26, 'true A(x)  (vowel /a/)', { size: 12, anchor: 'start' })
    + line(132, gy + 40, 164, gy + 40, { stroke: C.src, w: 2.2 }) + text(172, gy + 44, 'piecewise constant, N sections', { size: 12, anchor: 'start' });
  // cylinders
  const cy = 320, sc = 11;
  for (let i = 0; i < N; i++) { const xa = x0 + (i / N) * (x1 - x0), xb = x0 + ((i + 1) / N) * (x1 - x0); const r = Math.sqrt(areas[i] / Math.PI) * sc; b += `<rect x="${xa.toFixed(1)}" y="${(cy - r).toFixed(1)}" width="${(xb - xa).toFixed(1)}" height="${(2 * r).toFixed(1)}" fill="#dbeafe" stroke="${C.src}" stroke-width="1.3"/>`; }
  b += line(x0, cy, x1, cy, { stroke: C.dim, w: 1, dash: '2 4' });
  b += text(x0 + 0.5 * (x1 - x0) / N, cy + 40, 'section 1', { size: 11, fill: C.dim }) + text(x1 - 0.5 * (x1 - x0) / N, cy + 40, 'section N', { size: 11, fill: C.dim });
  const xa = x0 + 5 * (x1 - x0) / N, xb = x0 + 6 * (x1 - x0) / N;
  b += line(xa, cy + 52, xb, cy + 52, { arrow: true, w: 1.2 }) + line(xb, cy + 52, xa, cy + 52, { arrow: true, w: 1.2 });
  b += text((xa + xb) / 2, cy + 70, 'Δx', { size: 13, italic: true });
  b += text(450, 428, 'radius = √(A/π); each junction between cylinders has a reflection coefficient r = (A_{left} − A_{right}) / (A_{left} + A_{right})', { size: 12, fill: C.dim });
  save('03-staircase.svg', svg(W, H, b, 'Staircase approximation of the area function'));
}

// ═══ 4. junction ════════════════════════════════════════════════════════
{
  const W = 900, H = 440; let b = '';
  const jx = 450, cy = 150;
  b += text(450, 26, 'Scattering at the step between two tubes', { size: 15, weight: '600' });
  b += `<rect x="130" y="${cy - 45}" width="${jx - 130}" height="90" fill="#dbeafe" stroke="${C.src}" stroke-width="2"/>`;
  b += `<rect x="${jx}" y="${cy - 75}" width="320" height="150" fill="#ffedd5" stroke="${C.tube}" stroke-width="2"/>`;
  b += text(290, cy + 70, 'section i−1', { size: 14, fill: C.src, weight: '600' }) + text(290, cy + 88, 'area A_{i−1}', { size: 12, fill: C.dim });
  b += text(610, cy + 100, 'section i', { size: 14, fill: C.tube, weight: '600' }) + text(610, cy + 118, 'area A_{i}', { size: 12, fill: C.dim });
  b += line(jx, cy - 95, jx, cy + 95, { stroke: C.dim, w: 1, dash: '3 3' });
  const arrow = (x1, x2, y, label, col, lx) => line(x1, y, x2, y, { stroke: col, w: 3, arrow: true }) + text(lx, y - 9, label, { size: 17, weight: '700', fill: col });
  b += arrow(160, 420, cy - 18, 'a', C.src, 290) + text(190, cy - 52, 'arrives →', { size: 11.5, fill: C.dim, anchor: 'start' });
  b += arrow(420, 160, cy + 26, 'c′', C.src, 290) + text(190, cy + 44, '← leaves', { size: 11.5, fill: C.dim, anchor: 'start' });
  b += arrow(740, 480, cy - 30, 'b', C.tube, 610) + text(740, cy - 62, '← arrives', { size: 11.5, fill: C.dim, anchor: 'end' });
  b += arrow(480, 740, cy + 38, 'd', C.tube, 610) + text(740, cy + 62, 'leaves →', { size: 11.5, fill: C.dim, anchor: 'end' });
  b += rect(80, 290, 360, 112, { fill: '#f8fafc' });
  b += text(260, 314, 'Two conditions at the step', { size: 13, weight: '700' });
  b += text(260, 342, 'pressure continuous:   a + c′ = d + b', { size: 14 });
  b += text(260, 368, 'flow continuous:   A_{i−1}(a − c′) = A_{i}(d − b)', { size: 14 });
  b += text(260, 390, 'p = p⁺ + p⁻  and  U ∝ A (p⁺ − p⁻)', { size: 11.5, fill: C.dim });
  b += line(440, 346, 480, 346, { arrow: true });
  b += rect(480, 290, 340, 112, { fill: '#f0fdf4', stroke: '#bbf7d0' });
  b += text(650, 314, 'Solution', { size: 13, weight: '700', fill: C.rad });
  b += text(650, 342, 'r = (A_{i−1} − A_{i}) / (A_{i−1} + A_{i})', { size: 14 });
  b += text(650, 368, 'd = a + r (a − b)', { size: 15, weight: '600' });
  b += text(650, 392, 'c′ = b + r (a − b)', { size: 15, weight: '600' });
  b += text(450, 428, 'one multiplication per junction;  |r| < 1  ⇒  passive and stable', { size: 12.5, fill: C.dim });
  save('04-junction.svg', svg(W, H, b, 'Waves scattering at a junction between two tubes'));
}

// ═══ 5. KL ladder ═══════════════════════════════════════════════════════
{
  const W = 960, H = 400; let b = '';
  b += text(480, 26, 'Kelly–Lochbaum ladder: one sample of delay per section, one reflection coefficient per junction', { size: 15, weight: '600' });
  const yt = 125, yb = 255, xs = [260, 440, 620];
  b += line(150, yt, 815, yt, { arrow: true, stroke: C.src, w: 2 }) + line(815, yb, 150, yb, { arrow: true, stroke: C.tube, w: 2 });
  b += text(138, yt - 8, 'R', { size: 14, weight: '700', fill: C.src }) + text(138, yb - 8, 'L', { size: 14, weight: '700', fill: C.tube });
  const dl = (x, y, col) => rect(x - 22, y - 14, 44, 28, { r: 5, fill: '#fff', stroke: col, w: 1.6 }) + text(x, y + 5, 'z^{−1}', { size: 13 });
  for (const x of [350, 530, 710]) b += dl(x, yt, C.src) + dl(x, yb, C.tube);
  xs.forEach((x, i) => {
    b += rect(x - 52, yt - 36, 104, yb - yt + 72, { r: 10, fill: '#f8fafc', stroke: C.line, w: 1.3 });
    b += adder(x + 30, yt) + adder(x - 30, yb);
    b += line(x - 30, yt, x - 30, yb - 9, { w: 1.5, arrow: true }) + line(x + 30, yb, x + 30, yt + 9, { w: 1.5, arrow: true });
    b += `<circle cx="${x - 30}" cy="${yt}" r="3.5" fill="${C.ink}"/><circle cx="${x + 30}" cy="${yb}" r="3.5" fill="${C.ink}"/>`;
    b += text(x - 38, (yt + yb) / 2 + 4, '+r', { size: 12, fill: C.rad, anchor: 'end', weight: '600' }) + text(x + 38, (yt + yb) / 2 + 4, '−r', { size: 12, fill: C.rad, anchor: 'start', weight: '600' });
    b += text(x, yt - 44, `junction ${i + 1}`, { size: 11.5, fill: C.dim }) + text(x, yb + 56, `r_{${i + 1}}`, { size: 15, weight: '700', fill: C.rad });
  });
  b += text(140, 350 - 100, '', {});
  b += rect(24, yt - 44, 100, yb - yt + 88, { r: 8, fill: '#eff6ff', stroke: C.src, w: 1.6 });
  b += text(74, yt - 22, 'glottis', { size: 12.5, weight: '700', fill: C.src });
  b += text(74, yt + 4, 'U_{g} × g_{0}', { size: 11.5 }) + text(74, yt + 20, 'g_{0}=(1+r_{g})/2A_{1}', { size: 9.5, fill: C.dim });
  b += text(74, yb + 4, 'L × r_{g}', { size: 12 }) + text(74, yb + 20, 'back into R', { size: 10.5, fill: C.dim });
  b += rect(830, yt - 44, 110, yb - yt + 88, { r: 8, fill: '#f0fdf4', stroke: C.rad, w: 1.6 });
  b += text(885, yt - 22, 'lips', { size: 12.5, weight: '700', fill: C.rad });
  b += text(885, yt + 30, 'L = Γ(z) R', { size: 14, weight: '700' });
  b += text(885, yt + 52, 'radiation filter', { size: 10.5, fill: C.dim });
  b += text(885, yb + 6, 'output:', { size: 11, fill: C.dim }) + text(885, yb + 22, 'd/dt [A(R − L)]', { size: 11 });
  b += text(480, 350, 'Each junction applies  d = (1+r)a − r·b  and  c′ = r·a + (1−r)·b  (equation 5.1);  the +r and −r branches are the cross terms.', { size: 12.5, fill: C.dim });
  b += text(480, 372, 'Equivalent one-multiplier form:  w = r (a − b),  d = a + w,  c′ = b + w.', { size: 12.5, fill: C.dim });
  save('05-kl-ladder.svg', svg(W, H, b, 'Kelly–Lochbaum ladder signal-flow graph'));
}

// ═══ 6. standing waves ══════════════════════════════════════════════════
{
  const W = 900, H = 500; let b = '';
  b += text(450, 26, 'Quarter-wave resonator: pressure and volume velocity of the first three resonances', { size: 15, weight: '600' });
  const x0 = 200, x1 = 760, h = 110;
  for (let n = 1; n <= 3; n++) {
    const y0 = 40 + (n - 1) * (h + 12), cy = y0 + h / 2 + 2;
    b += rect(x0 - 20, y0, x1 - x0 + 40, h, { fill: '#fff', r: 6 });
    b += line(x0, cy, x1, cy, { stroke: C.line, w: 1 });
    b += line(x0, y0 + 8, x0, y0 + h - 8, { stroke: C.ink, w: 4 });              // closed glottis
    b += `<line x1="${x1}" y1="${y0 + 8}" x2="${x1}" y2="${y0 + h - 8}" stroke="${C.ink}" stroke-width="1.5" stroke-dasharray="4 4"/>`; // open lips
    const k = ((2 * n - 1) * Math.PI) / 2 / (x1 - x0);
    let dp = '', du = '';
    for (let i = 0; i <= 200; i++) { const X = x0 + (i / 200) * (x1 - x0); const p = Math.cos(k * (X - x0)), u = Math.sin(k * (X - x0)); dp += (i ? 'L' : 'M') + X.toFixed(1) + ' ' + (cy - p * (h / 2 - 14)).toFixed(1); du += (i ? 'L' : 'M') + X.toFixed(1) + ' ' + (cy - u * (h / 2 - 14)).toFixed(1); }
    b += path_(dp, { stroke: C.src, w: 2.4 }) + path_(du, { stroke: C.tube, w: 2.4, dash: '7 4' });
    b += text(100, cy - 6, `F_{${n}} = ${2 * n - 1} c / 4L`, { size: 14, weight: '700' }) + text(100, cy + 14, `${(2 * n - 1) * 500} Hz  (L = 17.5 cm)`, { size: 12, fill: C.dim });
    b += text(x0 - 6, y0 + h - 2, '', {});
  }
  b += text(x0, 40 + 3 * (h + 12) + 6, 'glottis (closed): p max, U = 0', { size: 12, fill: C.dim, anchor: 'middle' });
  b += text(x1, 40 + 3 * (h + 12) + 6, 'lips (open): p = 0, U max', { size: 12, fill: C.dim, anchor: 'middle' });
  b += line(330, 40 + 3 * (h + 12) - 2 + 20, 360, 40 + 3 * (h + 12) - 2 + 20, { stroke: C.src, w: 2.4 }) + text(366, 40 + 3 * (h + 12) + 22, 'pressure  p ∝ cos(k_{n}x)', { size: 12, anchor: 'start' });
  b += line(540, 40 + 3 * (h + 12) - 2 + 20, 570, 40 + 3 * (h + 12) - 2 + 20, { stroke: C.tube, w: 2.4, dash: '7 4' }) + text(576, 40 + 3 * (h + 12) + 22, 'flow  U ∝ sin(k_{n}x)', { size: 12, anchor: 'start' });
  save('06-standing-waves.svg', svg(W, H, b, 'Standing waves in a closed-open tube'));
}

// ═══ 7. nasal three-port ════════════════════════════════════════════════
{
  const W = 900, H = 470; let b = '';
  b += text(450, 26, 'Velum junction: three tubes meet at one point', { size: 15, weight: '600' });
  const jx = 450, cy = 290;
  b += `<rect x="110" y="${cy - 40}" width="${jx - 110}" height="80" fill="#dbeafe" stroke="${C.src}" stroke-width="2"/>`;
  b += `<rect x="${jx}" y="${cy - 52}" width="340" height="104" fill="#ffedd5" stroke="${C.tube}" stroke-width="2"/>`;
  b += `<rect x="${jx - 40}" y="80" width="80" height="${cy - 40 - 80}" fill="#dcfce7" stroke="${C.rad}" stroke-width="2"/>`;
  b += text(jx, 62, 'nasal tube → nostrils', { size: 13, fill: C.rad, weight: '700' });
  b += text(280, cy + 66, 'oral tube, glottis side   A_{1}', { size: 13, fill: C.src, weight: '600' });
  b += text(620, cy + 80, 'oral tube, lip side   A_{2}', { size: 13, fill: C.tube, weight: '600' });
  b += text(jx + 150, 130, 'port area A_{3}', { size: 13, fill: C.rad, weight: '600', anchor: 'start' }) + text(jx + 150, 148, '0 = velum closed', { size: 11.5, fill: C.dim, anchor: 'start' });
  b += circle(jx, cy - 40, 5, { fill: C.ink }) + text(jx - 12, cy - 48, 'p_{J}', { size: 14, weight: '700', anchor: 'end' });
  const ar = (x1, y1, x2, y2, col) => line(x1, y1, x2, y2, { stroke: col, w: 3, arrow: true });
  b += ar(140, cy - 14, 430, cy - 14, C.src) + text(285, cy - 22, 'a_{1}  arrives', { size: 13, weight: '700', fill: C.src });
  b += ar(430, cy + 18, 140, cy + 18, C.src) + text(285, cy + 40, 'b_{1} leaves', { size: 12.5, fill: C.src });
  b += ar(780, cy - 18, 470, cy - 18, C.tube) + text(625, cy - 26, 'a_{2}  arrives', { size: 13, weight: '700', fill: C.tube });
  b += ar(470, cy + 20, 780, cy + 20, C.tube) + text(625, cy + 42, 'b_{2} leaves', { size: 12.5, fill: C.tube });
  b += ar(jx - 18, cy - 54, jx - 18, 100, C.rad) + text(jx - 50, 190, 'b_{3} leaves', { size: 12.5, fill: C.rad, anchor: 'end' });
  b += ar(jx + 18, 100, jx + 18, cy - 54, C.rad) + text(jx + 50, 190, 'a_{3} arrives', { size: 13, weight: '700', fill: C.rad, anchor: 'start' });
  b += rect(130, 392, 640, 62, { fill: '#f8fafc' });
  b += text(450, 418, 'p_{J} = 2 (A_{1}a_{1} + A_{2}a_{2} + A_{3}a_{3}) / (A_{1} + A_{2} + A_{3}),    b_{k} = p_{J} − a_{k}', { size: 14, weight: '600' });
  b += text(450, 440, 'equal pressure at all three ports, flows sum to zero;  with A_{3} → 0 this is the ordinary two-tube junction', { size: 12, fill: C.dim });
  save('07-nasal-junction.svg', svg(W, H, b, 'Three-port velum junction'));
}

// AudioWorklet for the tube lab.
import { LabSynth } from './lab-dsp.js';

class LabProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.synth = new LabSynth(sampleRate);
    this.synth.snap();
    this.frames = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'set') { this.synth.setParams(d.params); if (d.snap) this.synth.snap(); }
      else if (d.type === 'ping') this.synth.pingNow();
    };
  }

  process(_in, outputs) {
    const out = outputs[0][0];
    this.synth.render(out);
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    this.frames += out.length;
    if (this.frames >= sampleRate / 40) {
      this.frames = 0;
      const m = this.synth.model, p = new Float32Array(m.n);
      for (let i = 0; i < m.n; i++) p[i] = m.R[i] + m.L[i];
      const peak = this.synth.peak; this.synth.peak = 0;
      this.port.postMessage({ type: 'viz', p, peak, n: m.n }, [p.buffer]);
    }
    return true;
  }
}
registerProcessor('lab', LabProcessor);

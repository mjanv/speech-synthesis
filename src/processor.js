// AudioWorklet wrapper around Voice.  Loaded with audioWorklet.addModule().
import { Voice } from './dsp.js';

class VoiceProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voice = new Voice(sampleRate);
    this.voice.snap();
    this.frames = 0;
    this.oral = new Float64Array(this.voice.model.n);
    this.nasal = new Float64Array(this.voice.model.m);
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'set') this.voice.setParams(d.params);
      else if (d.type === 'snap') this.voice.snap();
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0][0];
    this.voice.render(out);
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);

    this.frames += out.length;
    if (this.frames >= sampleRate / 40) {          // ~40 Hz visual feedback
      this.frames = 0;
      const m = this.voice.model;
      if (this.oral.length !== m.n) this.oral = new Float64Array(m.n);
      m.pressures(this.oral, this.nasal);
      const p = Float32Array.from(this.oral), q = Float32Array.from(this.nasal);
      this.port.postMessage({ type: 'viz', n: m.n, m: m.m, jv: m.jv, fi: this.voice.fi, oral: p, nasal: q }, [p.buffer, q.buffer]);
    }
    return true;
  }
}
registerProcessor('voice', VoiceProcessor);

// Every sound here is synthesised: surf, chimes, chisel knocks and the low
// groan of the Srikandi. No audio files, no network.
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.mood = 0;
    this.underwater = false;
  }

  init() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();

    // A soft limiter keeps the surf and the chatter from clipping.
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.01;
    comp.release.value = 0.25;
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(comp).connect(this.ctx.destination);

    // Noise buffer shared by the surf and the chisel knocks.
    const len = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.96 + white * 0.04;
      data[i] = last * 3.0;
    }
    this.noiseBuffer = buffer;
    this.startAmbient();
    this.enabled = true;
  }

  startAmbient() {
    const ctx = this.ctx;
    // Surf: filtered noise under a slow swell.
    const surf = ctx.createBufferSource();
    surf.buffer = this.noiseBuffer;
    surf.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    const surfGain = ctx.createGain();
    surfGain.gain.value = 0.10;
    surf.connect(filter).connect(surfGain).connect(this.master);
    surf.start();
    this.surfFilter = filter;
    this.surfGain = surfGain;

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.075;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.045;
    lfo.connect(lfoGain).connect(surfGain.gain);
    lfo.start();

    // A warm drone beneath the island, detuned very slowly.
    for (const [freq, gainValue] of [[55, 0.030], [82.5, 0.016], [110, 0.010]]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = gainValue;
      osc.connect(g).connect(this.master);
      osc.start();
      const drift = ctx.createOscillator();
      drift.frequency.value = 0.03 + Math.random() * 0.04;
      const driftGain = ctx.createGain();
      driftGain.gain.value = 0.6;
      drift.connect(driftGain).connect(osc.frequency);
      drift.start();
    }
  }

  setMood(mood) {
    const next = Math.max(0, Math.min(1, mood));
    // Called every frame; stepping an AudioParam is cheap but not free, so only
    // move it when the tide has actually changed the mood.
    if (Math.abs(next - this.mood) < 0.004) return;
    this.mood = next;
    if (this.surfFilter) this.surfFilter.frequency.value = 460 + this.mood * 520;
    if (this.surfGain) this.surfGain.gain.value = 0.07 + this.mood * 0.06;
  }

  suspend() {
    this.ctx?.suspend?.();
  }

  resume() {
    this.ctx?.resume?.();
  }

  // A small wooden click for buttons and the pointer-lock prompt.
  ui() {
    this.tone(720, 0.08, { type: 'sine', gain: 0.05, slide: 980 });
  }

  setUnderwater(under) {
    if (under === this.underwater) return;
    this.underwater = under;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(under ? 0.26 : 0.5, this.ctx.currentTime, 0.15);
    }
  }

  tone(freq, dur, opts = {}) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (opts.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slide), ctx.currentTime + dur);
    const gain = ctx.createGain();
    const peak = opts.gain ?? 0.12;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(peak, ctx.currentTime + (opts.attack ?? 0.01));
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    osc.connect(gain).connect(this.master);
    osc.start();
    osc.stop(ctx.currentTime + dur + 0.02);
  }

  noise(dur, opts = {}) {
    if (!this.ctx || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.filter ?? 'bandpass';
    filter.frequency.value = opts.freq ?? 900;
    filter.Q.value = opts.q ?? 1.2;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(opts.gain ?? 0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    src.stop(ctx.currentTime + dur + 0.02);
  }

  mine(id) {
    this.noise(0.13, { freq: 480 + (id % 6) * 100, gain: 0.19, q: 0.8 });
    this.tone(115 - id * 5, 0.11, { type: 'triangle', gain: 0.06, slide: 70 });
  }

  place() {
    this.noise(0.09, { freq: 340, gain: 0.14, q: 0.6 });
    this.tone(175, 0.09, { type: 'sine', gain: 0.045, slide: 140 });
  }

  step(wet = false) {
    this.noise(wet ? 0.13 : 0.06, { freq: wet ? 700 : 260, gain: wet ? 0.06 : 0.035, q: 0.7, filter: 'lowpass' });
  }

  // A rising pentatonic run: the combo level picks the note.
  pearl(combo) {
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    const n = Math.min(scale.length - 1, Math.max(0, Math.floor(combo)));
    this.tone(scale[n], 0.5, { type: 'triangle', gain: 0.09 });
    this.tone(scale[n] * 2, 0.35, { type: 'sine', gain: 0.04 });
    this.tone(scale[n] * 1.5, 0.6, { type: 'sine', gain: 0.025 });
  }

  chisel() {
    this.noise(0.1, { freq: 1500, gain: 0.12, q: 0.9 });
  }

  kill() {
    this.tone(330, 0.22, { type: 'sawtooth', gain: 0.05, slide: 120 });
    this.noise(0.3, { freq: 300, gain: 0.16, q: 0.4 });
    this.tone(660, 0.4, { type: 'triangle', gain: 0.045, slide: 880 });
  }

  hurt() {
    this.tone(170, 0.26, { type: 'square', gain: 0.055, slide: 65 });
    this.noise(0.18, { freq: 220, gain: 0.18, q: 0.5 });
  }

  splash() {
    this.noise(0.36, { freq: 800, gain: 0.11, q: 0.5, filter: 'lowpass' });
    this.tone(320, 0.2, { type: 'sine', gain: 0.03, slide: 180 });
  }

  // The muffled thump of a body breaking the surface from below.
  plunge() {
    this.noise(0.5, { freq: 240, gain: 0.16, q: 0.4, filter: 'lowpass' });
    this.tone(120, 0.45, { type: 'sine', gain: 0.05, slide: 62 });
  }

  scream() {
    if (!this.ctx) return;
    const base = 210 + Math.random() * 90;
    this.tone(base, 0.6, { type: 'sawtooth', gain: 0.03, slide: base * 1.6 });
    this.tone(base * 1.5, 0.55, { type: 'triangle', gain: 0.018, slide: base * 2.1 });
  }

  tideRise() {
    this.tone(88, 2.2, { type: 'sine', gain: 0.055, slide: 148 });
    this.noise(2.0, { freq: 480, gain: 0.05, q: 0.3, filter: 'lowpass' });
  }

  ebb() {
    this.tone(150, 2.0, { type: 'sine', gain: 0.045, slide: 78 });
  }

  bell() {
    this.tone(880, 1.6, { type: 'sine', gain: 0.045 });
    this.tone(1320, 1.2, { type: 'sine', gain: 0.02 });
  }

  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((n, i) => setTimeout(() => this.tone(n, 1.1, { type: 'triangle', gain: 0.08 }), i * 150));
  }

  lose() {
    const notes = [392, 349.23, 293.66, 220];
    notes.forEach((n, i) => setTimeout(() => this.tone(n, 1.4, { type: 'sine', gain: 0.07 }), i * 320));
  }
}

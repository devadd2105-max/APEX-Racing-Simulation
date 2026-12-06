// All sound is synthesised with Web Audio; there are no audio files.
export interface SoundState { rpm: number; throttle: number; speed: number; slip: number; kerb: boolean; gravel: boolean; ers: number; rain: number; others: { rpm: number; distance: number }[]; }
export class Audio {
  private ctx: AudioContext | null = null; private master!: GainNode;
  private engine: OscillatorNode[] = []; private engineGain!: GainNode; private filter!: BiquadFilterNode;
  private whine!: OscillatorNode; private whineGain!: GainNode;
  private noise: Record<string, GainNode> = {}; private field: { osc: OscillatorNode; gain: GainNode }[] = [];
  private buffer!: AudioBuffer;
  volume = 0.6; voice = false;
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    if (typeof AudioContext === 'undefined') return;
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain(); this.master.gain.value = 0; this.master.connect(ctx.destination);
    this.filter = ctx.createBiquadFilter(); this.filter.type = 'lowpass';
    this.engineGain = ctx.createGain(); this.filter.connect(this.engineGain).connect(this.master);
    for (const [type, level] of [['sawtooth', 0.5], ['square', 0.22], ['triangle', 0.35]] as const) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; g.gain.value = level; o.connect(g).connect(this.filter); o.start(); this.engine.push(o);
    }
    this.whine = ctx.createOscillator(); this.whineGain = ctx.createGain(); this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain).connect(this.master); this.whine.start();
    this.buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    for (const [name, type, freq] of [['squeal', 'bandpass', 1500], ['wind', 'lowpass', 600], ['kerb', 'lowpass', 140], ['gravel', 'bandpass', 380], ['rain', 'highpass', 3500]] as const) {
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = this.buffer; src.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = name === 'squeal' ? 6 : 1; g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master); src.start(); this.noise[name] = g;
    }
    for (let i = 0; i < 4; i++) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = 'sawtooth'; gain.gain.value = 0; osc.connect(gain).connect(this.master); osc.start(); this.field.push({ osc, gain });
    }
  }
  update(s: SoundState) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (p: AudioParam, v: number, k = 0.03) => p.setTargetAtTime(v, t, k);
    set(this.master.gain, this.volume, 0.1);
    const f = (s.rpm / 60) * 1.5;
    set(this.engine[0].frequency, f); set(this.engine[1].frequency, f * 0.5); set(this.engine[2].frequency, f * 2.01);
    set(this.filter.frequency, 500 + s.rpm * 0.25 + s.throttle * 2200);
    set(this.engineGain.gain, 0.12 + s.throttle * 0.2);
    set(this.whine.frequency, 900 + s.rpm * 0.2); set(this.whineGain.gain, s.ers * 0.025);
    set(this.noise.squeal.gain, Math.max(0, s.slip - 0.25) * (s.speed > 5 ? 0.35 : 0));
    set(this.noise.wind.gain, Math.min(0.35, (s.speed / 90) ** 2 * 0.3));
    set(this.noise.kerb.gain, s.kerb && s.speed > 5 ? 0.9 : 0, 0.01);
    set(this.noise.gravel.gain, s.gravel && s.speed > 3 ? 0.5 : 0);
    set(this.noise.rain.gain, s.rain * 0.12, 0.5);
    this.field.forEach((v, i) => {
      const o = s.others[i];
      set(v.osc.frequency, o ? (o.rpm / 60) * 1.5 : 100);
      set(v.gain.gain, o ? 0.1 / (1 + (o.distance / 12) ** 2) : 0, 0.08);
    });
  }
  private blip(freq: number, length: number, level: number, type: OscillatorType = 'sine') {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime;
    o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(0.001, t + length);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + length);
  }
  light() { this.blip(660, 0.18, 0.25, 'square'); }
  go() { this.blip(990, 0.5, 0.3, 'square'); }
  crash(speed: number) { this.blip(70, 0.4, Math.min(0.9, speed / 20), 'sawtooth'); this.blip(190, 0.18, Math.min(0.6, speed / 30), 'square'); }
  radio(text: string) {
    this.blip(1350, 0.08, 0.12); setTimeout(() => this.blip(1750, 0.08, 0.1), 90);
    // Speech uses only voices installed on the device, so nothing is sent over the network.
    if (this.voice && 'speechSynthesis' in window) {
      const local = speechSynthesis.getVoices().find((v) => v.localService && v.lang.startsWith('en'));
      if (local) { const u = new SpeechSynthesisUtterance(text); u.voice = local; u.volume = this.volume; u.rate = 1.1; speechSynthesis.speak(u); }
    }
  }
  silence() { if (this.ctx) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); }
}

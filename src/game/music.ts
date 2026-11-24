// Procedural laid-back driving music (Web Audio): chord pads, bass, plucked arpeggio and soft drums.
export class Music {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private timer = 0;
  private step = 0;
  private nextTime = 0;
  private noise!: AudioBuffer;
  volume = 0.35;
  private readonly bpm = 92;
  // I - vi - IV - V style progression in C major (MIDI roots) with chord tones
  private chords = [[48, 55, 60, 64], [45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59]];

  start(ctx: AudioContext) {
    if (this.ctx) return;
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = this.volume;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3800;
    this.out.connect(lp); lp.connect(ctx.destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.nextTime = ctx.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 50);
  }

  setVolume(v: number) { this.volume = v; if (this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.2); }

  private hz(m: number) { return 440 * Math.pow(2, (m - 69) / 12); }

  private note(freq: number, t: number, dur: number, type: OscillatorType, vol: number, attack = 0.01) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t + dur + 0.05);
  }

  private hit(t: number, freq: number, dur: number, vol: number, type: BiquadFilterType) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.out); src.start(t); src.stop(t + dur + 0.05);
  }

  private schedule() {
    const ctx = this.ctx!;
    if (this.volume <= 0.001) { this.nextTime = ctx.currentTime + 0.1; return; }
    const sixteenth = 60 / this.bpm / 4;
    while (this.nextTime < ctx.currentTime + 0.2) {
      const t = this.nextTime, s = this.step % 64, bar = Math.floor(s / 16), beat = s % 16;
      const ch = this.chords[bar];
      if (beat === 0) for (const m of ch.slice(1)) this.note(this.hz(m), t, sixteenth * 15, 'triangle', 0.035, 0.25); // pad
      if (beat % 4 === 0) this.note(this.hz(ch[0] - 12), t, sixteenth * 3, 'sine', 0.16);                               // bass
      if (beat === 10) this.note(this.hz(ch[0] - 12 + 7), t, sixteenth * 2, 'sine', 0.1);
      if (beat % 2 === 0) { const arp = ch[[1, 2, 3, 2, 1, 3, 2, 3][(beat / 2) % 8]] + 12; this.note(this.hz(arp), t, sixteenth * 1.6, 'square', 0.018); }
      if (beat === 0 || beat === 8 || beat === 11) { this.note(55, t, 0.18, 'sine', 0.22); }                           // kick
      if (beat === 4 || beat === 12) this.hit(t, 1800, 0.14, 0.09, 'bandpass');                                         // snare
      if (beat % 2 === 1) this.hit(t, 8000, 0.04, 0.03, 'highpass');                                                     // hats
      this.nextTime += sixteenth;
      this.step++;
    }
  }
}

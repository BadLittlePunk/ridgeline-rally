// Procedural Web Audio: engine with gears, tyre squeal, wind, surface rumble and one-shots.
export class GameAudio {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private engA!: OscillatorNode; private engB!: OscillatorNode; private engGain!: GainNode; private engFilter!: BiquadFilterNode;
  private skidGain!: GainNode; private windGain!: GainNode; private rumbleGain!: GainNode; private rumbleFilter!: BiquadFilterNode;
  private noiseBuf!: AudioBuffer;
  volume = 0.7;
  /** engine character per car */
  private engBase = 55; private engRange = 120; private engWave: OscillatorType = 'sawtooth';
  setEngine(kind: 'small' | 'turbo' | 'v8' | 'truck' | 'race') {
    const p = { small: [62, 110, 'square'], turbo: [55, 135, 'sawtooth'], v8: [36, 95, 'sawtooth'], truck: [42, 85, 'square'], race: [70, 175, 'sawtooth'] }[kind] as [number, number, OscillatorType];
    [this.engBase, this.engRange, this.engWave] = p;
    if (this.engA) this.engA.type = this.engWave;
  }
  gear = 1;
  rpm = 0;

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain(); this.master.gain.value = this.volume; this.master.connect(ctx.destination);
    // engine
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 900; this.engFilter.Q.value = 3;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.engA = ctx.createOscillator(); this.engA.type = this.engWave;
    this.engB = ctx.createOscillator(); this.engB.type = 'square';
    const bGain = ctx.createGain(); bGain.gain.value = 0.35;
    this.engA.connect(this.engFilter); this.engB.connect(bGain); bGain.connect(this.engFilter);
    this.engFilter.connect(this.engGain); this.engGain.connect(this.master);
    this.engA.start(); this.engB.start();
    // noise sources
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loop = (filterType: BiquadFilterType, freq: number, q: number) => {
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(this.master); src.start();
      return { g, f };
    };
    this.skidGain = loop('bandpass', 1900, 6).g;
    this.windGain = loop('lowpass', 500, 0.5).g;
    const r = loop('lowpass', 160, 1); this.rumbleGain = r.g; this.rumbleFilter = r.f;
  }

  setVolume(v: number) { this.volume = v; if (this.ctx) this.master.gain.value = v; }

  update(speed: number, throttle: number, slip: number, offroad: number, airborne: boolean, boosting: boolean, active: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const kmh = speed * 3.6;
    // simple 5-speed gearbox
    const gearTops = [0, 38, 68, 98, 128, 999];
    let g = 1; while (g < 5 && kmh > gearTops[g]) g++;
    this.gear = g;
    const lo = gearTops[g - 1] * 0.75, hi = gearTops[g];
    let rpm = Math.min(1, Math.max(0, (kmh - lo) / (Math.min(hi, 190) - lo)));
    if (airborne) rpm = Math.min(1, rpm + throttle * 0.25);
    this.rpm += (rpm - this.rpm) * 0.2;
    const f = this.engBase + this.rpm * this.engRange + (boosting ? 18 : 0);
    this.engA.frequency.setTargetAtTime(f, t, 0.03);
    this.engB.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    this.engFilter.frequency.setTargetAtTime(500 + throttle * 1200 + this.rpm * 800, t, 0.05);
    this.engGain.gain.setTargetAtTime(active ? 0.1 + throttle * 0.1 : 0, t, 0.08);
    this.skidGain.gain.setTargetAtTime(active ? Math.min(0.22, Math.max(0, slip - 3) * 0.02) : 0, t, 0.05);
    this.windGain.gain.setTargetAtTime(active ? Math.min(0.25, speed * speed * 0.00012) : 0, t, 0.1);
    this.rumbleGain.gain.setTargetAtTime(active ? Math.min(0.35, offroad * speed * 0.012) : 0, t, 0.08);
    this.rumbleFilter.frequency.setTargetAtTime(120 + speed * 3, t, 0.1);
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.2, delay = 0, slide = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }
  private burst(dur: number, freq: number, vol: number, type: BiquadFilterType = 'lowpass') {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master); src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }

  checkpoint() { this.tone(880, 0.18, 'triangle', 0.18); this.tone(1320, 0.25, 'triangle', 0.16, 0.08); }
  finish() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.4, 'triangle', 0.18, i * 0.11)); }
  countdown(go: boolean) { this.tone(go ? 880 : 440, go ? 0.5 : 0.22, 'square', 0.12); }
  boost() { this.burst(0.6, 1200, 0.25, 'bandpass'); this.tone(200, 0.5, 'sawtooth', 0.06, 0, 400); }
  land(v: number) { this.burst(0.25, 200, 0.3 * v + 0.1); this.tone(70, 0.2, 'sine', 0.3 * v); }
  impact(v: number) { this.burst(0.3, 900, 0.35 * v + 0.05); this.tone(90, 0.15, 'square', 0.15 * v); }
  click() { this.tone(660, 0.06, 'triangle', 0.08); }
  jump() { this.tone(300, 0.18, 'sine', 0.1, 0, 300); }
  coin() { this.tone(988, 0.12, 'square', 0.08); this.tone(1319, 0.3, 'square', 0.08, 0.08); }
  splash() { this.burst(0.35, 2400, 0.12, 'highpass'); }
  emote() { this.tone(740, 0.1, 'triangle', 0.08); }
}

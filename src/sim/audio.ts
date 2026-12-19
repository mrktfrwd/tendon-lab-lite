/**
 * TENDON LAB — M3 Solver-Driven Industrial WebAudio Synthesizer (Zero External Samples)
 * Synthesizes Hive Lab's clean ear-friendly bus discipline & Colosseum's inharmonic metal `ring()` / `noiseBurst()`:
 *   - Brushless Maxon-style capstan servo whine driven live by exact `capstanSpeedRadS` & `maxTensionN`
 *   - Dyneema tendon PTFE whisper scaled by real `tendonSpeedCmS`
 *   - Resonant turned-brass sphere impact ring + damped silicone palm catch thud
 *   - Brittle eggshell over-torque crackle (> 18 N)
 *   - Subtle precision metrology clean-lab room tone; automatically suspends on tab blur
 */
import type { PhysicsTelemetry } from './physics';
import type { TaskAudioEvents } from './tasks';
import type { PeelAudioSignals } from './egg_peel_sim';

export class IndustrialAudio {
  ctx: AudioContext | null = null;
  muted = false;
  volume = 0.72;
  private master!: GainNode;
  private servoOsc1!: OscillatorNode;
  private servoOsc2!: OscillatorNode;
  private servoGain!: GainNode;
  private whisperGain!: GainNode;
  private whisperFilter!: BiquadFilterNode;
  private peelZipGain!: GainNode;
  private peelZipFilter!: BiquadFilterNode;
  private noiseBuf!: AudioBuffer;
  private started = false;

  start() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended' && !this.muted) void this.ctx.resume();
      return;
    }
    const C = new AudioContext();
    this.ctx = C;
    this.started = true;

    this.master = C.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    const comp = C.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 18;
    comp.ratio.value = 2.6;
    comp.connect(this.master).connect(C.destination);

    // Reusable deterministic seeded pink-ish noise buffer (2 s)
    const len = C.sampleRate * 2;
    this.noiseBuf = C.createBuffer(1, len, C.sampleRate);
    const ch = this.noiseBuf.getChannelData(0);
    let s = 202612, lp = 0;
    for (let i = 0; i < len; i++) {
      s = (s * 16807) % 2147483647;
      const w = (s / 2147483647) * 2 - 1;
      lp += (w - lp) * 0.22;
      ch[i] = lp;
    }

    // 1. Quiet cleanroom air floor (whisper-soft 140 Hz room bed)
    const roomSrc = C.createBufferSource();
    roomSrc.buffer = this.noiseBuf;
    roomSrc.loop = true;
    const roomLp = C.createBiquadFilter();
    roomLp.type = 'lowpass';
    roomLp.frequency.value = 180;
    const roomG = C.createGain();
    roomG.gain.value = 0.035;
    roomSrc.connect(roomLp).connect(roomG).connect(comp);
    roomSrc.start();

    // 2. Silky Maxon brushless micro-capstan servo pair (warm filtered sines, never harsh buzz!)
    this.servoOsc1 = C.createOscillator();
    this.servoOsc2 = C.createOscillator();
    this.servoOsc1.type = 'sine';
    this.servoOsc2.type = 'triangle';
    this.servoOsc1.frequency.value = 220;
    this.servoOsc2.frequency.value = 440;
    const servoLp = C.createBiquadFilter();
    servoLp.type = 'lowpass';
    servoLp.frequency.value = 1150;
    this.servoGain = C.createGain();
    this.servoGain.gain.value = 0.0;
    const o2G = C.createGain();
    o2G.gain.value = 0.16;
    this.servoOsc1.connect(servoLp);
    this.servoOsc2.connect(o2G).connect(servoLp);
    servoLp.connect(this.servoGain).connect(comp);
    this.servoOsc1.start();
    this.servoOsc2.start();

    // 3. Braided Dyneema tendon PTFE pulley whisper
    const whSrc = C.createBufferSource();
    whSrc.buffer = this.noiseBuf;
    whSrc.loop = true;
    this.whisperFilter = C.createBiquadFilter();
    this.whisperFilter.type = 'bandpass';
    this.whisperFilter.frequency.value = 2600;
    this.whisperFilter.Q.value = 1.8;
    this.whisperGain = C.createGain();
    this.whisperGain.gain.value = 0.0;
    whSrc.connect(this.whisperFilter).connect(this.whisperGain).connect(comp);
    whSrc.start();

    // 4. Viscoelastic 70 um inner eggshell membrane fibrous delamination "zip" (600-2400 Hz continuous noise!)
    const zipSrc = C.createBufferSource();
    zipSrc.buffer = this.noiseBuf;
    zipSrc.loop = true;
    this.peelZipFilter = C.createBiquadFilter();
    this.peelZipFilter.type = 'bandpass';
    this.peelZipFilter.frequency.value = 1350;
    this.peelZipFilter.Q.value = 2.4;
    this.peelZipGain = C.createGain();
    this.peelZipGain.gain.value = 0.0;
    zipSrc.connect(this.peelZipFilter).connect(this.peelZipGain).connect(comp);
    zipSrc.start();

    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else if (!this.muted) void this.ctx.resume();
    });
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
  }

  /** Update continuous servo/tendon voices & fire discrete physical impact voices locked to `timeScale`. */
  update(tel: PhysicsTelemetry, events: TaskAudioEvents, timeScale: number, peel?: PeelAudioSignals) {
    if (!this.ctx || !this.started || this.muted) return;
    const now = this.ctx.currentTime;
    const ts = Math.max(0.05, Math.min(1.0, timeScale));

    // Capstan brushless servo hum scales linearly with real angular speed & torque, pitched smoothly by timeScale
    const speed = Math.min(12.0, tel.capstanSpeedRadS);
    const freq = (165 + speed * 42 + tel.maxTensionN * 1.8) * (0.45 + 0.55 * ts);
    const amp = Math.min(0.095, speed * 0.014 * (0.4 + tel.maxTensionN * 0.025));
    this.servoOsc1.frequency.setTargetAtTime(freq, now, 0.03);
    this.servoOsc2.frequency.setTargetAtTime(freq * 2.01, now, 0.03);
    this.servoGain.gain.setTargetAtTime(amp, now, 0.04);

    // Braided Dyneema tendon whisper over PTFE/sapphire guides
    const whAmp = Math.min(0.055, tel.tendonSpeedCmS * 0.008 * ts);
    this.whisperFilter.frequency.setTargetAtTime(1600 + 1800 * ts, now, 0.04);
    this.whisperGain.gain.setTargetAtTime(whAmp, now, 0.04);

    // Viscoelastic 70 um inner membrane delamination zip
    const zipRate = peel ? peel.membraneZipRate : 0;
    this.peelZipFilter.frequency.setTargetAtTime((880 + zipRate * 1300) * (0.55 + 0.45 * ts), now, 0.03);
    this.peelZipGain.gain.setTargetAtTime(Math.min(0.085, zipRate * 0.075 * ts), now, 0.03);

    if (events.brassImpact > 0.05) this.playBrassCatch(events.brassImpact, ts);
    if (events.eggCrack) this.playEggCrack(ts);
    if (peel) {
      if (peel.crackImpulse > 0.15) this.playPeelCalciteCrack(peel.crackImpulse, ts);
      if (peel.wetPop > 0.25) this.playWetMeniscusPop(peel.wetPop, ts);
      if (peel.shardClatter > 0.20) this.playGraniteShardPing(peel.shardClatter, ts);
    }
  }

  private playBrassCatch(strength: number, ts: number) {
    if (!this.ctx) return;
    const C = this.ctx, t = C.currentTime;
    // 1. Damped soft silicone palm catch thump (92 Hz -> 42 Hz)
    const o = C.createOscillator();
    o.frequency.setValueAtTime(98 * (0.55 + 0.45 * ts), t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.16);
    const g = C.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.26 * strength, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.22);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.25);

    // 2. Subtle solid satin-brass inharmonic partials (Colosseum `ring()` technique, heavily damped by silicone!)
    const f0 = 1480 * (0.65 + 0.35 * ts);
    [1.0, 2.34, 3.82].forEach((r, i) => {
      const bo = C.createOscillator();
      bo.frequency.value = f0 * r;
      const bg = C.createGain();
      const dur = 0.24 / (1 + i * 0.7);
      bg.gain.setValueAtTime(0, t);
      bg.gain.linearRampToValueAtTime((0.045 * strength) / (1 + i * 0.8), t + 0.002);
      bg.gain.exponentialRampToValueAtTime(0.0003, t + dur);
      bo.connect(bg).connect(this.master);
      bo.start(t); bo.stop(t + dur + 0.02);
    });
  }

  private playEggCrack(ts: number) {
    if (!this.ctx) return;
    const C = this.ctx, t0 = C.currentTime;
    // Crisp 3-impulse brittle shell hairline fracture burst (3.4 kHz -> 5.8 kHz high-Q clicks)
    for (let i = 0; i < 3; i++) {
      const t = t0 + i * (0.024 / Math.max(0.25, ts));
      const src = C.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = C.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = (3200 + i * 950) * (0.6 + 0.4 * ts);
      bp.Q.value = 3.2;
      const g = C.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.28 - i * 0.06, t + 0.0015);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.045);
      src.connect(bp).connect(g).connect(this.master);
      src.start(t, i * 0.3);
      src.stop(t + 0.06);
    }
  }

  /** Crisp 4.2-5.4 kHz calcite modal fracture release during blunt-pole crack & Voronoi propagation. */
  private playPeelCalciteCrack(strength: number, ts: number) {
    if (!this.ctx) return;
    const C = this.ctx, t = C.currentTime;
    const src = C.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = C.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = (4200 + strength * 1200) * (0.65 + 0.35 * ts);
    bp.Q.value = 4.6;
    const g = C.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16 * strength, t + 0.0012);
    g.gain.exponentialRampToValueAtTime(0.0004, t + 0.032);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, (t * 3.7) % 1.2);
    src.stop(t + 0.045);
  }

  /** Soft damped wet-albumen meniscus micro-release pop (360-580 Hz). */
  private playWetMeniscusPop(strength: number, ts: number) {
    if (!this.ctx) return;
    const C = this.ctx, t = C.currentTime;
    const o = C.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(560 * (0.6 + 0.4 * ts), t);
    o.frequency.exponentialRampToValueAtTime(240, t + 0.035);
    const g = C.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.045 * strength, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0003, t + 0.042);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.05);
  }

  /** Lightweight curved calcite shard ceramic micro-ping clattering onto Starrett black granite (6.8-10.5 kHz). */
  private playGraniteShardPing(strength: number, ts: number) {
    if (!this.ctx) return;
    const C = this.ctx, t = C.currentTime;
    const f0 = (7200 + (Math.sin(t * 91.0) * 0.5 + 0.5) * 3200) * (0.6 + 0.4 * ts);
    const o = C.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(f0, t);
    const g = C.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.035 * strength, t + 0.0008);
    g.gain.exponentialRampToValueAtTime(0.0002, t + 0.022);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.028);
  }
}

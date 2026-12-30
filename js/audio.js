// All sound is synthesised with WebAudio: a few looping beds whose gains follow the sim, plus short one-shots.
// new GameAudio({context}) accepts an existing (Offline)AudioContext, which the tests use.

import { airDensity } from './sim-flight.js';
import { CLIPS, seconds } from './voice-lines.js';
import { blaster, strike, blast } from './laser-sound.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const KID = /shot!|Kaboom|Wow|got one|monster|Truck away/;
const SOUND = 343, MAX_SHOTS = 18, SING = { orca: 1, humpback: 1, blue: 1, dolphin: 1 };

export class GameAudio {
  constructor(opts = {}) {
    this.ctx = null; this.muted = false; this.paused = false; this.volume = opts.volume ?? 0.9;
    this.voice = opts.voice !== false; this._clips = null; this._dec = new Map(); this._talk = []; this._talkEnd = 0; this._warnAt = {};
    this.sim = null; this._attached = new WeakSet();
    this._cam = { x: 0, y: 0, z: 0, rx: 1, ry: 0, rz: 0, ok: false };
    this._shots = 0; this._last = {}; this._acc = 0; this._canopy = -1; this._radioEnd = 0; this._stallOn = false;
    if (opts.context) this._build(opts.context);
  }

  /** Call from a user gesture. Safe to call repeatedly; also resumes after an iOS interruption. */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AC) return;
        this._build(new AC({ latencyHint: 'interactive' }));
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) this.ctx.suspend().catch(() => {}); else this._resume();
        });
      }
      this._resume();
    } catch (e) { /* audio refused: stay silent */ }
  }
  _resume() { if (this.ctx.state !== 'running') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); } }

  setMuted(b) { this.muted = !!b; this._applyMaster(); if (b) this._hush(); }
  setVolume(v) { this.volume = clamp(+v || 0, 0, 1); this._applyMaster(); }
  setPaused(b) {
    this.paused = !!b;
    if (b) this._hush();
    if (this.ctx) this._set(this.gate.gain, this.paused ? 0 : 1, 0.04);
  }
  setVoice(b) { this.voice = !!b; if (!b) this._hush(); }
  _hush(fade = 0.03) { const t = this.ctx ? this.ctx.currentTime : 0; for (const v of this._talk) try { v.g.gain.setTargetAtTime(0, t, fade); v.s.stop(t + fade * 5); } catch (e) { /* already over */ } this._talk.length = 0; this._talkEnd = 0; }
  _applyMaster() { if (this.ctx) this._set(this.out.gain, this.muted ? 0 : this.volume, 0.03); }

  attach(sim) {
    this.sim = sim; this._canopy = -1;
    if (!sim || this._attached.has(sim) || !sim.on) return;
    this._attached.add(sim);
    const on = (type, fn) => sim.on(type, (a, b, c) => { if (this.ctx && this.sim === sim && !this.paused) try { fn(a, b, c); } catch (e) { console.error('sound:', type, e); } });      // events arrive in the middle of a simulation step: a broken sound must never stop it
    on('missile', (m) => this.launch(m));
    on('flare', (f) => this.flare(f && f.pos));
    on('explode', (pos, size, where) => this.explosion(pos, size, where));
    on('impact', (pos, where) => this.impact(pos, where));
    on('hit', (plane, pos, byPlayer) => this.hit(plane === sim.player, byPlayer, pos));
    on('touchdown', (fpm) => this.touchdown(fpm));
    on('lock', (b) => { if (b) this.blip(1650, 0.05, 0.05); });
    on('kill', (plane, byPlayer) => { if (byPlayer) { this.blip(880, 0.07, 0.07); this.blip(1320, 0.12, 0.07, 0.08); } });
    on('radio', (r) => this.radio(r));
    on('belly', (p, kind, s) => { this._thump(95, 30, 1.2, 0.5); this._burst({ f0: kind === 'water' ? 1400 : 800, f1: 250, q: 0.5, gain: 1.1, dur: kind === 'water' ? 1.3 : 0.7 }); }); on('scrape', (p, kind, k) => this.scrape(kind, k));
    on('splash', (pos, s, k) => this.splash(pos, s, k)); on('bump', (pos, k) => { this._thump(120, 45, 0.9 * k, 0.25); this._burst({ buf: this.brown, type: 'lowpass', f0: 500, f1: 120, gain: 0.8 * k, dur: 0.3 }); });
    on('breakup', (p) => { this.explosion(p.pos, 1.5, 'water'); this.splash(p.pos, 2, 'in'); for (let i = 0; i < 6; i++) this._burst({ f0: 1900 + Math.random() * 2400, f1: 500, q: 5, gain: 0.5, atk: 0.002, dur: 0.16 + Math.random() * 0.3, at: i * 0.09 + Math.random() * 0.06, pan: Math.random() - 0.5 }); }); on('liftoff', () => this._burst({ f0: 1200, f1: 2600, q: 0.5, gain: 0.3, atk: 0.05, dur: 0.6 }));
    on('skim', (p, V) => { this._thump(105, 38, 0.8, 0.35); this._skimT = 0; }); on('ping', () => this.ping()); on('spotted', () => { [660, 880, 1175].forEach((f, i) => this.blip(f, 0.28, 0.09, i * 0.09)); });
    on('weapon', () => this.blip(520, 0.04, 0.06)); on('thud', (o) => this.thud(o.pos)); on('launch', (o) => this.whee(o.pos)); on('truck', () => this.truckAway());
    on('laser', (b, side) => { if (side > 0) this.pew(); }); on('zap', (o) => { const w = this._where(o.pos); if (this._ok('zap', 0.05)) this._play('strike', 0.26, w.pan, 0.94 + Math.random() * 0.12); }); on('spaceKill', (o) => this.spaceBoom(o)); this._battle(on, sim);
    on('message', (m) => { const x = m && m.text ? m.text : m; if (CLIPS[x]) this.warn(x, KID.test(x) ? 0.8 : 2.5, /inbound|Wave/.test(x)); });
    on('incoming', (b) => { if (b && sim.player && sim.player.kind !== 'cessna') this.warn('missile', 6); });
  }

  // ---- graph -----------------------------------------------------------------------------------
  _build(ctx) {
    this.ctx = ctx;
    // Output: bus -> pause gate -> limiter -> soft clip -> volume
    this.bus = ctx.createGain(); this.bus.gain.value = 0.8;
    this.gate = ctx.createGain(); this.gate.gain.value = this.paused ? 0 : 1;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -12; lim.knee.value = 8; lim.ratio.value = 14; lim.attack.value = 0.003; lim.release.value = 0.18;
    const sh = ctx.createWaveShaper(), n = 1025, cv = new Float32Array(n);
    for (let i = 0; i < n; i++) cv[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * 1.35) * 0.93;
    sh.curve = cv;
    this.out = ctx.createGain(); this.out.gain.value = this.muted ? 0 : this.volume;
    this.duck = ctx.createGain(); this.vox = ctx.createGain(); this.vox.gain.value = 1.15; this.vox.connect(this.gate);
    this.bus.connect(this.duck).connect(this.gate).connect(lim).connect(sh).connect(this.out).connect(ctx.destination);
    // Own aircraft and the outside world pass through the canopy when seated inside
    this.cabin = this._filter('lowpass', 17000, 0.4); this.cabinG = ctx.createGain(); this.cabin.connect(this.cabinG).connect(this.bus);

    // Source material
    this.white = this._noise(2.1, false); this.brown = this._noise(3.3, true); this.gunBuf = this._gunLoop(ctx.sampleRate);

    // Jet
    this.jRumble = this._bed(this.brown, 'lowpass', 220, 0.6, 1);
    this.jBody = this._bed(this.white, 'bandpass', 700, 0.7, 1.0);
    this.jHiss = this._bed(this.white, 'highpass', 3200, 0.4, 0.83);
    this.jab = this._bed(this.brown, 'lowpass', 520, 0.8, 1.35);
    this.jCrack = this._bed(this.brown, 'bandpass', 95, 1.1, 0.6);
    this.jCrackAm = ctx.createGain(); this.jCrackAm.gain.value = 0; this.jCrack.f.connect(this.jCrackAm).connect(this.jab.g.gain);  // ragged burner amplitude
    this.whine = ctx.createGain(); this.whine.gain.value = 0; this.whine.connect(this.cabin);
    this.wh1 = this._osc('sine', 2400, 0.5, this.whine); this.wh2 = this._osc('sine', 3620, 0.28, this.whine); this.wh3 = this._osc('triangle', 1210, 0.35, this.whine);

    // Airflow, buffet, wheels
    this.wind = this._bed(this.white, 'bandpass', 600, 0.5, 0.71);
    this.buffet = this._bed(this.brown, 'bandpass', 60, 0.8, 1.6);
    this.roll = this._bed(this.brown, 'lowpass', 160, 0.7, 0.9);

    // Canopy actuator
    this.motor = ctx.createGain(); this.motor.gain.value = 0;
    const mF = this._filter('bandpass', 900, 0.8); mF.connect(this.motor).connect(this.bus);
    this.mo1 = this._osc('sawtooth', 210, 0.5, mF); this.mo2 = this._osc('triangle', 843, 0.35, mF); this._osc('sine', 17, 6, this.mo1.o.frequency);
    this.motorN = this._bed(this.white, 'bandpass', 1900, 1.2, 0.5, this.motor); this.motorN.g.gain.value = 0.3;

    // Piston engine: exhaust pulse train with a strong half-order, prop beat modulating noise
    const real = new Float32Array(14), imag = new Float32Array(14);
    [0, 0.55, 1, 0.22, 0.62, 0.15, 0.4, 0.1, 0.3, 0.07, 0.2, 0.05, 0.13, 0.03].forEach((v, i) => { imag[i] = v; real[i] = v * 0.4 * (i % 3 ? 1 : -1); });
    this.pist = ctx.createGain(); this.pist.gain.value = 0;
    this.pistF = this._filter('lowpass', 500, 0.7); this.pistF.connect(this.pist).connect(this.cabin);
    this.p1 = ctx.createOscillator(); this.p1.setPeriodicWave(ctx.createPeriodicWave(real, imag)); this.p1.frequency.value = 20; this.p1.connect(this.pistF); this.p1.start();
    this.p2 = this._osc('sawtooth', 41, 0.22, this.pistF);
    this.prop = this._bed(this.white, 'bandpass', 420, 0.7, 0.6);
    this.propAm = ctx.createGain(); this.propAm.gain.value = 0; this.p2.o.connect(this.propAm).connect(this.prop.g.gain);

    // Guns (own and others)
    this.gun = this._bed(this.gunBuf, 'lowpass', 5200, 0.6, 1); this.foeGun = this._bed(this.gunBuf, 'lowpass', 1800, 0.5, 0.86, this.bus);

    // Nearest other aircraft
    this.flyPan = this._pan(); this.flyPan.connect(this.bus);
    this.fly = this._bed(this.brown, 'lowpass', 900, 0.5, 1.5, this.flyPan);
    this.flyH = this._bed(this.white, 'bandpass', 1500, 0.8, 1, this.flyPan);

    // Cues, dry so that they stay crisp in every view
    const cue = () => { const g = ctx.createGain(); g.gain.value = 0; g.connect(this.bus); return g; };
    this.growl = cue(); this.growlF = this._filter('bandpass', 700, 0.9); this.growlF.connect(this.growl);
    const gam = ctx.createGain(); gam.gain.value = 0.6; gam.connect(this.growlF);
    this.gr1 = this._osc('sawtooth', 360, 0.8, gam); this.gr2 = this._osc('square', 27, 0.55, gam.gain);
    this.tone = cue(); this._osc('sine', 1240, 0.8, this.tone); this._osc('sine', 2480, 0.12, this.tone);
    this.wTone = cue(); const wF = this._filter('lowpass', 2600, 0.5); wF.connect(this.wTone); this.wa = this._osc('square', 1500, 0.5, wF);
    this.wLfo = this._osc('square', 6, 320, this.wa.o.frequency);
    this.horn = cue(); const hF = this._filter('bandpass', 1150, 1.4); hF.connect(this.horn); this.hr = this._osc('sawtooth', 455, 0.8, hF); this._osc('sine', 5.3, 7, this.hr.o.frequency);
    // Under water: a slow low rush, and an echoing space for the whales to sing in
    this.deep = this._bed(this.brown, 'lowpass', 210, 0.5, 0.45, this.bus); this.flow = this._bed(this.white, 'bandpass', 420, 0.6, 0.4, this.bus);
    this.song = ctx.createGain(); this.song.gain.value = 1; const d1 = ctx.createDelay(1), d2 = ctx.createDelay(1), fb = ctx.createGain(), wl = this._filter('lowpass', 1500, 0.4), wet = ctx.createGain(); d1.delayTime.value = 0.31; d2.delayTime.value = 0.47; fb.gain.value = 0.5; wet.gain.value = 0.55; this.song.connect(this.bus); this.song.connect(d1); d1.connect(wl).connect(d2).connect(fb).connect(d1); wl.connect(wet).connect(this.bus); d2.connect(wet);
    this.static = this._bed(this.white, 'bandpass', 1700, 0.9, 1.1, this.bus);       // radio carrier hiss
  }

  _filter(type, f, q) { const x = this.ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return x; }
  _pan() { return this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : this.ctx.createGain(); }
  _osc(type, f, gain, dest) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(); o.type = type; o.frequency.value = f; g.gain.value = gain;
    o.connect(g).connect(dest); o.start(); return { o, g };
  }
  _bed(buffer, type, f, q, rate, dest = this.cabin) {
    const src = this.ctx.createBufferSource(); src.buffer = buffer; src.loop = true; src.playbackRate.value = rate;
    const flt = this._filter(type, f, q), g = this.ctx.createGain(); g.gain.value = 0;
    src.connect(flt).connect(g).connect(dest); src.start(0, Math.random() * buffer.duration);
    return { src, f: flt, g };
  }
  _noise(sec, brown) {
    const r = this.ctx.sampleRate, n = Math.floor(sec * r), x = Math.floor(0.08 * r);
    const buf = this.ctx.createBuffer(1, n, r), d = buf.getChannelData(0), t = new Float32Array(n + x);
    let b = 0, pk = 0;
    for (let i = 0; i < n + x; i++) { const w = Math.random() * 2 - 1; if (brown) { b = b * 0.985 + w * 0.13; t[i] = b; } else t[i] = w * 0.8; }
    for (let i = 0; i < n; i++) {                       // equal-power crossfade so that the loop has no seam
      const k = i / x; d[i] = i < x ? t[i] * Math.sqrt(k) + t[n + i] * Math.sqrt(1 - k) : t[i];
      pk = Math.max(pk, Math.abs(d[i]));
    }
    for (let i = 0; i < n; i++) d[i] *= 0.95 / pk;
    return buf;
  }
  _gunLoop(r) {                                         // ~95 rounds per second, each a cracked noise pulse with a low thump
    const step = Math.floor(r / 95), cnt = 38, buf = this.ctx.createBuffer(1, step * cnt, r), d = buf.getChannelData(0);
    for (let k = 0; k < cnt; k++) {
      const a = 0.75 + Math.random() * 0.25, ph = Math.random();
      let lp = 0;
      for (let i = 0; i < step; i++) {
        const t = i / r, w = Math.random() * 2 - 1; lp += (w - lp) * 0.45;
        d[k * step + i] = a * (lp * 0.95 * Math.exp(-t * 420) + 0.5 * Math.sin(6.283 * 190 * t + ph) * Math.exp(-t * 300)) * Math.min(1, i / 12) * Math.min(1, (step - i) / 24);
      }
    }
    return buf;
  }

  _set(param, v, tau = 0.06) { if (Number.isFinite(v)) param.setTargetAtTime(v, this.ctx.currentTime, tau); }

  // ---- per frame -------------------------------------------------------------------------------
  update(dt, sim, camera, view) {
    if (!this.ctx) return;
    if (sim && sim !== this.sim) this.attach(sim);
    const cam = this._cam;
    if (camera && camera.matrixWorld) {
      const e = camera.matrixWorld.elements; cam.rx = e[0]; cam.ry = e[1]; cam.rz = e[2]; cam.x = e[12]; cam.y = e[13]; cam.z = e[14]; cam.ok = true;
    }
    // Parameters move slowly; 30 Hz scheduling is plenty and spares phones.
    if (sim && sim.orbital) { if (!this._smp) this._bank(); const q = sim.player, s = q.stick, k = q.alive && q.grip < 0.5 && q.jets ? Math.min(1, Math.max(Math.abs(q.jets[0]), Math.abs(q.jets[1]), Math.abs(q.jets[2]), Math.abs(q.jets[3]), Math.abs(q.jets[4]))) : 0; if (k > 0.12 && this._ok('rcs', 0.06)) this._burst({ f0: 3400 + Math.random() * 900, f1: 1500, q: 0.6, gain: 0.05 * k, atk: 0.01, dur: 0.12, pan: -s.r * 0.5 }); }
    this._acc += dt || 0;
    if (this._acc < 0.03) return;
    this._acc = 0;
    const p = sim && sim.player, ms = sim && sim.mission;
    const thin = p && p.pos.y > 12000 ? clamp(Math.sqrt(airDensity(p.pos.y) / 0.31), 0, 1) : 1;               // hardly any air, hardly any sound from outside
    const live = p && p.alive !== false ? 1 : 0, cess = !!p && p.kind === 'cessna';
    const inside = view === 'cockpit' || view === 'hud';
    const v = p ? fin(p.speed) : 0, thr = p ? clamp(fin(p.throttle), 0, 1) : 0, ab = p ? clamp(Math.max(fin(p.ab) * (p.P && p.P.space && p.pos.y > 30000 ? 0 : 1), fin(p.burn)), 0, 1) : 0;
    let rpm = p ? clamp(fin(p.rpm, thr), 0, 1) : 0;
    if (ms && ms.phase === 'canopy') rpm = Math.max(0.12 + 0.28 * smooth(fin(ms.t) / 5.5), rpm * smooth(fin(ms.t) / 5.5));   // audible spool-up to idle

    // Canopy: motor while it moves, latch and pressurisation at the end, air muffled as it seals
    const can = ms && Number.isFinite(ms.canopy) ? clamp(ms.canopy, 0, 1) : 1, seal = smooth((can - 0.55) / 0.45);
    const moving = this._canopy >= 0 && Math.abs(can - this._canopy) > 1e-4 && can < 0.998 ? 1 : 0;
    if (this._canopy >= 0 && this._canopy < 0.998 && can >= 0.998 && !this.paused) this.canopyLatch(inside);
    this._canopy = can;
    this._set(this.motor.gain, moving * (inside ? 0.2 : 0.06), moving ? 0.05 : 0.07);
    const strain = 1 - 0.22 * smooth((can - 0.8) / 0.2);
    this._set(this.mo1.o.frequency, 214 * strain, 0.08); this._set(this.mo2.o.frequency, 860 * strain, 0.08);
    const shut = cess ? 3400 : 2000;
    const wet = !!p && p.wet;
    this._set(this.cabin.frequency, wet ? 420 : inside ? 11000 * Math.pow(shut / 11000, seal) : 17000, wet ? 0.04 : 0.1);
    this._set(this.cabinG.gain, wet ? 0.55 : inside ? 1.15 - 0.35 * seal : 1, 0.1);
    this._set(this.deep.g.gain, wet ? 0.34 : 0, 0.15); this._set(this.flow.g.gain, wet ? clamp(v / 75, 0, 1.4) ** 1.5 * 0.13 : 0, 0.15); this._set(this.flow.f.frequency, 260 + v * 6, 0.15); if (wet && sim.sea) this._whales(sim, p); if (p && (p.skim || p.float && v > 5) && this._ok('skimr', p.skim ? 0.07 : 0.11)) this._burst({ f0: 700 + v * 9 + Math.random() * 500, f1: 420, q: 0.35, gain: clamp(v / 110, 0.2, 0.9), atk: 0.03, dur: 0.30 });

    const J = live && !cess ? (inside ? (p.burn > 0.02 ? 0.85 : 0.12 + 0.88 * thin) : Math.max(0.04, thin, p.burn > 0.02 ? 0.7 : 0)) : 0, pw = rpm * rpm;      // the rocket is heard through the hull, from outside too: the player's own ship is never silent
    const roar = J && sim.battle && sim.battle.active && sim.battle.me.burning ? 1 : 0;
    this._set(this.jRumble.g.gain, J * (0.14 + 0.36 * pw + 0.7 * roar)); this._set(this.jRumble.f.frequency, 130 + 330 * rpm);
    this._set(this.jBody.g.gain, J * (0.03 + 0.17 * pw)); this._set(this.jBody.f.frequency, 380 + 900 * rpm);
    this._set(this.jHiss.g.gain, J * (0.008 + 0.035 * pw + 0.1 * roar));
    this._set(this.jab.g.gain, J * ab * (0.8 + 0.9 * roar), 0.06); this._set(this.jab.f.frequency, 260 + 420 * ab + 650 * roar, 0.1);
    this._set(this.jCrackAm.gain, J * ab * 0.9, 0.09); this._set(this.jCrack.g.gain, J * ab * 0.5, 0.09);
    this._set(this.whine.gain, J * (0.02 + 0.03 * rpm) * (1 - 0.45 * ab));
    const wf = 0.25 + 0.75 * rpm;
    this._set(this.wh1.o.frequency, 3300 * wf, 0.15); this._set(this.wh2.o.frequency, 4870 * wf, 0.15); this._set(this.wh3.o.frequency, 1640 * wf, 0.15);

    const C = live && cess && rpm > 0.01 ? 1 : 0, fire = (650 + 1950 * rpm) / 60 * 2;       // 4 cylinders, two bangs a turn
    this._set(this.pist.gain, C * (0.24 + 0.22 * thr)); this._set(this.pistF.frequency, 240 + 760 * thr + 300 * rpm);
    this._set(this.p1.frequency, fire / 2, 0.12); this._set(this.p2.o.frequency, fire, 0.12);
    this._set(this.prop.g.gain, C * (0.025 + 0.06 * rpm)); this._set(this.propAm.gain, C * (0.05 + 0.18 * rpm)); this._set(this.prop.f.frequency, 260 + 420 * rpm);

    const q = clamp(v * thin / (cess ? 75 : 300), 0, 1.6), aoa = p ? Math.abs(fin(p.aoa)) : 0, brk = p ? fin(p.brake) : 0;
    this._set(this.wind.g.gain, (wet ? 0 : live) * (q * q * (cess ? 0.13 : 0.15) * (1 + brk * 0.6) + (inside ? 0.02 * (1 - seal) : 0)), 0.12);
    this._set(this.wind.f.frequency, 320 + 900 * q, 0.12);
    const load = p ? clamp((Math.abs(fin(p.g, 1)) - 4) / 5, 0, 1) : 0, gnd = !!p && p.onGround;
    this._set(this.buffet.g.gain, live && !gnd ? clamp(fin(p.stall) * 0.7 + load * 0.45 + clamp(aoa - 0.2, 0, 0.3) + brk * 0.25, 0, 0.9) * clamp(v / 40, 0, 1) : 0, 0.08);
    this._set(this.roll.g.gain, live && gnd ? clamp(v / 50, 0, 1) * 0.7 : 0, 0.05);

    // Guns
    const firing = live && !cess && p.firing && fin(p.ammo, 1) > 0;
    this._set(this.gun.g.gain, firing ? 0.85 : 0, firing ? 0.006 : 0.03);
    let foe = null, fd = 1e9, fg = 0;
    if (sim && sim.planes) for (let i = 0; i < sim.planes.length; i++) {
      const o = sim.planes[i]; if (!o || o === p || o.alive === false) continue;
      const d = Math.hypot(o.pos.x - cam.x, o.pos.y - cam.y, o.pos.z - cam.z);
      if (d < fd) { fd = d; foe = o; }
      if (o.firing) fg = Math.max(fg, 1 / (1 + (d / 260) ** 1.5));
    }
    this._set(this.foeGun.g.gain, fg * 0.6, fg ? 0.01 : 0.04);

    // Fly-by with doppler
    if (foe && fd < 2500 && p && !wet) {
      const dx = foe.pos.x - cam.x, dy = foe.pos.y - cam.y, dz = foe.pos.z - cam.z, inv = 1 / Math.max(fd, 1);
      const rel = ((foe.vel.x - p.vel.x) * dx + (foe.vel.y - p.vel.y) * dy + (foe.vel.z - p.vel.z) * dz) * inv;
      const heavy = foe.kind === 'bear' || foe.kind === 'cessna';               // droning turboprops sit lower and carry further
      const dop = clamp(SOUND / Math.max(SOUND + rel, 120), 0.45, 2.2), a = 1 / (1 + (fd / (foe.kind === 'bear' ? 220 : 110)) ** 1.6);
      this._set(this.fly.src.playbackRate, (heavy ? 0.7 : 1.5) * dop, 0.05); this._set(this.flyH.f.frequency, (heavy ? 420 : 1500) * dop, 0.05);
      this._set(this.fly.f.frequency, clamp((heavy ? 1500 : 6000) / (1 + fd / 150), 250, 5000), 0.05);
      this._set(this.fly.g.gain, a * 1.1, 0.05); this._set(this.flyH.g.gain, a * a * 0.5, 0.05);
      if (this.flyPan.pan) this._set(this.flyPan.pan, clamp((dx * cam.rx + dy * cam.ry + dz * cam.rz) * inv, -1, 1) * 0.8, 0.05);
    } else { this._set(this.fly.g.gain, 0); this._set(this.flyH.g.gain, 0); }

    // Cues
    const Bt = sim && sim.battle && sim.battle.active ? sim.battle : null, lock = Bt ? (live && Bt.target ? Bt.lock * (Bt.lock >= 1 && Bt.me.ammo[Bt.me.msl] === 0 ? 0 : 1) : 0) : live && !cess && sim.target ? clamp(fin(sim.lock), 0, 1) : 0;
    this._set(this.growl.gain, lock > 0.02 && lock < 1 ? 0.05 + 0.07 * lock : 0, 0.03);
    this._set(this.gr1.o.frequency, 300 + 260 * lock); this._set(this.gr2.o.frequency, 22 + 30 * lock); this._set(this.growlF.frequency, 600 + 600 * lock);
    this._set(this.tone.gain, lock >= 1 ? 0.075 : 0, 0.012);
    let md = 1e9; const inc = live && (Bt ? Bt.incoming : sim.incoming);
    if (inc) for (let i = 0; i < inc.length; i++) { const m = inc[i]; if (m && m.pos && m.alive !== false) md = Math.min(md, Math.hypot(m.pos.x - p.pos.x, m.pos.y - p.pos.y, m.pos.z - p.pos.z)); }
    this._set(this.wTone.gain, md < 1e8 ? 0.10 : 0, 0.015); this._set(this.wLfo.o.frequency, clamp(14 - md / 300, 4.5, 14), 0.05);
    const st = live && !gnd ? fin(p.stall) : 0;
    if (live && !cess && !p.onGround) { if (this.pull) this.warn('pull', 2.4); else if (p.stall > 0.5) this.warn('stall', 5); else if (p.g > 8.6) this.warn('overg', 5); }
    this._stallOn = st > (this._stallOn ? 0.25 : 0.4);
    this._set(this.horn.gain, this._stallOn ? 0.09 + 0.05 * st : 0, 0.02);
  }

  // ---- one-shots -------------------------------------------------------------------------------
  _ok(key, gap) {                                       // rate limit per kind, global voice cap
    const t = this.ctx.currentTime;
    if (this._shots >= MAX_SHOTS || t - (this._last[key] ?? -9) < gap) return false;
    this._last[key] = t; return true;
  }
  _where(pos) {
    const c = this._cam;
    if (!pos || !c.ok) return { d: 0, pan: 0 };
    const x = pos.x - c.x, y = pos.y - c.y, z = pos.z - c.z, d = Math.hypot(x, y, z);
    return { d: fin(d), pan: d > 5 ? clamp((x * c.rx + y * c.ry + z * c.rz) / d, -1, 1) * 0.7 : 0 };
  }
  /** Enveloped noise burst with a filter sweep f0 -> f1. */
  _burst({ buf = this.white, type = 'bandpass', f0, f1 = f0, q = 0.8, gain, atk = 0.004, dur, at = 0, pan = 0, rate = 1 }) {
    const c = this.ctx, t = c.currentTime + at, s = c.createBufferSource(), f = this._filter(type, f0, q), g = c.createGain(), pn = this._pan();
    s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.value = 0; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + atk); g.gain.setTargetAtTime(0, t + atk, dur / 4.5);
    if (pn.pan) pn.pan.value = pan;
    s.connect(f).connect(g).connect(pn).connect(this.bus);
    s.start(t, Math.random() * buf.duration); s.stop(t + atk + dur * 1.3);
    this._shots++; s.onended = () => { this._shots--; pn.disconnect(); };
  }
  _thump(f0, f1, gain, dur, at = 0, type = 'sine') {
    const c = this.ctx, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.value = 0; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.005); g.gain.setTargetAtTime(0, t + 0.005, dur / 4);
    o.connect(g).connect(this.bus); o.start(t); o.stop(t + dur * 1.4);
    this._shots++; o.onended = () => { this._shots--; g.disconnect(); };
  }
  blip(f, dur, gain, at = 0) { if (this.ctx) this._thump(f, f, gain, dur, at); }

  canopyLatch(inside = true) {
    if (!this.ctx || !this._ok('latch', 1)) return;
    const k = inside ? 1 : 0.35;
    this._thump(140, 48, 0.75 * k, 0.16); this._burst({ f0: 1500, f1: 500, q: 1.5, gain: 0.55 * k, dur: 0.09 });      // frame meets sill
    this._thump(230, 90, 0.45 * k, 0.08, 0.19, 'triangle'); this._burst({ f0: 2600, f1: 1200, q: 3, gain: 0.4 * k, dur: 0.06, at: 0.19 });   // latches
    this._burst({ type: 'highpass', f0: 2600, f1: 5200, q: 0.5, gain: 0.16 * k, atk: 0.12, dur: 1.3, at: 0.3 });     // seal inflates
  }

  /** Fetch the recordings once; each line is decoded when first spoken. */
  loadVoices() { return (this._clips ||= fetch(new URL('../data/voices.mp3', import.meta.url)).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).catch(() => { this._clips = null; return null; })); }
  _clip(name) {
    let p = this._dec.get(name);
    if (!p) { p = this.loadVoices().then((b) => { const c = CLIPS[name]; return b && c ? this.ctx.decodeAudioData(b.slice(c[0], c[0] + c[1])) : null; }).catch(() => null); this._dec.set(name, p); if (this._dec.size > 40) this._dec.delete(this._dec.keys().next().value); }
    return p;
  }
  /** Speak recorded parts one after another. Straight to the headset, so the canopy does not muffle them. */
  async say(parts, { cut = false, gain = 1, onstart } = {}) {
    if (!this.voice || !this.ctx || this.muted) return;
    const asked = this.ctx.currentTime, sim = this.sim, bufs = await Promise.all(parts.map((p) => this._clip(p)));
    if (this.paused || this.muted || sim !== this.sim || this.ctx.currentTime - asked > 3 || !bufs[0]) return;
    if (cut) this._hush(0.02);
    const now = this.ctx.currentTime; let t = Math.max(now + 0.02, this._talkEnd + 0.12); if (t - now > 4) return; onstart?.(t);
    for (const b of bufs) {
      if (!b) continue; const s = this.ctx.createBufferSource(), g = this.ctx.createGain(); s.buffer = b; g.gain.value = gain; s.connect(g).connect(this.vox); s.start(t); const v = { s, g };
      this._talk.push(v); s.onended = () => { const i = this._talk.indexOf(v); if (i >= 0) this._talk.splice(i, 1); g.disconnect(); }; t += b.duration - 0.03;
    }
    this._talkEnd = t; const d = this.duck.gain; d.cancelScheduledValues(now); d.setTargetAtTime(0.5, now, 0.06); d.setTargetAtTime(1, t + 0.1, 0.25);     // engines step back while someone talks
  }
  /** Cockpit warning voice, no more often than every `every` seconds per phrase. */
  warn(name, every = 4, radio = false) {
    if (!this.ctx) return; const t = this.ctx.currentTime; if (t < (this._warnAt[name] || 0)) return; this._warnAt[name] = t + every;
    if (radio) this._key(CLIPS[name][2]); this.say([name], { gain: radio ? 1 : 1.1, cut: name === 'pull' || name === 'missile' });
  }

  /** A radio line: mic key-up click, faint carrier for the length of the line, squelch tail. */
  radio(r) {
    if (!this.ctx || !r) return; const parts = r.parts || [String(r.text || '')], secs = r.secs || seconds(parts);
    this._key(secs + 0.1); this.say(parts, { cut: !!r.cut });
  }
  _key(len) {
    const t = this.ctx.currentTime; this._radioEnd = Math.max(t < this._radioEnd ? this._radioEnd : 0, t + len);
    this._burst({ f0: 2300, f1: 1500, q: 1.4, gain: 0.22, atk: 0.002, dur: 0.05 });
    this._burst({ f0: 1900, q: 1, gain: 0.12, atk: 0.01, dur: 0.12, at: 0.03 });
    const g = this.static.g.gain, end = this._radioEnd;
    g.cancelScheduledValues(t); g.setTargetAtTime(0.014, t, 0.03); g.setValueAtTime(0.08, end); g.setTargetAtTime(0, end + 0.07, 0.012);   // tail
  }

  launch(m) {
    if (!this.ctx || !this._ok('launch', 0.05)) return;
    const own = !!m && !!this.sim && m.owner === this.sim.player, w = own ? { d: 0, pan: 0 } : this._where(m && m.pos), a = own ? 1 : 1 / (1 + w.d / 220), at = own ? 0 : Math.min(w.d / SOUND, 3);
    if (a < 0.02) return;
    if (own) this._thump(120, 45, 0.5, 0.18);
    this._burst({ f0: 2400, f1: 320, q: 0.6, gain: 0.75 * a, atk: 0.05, dur: 1.9, at, pan: w.pan });
    this._burst({ buf: this.brown, type: 'lowpass', f0: 900, f1: 160, gain: 0.9 * a, atk: 0.03, dur: 2.2, at, pan: w.pan, rate: 1.4 });
  }

  explosion(pos, size = 1, where = 'air') {
    if (!this.ctx || !this._ok('boom', 0.06)) return;
    const w = this._where(pos), sz = clamp(fin(size, 1) > 6 ? fin(size) / 20 : fin(size, 1), 0.3, 2.5), at = Math.min(w.d / SOUND, 4);
    const a = clamp((0.6 + 0.4 * sz) / (1 + (w.d / 420) ** 1.25), 0, 1.3), cut = clamp(9000 / (1 + w.d / 260), 160, 8000), water = where === 'water';
    if (a < 0.01) return;
    this._burst({ buf: this.brown, type: 'lowpass', f0: cut, f1: Math.max(90, cut * 0.08), q: 0.5, gain: 1.35 * a, dur: 1.6 + sz * 0.9, at, pan: w.pan, rate: 0.9 });
    if (w.d < 900) this._burst({ f0: water ? 1500 : 2600, f1: water ? 500 : 280, q: 0.4, gain: (water ? 0.6 : 0.8) * a, atk: water ? 0.05 : 0.002, dur: water ? 1.6 : 0.5, at, pan: w.pan });
    if (w.d < 1800) this._thump(85, 26, 0.9 * a, 0.7 + 0.3 * sz, at);
    this._burst({ buf: this.brown, type: 'lowpass', f0: Math.min(cut, 320), f1: 70, q: 0.4, gain: 0.5 * a, atk: 0.35, dur: 3.4, at: at + 0.25, pan: w.pan, rate: 0.6 });  // rolling tail
  }

  /** Going through Mach 1, heard from inside: a double thud through the airframe. */
  boom() { if (!this.ctx || this.paused) return; this._thump(74, 26, 1.2, 0.5); this._thump(62, 24, 0.9, 0.6, 0.13); this._burst({ f0: 420, f1: 110, q: 0.6, gain: 0.7, atk: 0.01, dur: 0.9 }); }

  /** Something heavy goes into the water, or comes out of it. */
  splash(pos, s = 1, kind) {
    if (!this.ctx || !this._ok('splash', 0.12)) return; const own = kind !== 'animal', w = own ? { d: 0, pan: 0 } : this._where(pos), under = !!this.sim.player.wet, a = clamp(s, 0.4, 2) * (own ? 0.9 : 1 / (1 + (w.d / 120) ** 1.4)), at = own ? 0 : Math.min(w.d / (under ? 1480 : SOUND), 3); if (a < 0.02) return;
    this._thump(kind === 'out' ? 90 : 130, 34, 0.9 * a, 0.4, at); this._burst({ f0: under && !own ? 500 : 1700, f1: 380, q: 0.4, gain: 0.95 * a, atk: 0.015, dur: 1.3, at, pan: w.pan }); this._burst({ buf: this.brown, type: 'lowpass', f0: 900, f1: 130, gain: 1.1 * a, atk: 0.02, dur: 1.1, at, pan: w.pan });
    if (kind === 'in') for (let i = 0; i < 9; i++) this._voice([[0, 260 + Math.random() * 500], [0.07, 620 + Math.random() * 900]], 0.05, 0.25 + i * 0.11 + Math.random() * 0.08, 0.08, (Math.random() - 0.5));      // bubbles
  }
  ping() { if (!this.ctx || !this._ok('ping', 1)) return; this._voice([[0, 1480], [0.5, 1440]], 0.26, 0, 0.7, 0); this.sang = this.ctx.currentTime + 1.6; }
  /** One sung note: [seconds, hertz] points, with a little vibrato and a soft overtone. */
  _voice(P, gain, at, dur, pan, type = 'sine', vib = 0, over = 0) {
    const c = this.ctx, t = c.currentTime + at, g = c.createGain(), pn = this._pan(), L = []; if (this._shots >= MAX_SHOTS + 14) return; g.gain.value = 0; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + Math.min(0.12, dur * 0.25)); g.gain.setValueAtTime(gain, t + dur * 0.6); g.gain.linearRampToValueAtTime(0, t + dur); if (pn.pan) pn.pan.value = clamp(pan, -1, 1);
    for (const [k, v] of over ? [[1, 1], [2, over], [3, over * 0.5]] : [[1, 1]]) { const o = c.createOscillator(), h = c.createGain(); o.type = type; h.gain.value = v; o.frequency.setValueAtTime(P[0][1] * k, t); for (const [s, f] of P.slice(1)) o.frequency.exponentialRampToValueAtTime(Math.max(20, f * k), t + s); if (vib) { const l = c.createOscillator(), m = c.createGain(); l.frequency.value = 4 + Math.random() * 3; m.gain.value = vib * P[0][1] * k; l.connect(m).connect(o.frequency); l.start(t); l.stop(t + dur); } o.connect(h).connect(g); o.start(t); o.stop(t + dur + 0.05); L.push(o); }
    g.connect(pn).connect(this.song); this._shots++; L[0].onended = () => { this._shots--; pn.disconnect(); g.disconnect(); };
  }
  /** Now and then the nearest singers call. Orcas squeal, humpbacks moan, dolphins whistle and click, the blue whale is felt more than heard. */
  _whales(sim, p) {
    const now = this.ctx.currentTime; if (now < (this.sang || 0)) return; const l = []; for (const g of sim.sea.groups) if (g.placed && g.kind in SING) { const a = g.m[(Math.random() * g.m.length) | 0], w = this._where(a.pos); if (w.d < 700) l.push([w, g.kind]); }
    this.sang = now + (sim.sea.called > 0 ? 1.4 : 3.5) + Math.random() * (sim.sea.called > 0 ? 1.5 : 5); if (!l.length) return; const [w, k] = l[(Math.random() * l.length) | 0], a = 1 / (1 + (w.d / 190) ** 1.2), r = Math.random, V = (P, g, at, d, ...x) => this._voice(P, g * a, at, d, w.pan, ...x);
    if (k === 'orca') for (let i = 0, t = 0; i < 2 + r() * 2; i++) { const f = 520 + r() * 500, d = 0.45 + r() * 0.6; V([[0, f], [d * 0.3, f * (1.2 + r() * 0.5)], [d * 0.8, f * (0.8 + r() * 0.5)], [d, f * 2.1]], 0.13, t, d, 'triangle', 0.02, 0.35); t += d + 0.1 + r() * 0.3; }
    else if (k === 'humpback') for (let i = 0, t = 0; i < 2 + r() * 2; i++) { const f = 130 + r() * 230, d = 1.3 + r() * 1.6; V([[0, f], [d * 0.45, f * (1.3 + r() * 0.8)], [d, f * (0.6 + r() * 0.3)]], 0.24, t, d, 'sine', 0.025, 0.4); t += d * 0.9; }
    else if (k === 'blue') V([[0, 52], [2.6, 44], [3.6, 39]], 0.55, 0, 3.8, 'sine', 0.01, 0.55);
    else { const f = 1500 + r() * 900; V([[0, f], [0.25, f * 1.7], [0.5, f * 1.1]], 0.055, 0, 0.55, 'sine', 0.02); for (let i = 0; i < 6; i++) this.blip(2600 + r() * 700, 0.012, 0.05 * a, 0.6 + i * 0.055 * (1 - i * 0.07)); }
  }

  /** Belly on water (rush) or ground (grinding metal). */
  scrape(kind, k) { if (!this.ctx || !this._ok('scrape', 0.09)) return; const g = clamp(k, 0.15, 1.6); if (kind === 'water') this._burst({ f0: 900 + Math.random() * 700, f1: 420, q: 0.4, gain: 0.55 * g, atk: 0.03, dur: 0.34 }); else { this._burst({ f0: 500 + Math.random() * 500, f1: 260, q: 0.7, gain: 0.55 * g, atk: 0.02, dur: 0.24 }); this._burst({ f0: 2300 + Math.random() * 1500, f1: 1700, q: 7, gain: 0.35 * g, atk: 0.02, dur: 0.2 }); } if (k > 2) this._thump(110, 34, 0.9, 0.35); }
  /** A truck landing on its springs. */
  thud(pos) { if (!this.ctx || !this._ok('thud', 0.08)) return; const w = this._where(pos), a = 1 / (1 + w.d / 500); this._thump(110, 38, 1.1 * a, 0.28); this._burst({ f0: 900, f1: 260, q: 0.8, gain: 0.7 * a, dur: 0.22, pan: w.pan }); this._thump(190, 420, 0.22 * a, 0.3, 0.09, 'triangle'); }
  /** Slide whistle: up, over and down. */
  whee(pos) { if (!this.ctx || !this._ok('whee', 0.2)) return; const a = 1 / (1 + this._where(pos).d / 900); this._thump(420, 1500, 0.3 * a, 1.1, 0.05, 'triangle'); this._thump(1500, 300, 0.3 * a, 1.9, 1.15, 'triangle'); }
  /** Truck leaves the rack: clunk, horn, engine rev. */
  truckAway() { if (!this.ctx || !this._ok('truck', 0.15)) return; this._thump(130, 50, 0.7, 0.18); for (const [f, t, d] of [[311, 0.06, 0.14], [392, 0.06, 0.14], [311, 0.26, 0.34], [392, 0.26, 0.34]]) this._thump(f, f, 0.17, d, t, 'sawtooth'); this._thump(60, 150, 0.35, 0.8, 0.15, 'sawtooth'); }

  /** Space battle samples (laser-sound.js), baked when a ship with lasers first flies. Vacuum carries no sound; call it the ship's own. */
  prepare() { if (this.ctx) this._bank(); }
  _bank() {
    if (this._smp) return this._smp; const c = this.ctx, mk = ([l, r]) => { const b = c.createBuffer(2, l.length, c.sampleRate); b.getChannelData(0).set(l); b.getChannelData(1).set(r); return b; }, set = (f, n) => Array.from({ length: n }, (_, i) => mk(f(c.sampleRate, i)));
    return (this._smp = { blaster: set(blaster, 4), strike: set(strike, 3), blast: set(blast, 2) });
  }
  _play(name, gain, pan = 0, rate = 1) {
    const l = this._bank()[name], c = this.ctx, s = c.createBufferSource(), g = c.createGain(), pn = this._pan(); let i; do i = Math.floor(Math.random() * l.length); while (l.length > 1 && i === this._lastS); this._lastS = i;
    s.buffer = l[i]; s.playbackRate.value = rate; g.gain.value = gain; if (pn.pan) pn.pan.value = clamp(pan, -1, 1); s.connect(g).connect(pn).connect(this.bus); s.start(); this._shots++; s.onended = () => { this._shots--; pn.disconnect(); };
  }
  /** Sounds of a battle in space (sim-battle.js). */
  _battle(on, sim) {
    const at = (p, near) => { const w = this._where(p); return { a: 1 / (1 + (w.d / near) ** 1.4), pan: w.pan }; };
    on('bolt', (b, gun, side) => { if (side > 0 && this._ok('pew', 0.05)) { const [g, r] = { rivet: [0.5, 1.12], riptide: [0.46, 1.42], splitter: [0.72, 0.78] }[gun]; this._play('blaster', g, 0, r * (0.98 + Math.random() * 0.04)); } });
    on('foeBolt', (b) => { const w = at(b.pos, 260); if (w.a > 0.06 && this._ok('fpew', 0.06)) this._play('blaster', 0.34 * w.a, w.pan, 0.62 + Math.random() * 0.05); });
    on('shieldHit', (o, p) => { const w = at(p, 500); if (this._ok('sh', 0.06)) this._burst({ f0: 2600, f1: 900, q: 4, gain: 0.22 * w.a, dur: 0.16, pan: w.pan }); }); on('hullHit', (o, p) => { const w = at(p, 500); if (this._ok('zap', 0.05)) this._play('strike', 0.3 * w.a, w.pan, 0.94 + Math.random() * 0.12); });
    on('hurt', (p, deep) => { if (!this._ok('hurt', deep ? 0.05 : 0.09)) return; const w = this._where(p); if (deep) { this._thump(150, 48, 0.8, 0.18, 0, 'triangle'); this._burst({ f0: 2600, f1: 700, q: 2, gain: 0.5, dur: 0.16, pan: w.pan }); } else { const r = 0.92 + Math.random() * 0.16;      // the shield takes it: a heavy hum bending down, a wash of static, a few sparks crawling away
        this._thump(150 * r, 58, 0.75, 0.42, 0, 'triangle'); this._thump(233 * r, 96, 0.26, 0.55, 0.01, 'sawtooth'); this._burst({ f0: 3600 * r, f1: 420, q: 0.8, gain: 0.42, atk: 0.004, dur: 0.5, pan: w.pan * 0.7 }); this._burst({ f0: 700, f1: 260, q: 2.5, gain: 0.3, atk: 0.02, dur: 0.6, pan: w.pan * 0.4 }); for (let i = 0; i < 3; i++) this._burst({ f0: 4200 + Math.random() * 2600, q: 3, gain: 0.13, atk: 0.001, dur: 0.03, at: 0.08 + i * 0.07 + Math.random() * 0.05, pan: w.pan }); } });
    on('shieldDown', () => { if (this._ok('shd', 0.3)) { this._thump(420, 60, 0.6, 0.7, 0, 'sawtooth'); this._burst({ f0: 2600, f1: 160, q: 0.8, gain: 0.5, atk: 0.01, dur: 0.8 }); } });
    on('rocket', (m) => { const w = m.foe ? at(m.pos, 500) : { a: 1, pan: 0 }; if (!this._ok('rkt', 0.05)) return; if (!m.foe) this._thump(120, 45, 0.45, 0.18); this._burst({ f0: m.foe ? 700 : 2400, f1: m.foe ? 1900 : 420, q: m.foe ? 3 : 0.6, gain: 0.5 * w.a, atk: 0.03, dur: 1.1, pan: w.pan }); });
    on('rocketEnd', (m, hit) => { if (hit) this.spaceBoom({ pos: m.pos, r: 8 * m.M.size, quiet: true }); }); on('foeDown', (o) => this.spaceBoom({ pos: o.pos, r: o.K.big ? 40 : o.r, quiet: o.mine })); on('decoy', (d) => this.flare(null));
    on('arrive', (o) => { const w = at(o.pos, 1800); if (this._ok('arr', 0.1)) { this._thump(60, 210, 0.5 * w.a, 0.5); this._burst({ f0: 300, f1: 4200, q: 1.2, gain: 0.4 * w.a, atk: 0.2, dur: 0.5, pan: w.pan }); } });
    on('boost', (b) => { if (!this._ok('boost' + b, 0.15)) return; if (b) { this._thump(95, 30, 1.2, 0.55); this._thump(52, 24, 0.9, 0.9, 0.05); this._burst({ buf: this.brown, type: 'lowpass', f0: 240, f1: 2600, gain: 1.1, atk: 0.05, dur: 0.8, rate: 1.4 }); this._burst({ f0: 500, f1: 4200, q: 0.6, gain: 0.4, atk: 0.12, dur: 0.6 }); } else this._burst({ f0: 2200, f1: 240, q: 0.6, gain: 0.34, atk: 0.02, dur: 0.6 }); });
    on('ram', (at, k) => { this._thump(130, 32, 1.3 * k + 0.2, 0.5, 0, 'triangle'); this._burst({ buf: this.brown, type: 'lowpass', f0: 1500, f1: 140, gain: 1.3 * k, dur: 0.6 }); for (let i = 0; i < 4; i++) this._burst({ f0: 900 + Math.random() * 2200, f1: 400, q: 7, gain: 0.5 * k, atk: 0.002, dur: 0.12 + Math.random() * 0.25, at: i * 0.05 + Math.random() * 0.04, pan: Math.random() - 0.5 }); });
    on('contact', () => { [392, 370, 392, 587].forEach((f, i) => this.blip(f, 0.22, 0.1, i * 0.2)); }); on('battle', (b) => { if (b) [196, 294, 440].forEach((f, i) => this._thump(f, f, 0.22, 0.4, i * 0.11, 'sawtooth')); }); on('battleWon', () => { [392, 494, 587, 784].forEach((f, i) => this.blip(f, 0.4, 0.11, i * 0.13)); });
  }
  pew() { if (!this.ctx || !this._ok('pew', 0.05)) return; this._side = -(this._side || 1); this._play('blaster', 0.72, 0.12 * this._side, 0.985 + Math.random() * 0.03); }
  spaceBoom(o) {
    if (!this.ctx || !this._ok('sboom', 0.05)) return; const w = this._where(o.pos), s = o.r / 14; this._play('blast', clamp(0.8 + 0.2 * s, 0.7, 1.15), w.pan * 0.7, clamp(1.18 - 0.2 * s, 0.75, 1.15)); if (o.quiet) return; this.blip(880, 0.07, 0.06, 0.05); this.blip(1320, 0.12, 0.06, 0.13);
  }

  impact(pos, where) {
    if (!this.ctx || !this._ok('impact', 0.09)) return;
    const w = this._where(pos), a = 1 / (1 + w.d / 130); if (a < 0.06) return;
    this._burst({ f0: where === 'water' ? 1100 : 2100, f1: 500, gain: 0.3 * a, dur: 0.16, at: Math.min(w.d / SOUND, 3), pan: w.pan });
  }

  hit(onPlayer, byPlayer) {
    if (!this.ctx) return;
    if (onPlayer) {
      if (!this._ok('hitme', 0.05)) return;
      this._thump(170 + Math.random() * 60, 55, 0.7, 0.14, 0, 'triangle');
      this._burst({ f0: 3100, f1: 900, q: 2.5, gain: 0.5, dur: 0.13, pan: Math.random() * 0.8 - 0.4 });
    } else if (byPlayer && this._ok('hit', 0.06)) this._burst({ f0: 2300, f1: 1500, q: 5, gain: 0.35, dur: 0.07 });
  }

  flare(pos) {
    if (!this.ctx || !this._ok('flare', 0.05)) return;
    const w = this._where(pos), a = 1 / (1 + w.d / 180); if (a < 0.03) return;
    this._thump(260, 80, 0.35 * a, 0.09);
    this._burst({ f0: 1700, f1: 5200, q: 0.7, gain: 0.32 * a, atk: 0.003, dur: 0.5, pan: w.pan });
  }

  touchdown(fpm) {
    if (!this.ctx || !this._ok('td', 0.25)) return;
    const h = clamp(Math.abs(fin(fpm, 150)) / 600, 0.25, 1.2);
    this._burst({ f0: 2100, f1: 1250, q: 7, gain: 1.1 * h, atk: 0.008, dur: 0.24 });
    this._burst({ f0: 2350, f1: 1400, q: 8, gain: 0.8 * h, atk: 0.008, dur: 0.2, at: 0.11, pan: 0.2 });
    this._thump(95, 38, 0.8 * h, 0.25);
  }
}

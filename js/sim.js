// Flight + dogfight simulation. No DOM, no rendering. See CONTRACT.md.
import * as THREE from 'three';
import { PARAMS, G, clamp, derive, setHPR, stepPilot, stepGround, rotate, airDensity } from './sim-flight.js';
import { SKILL, makeAi, lookAhead, flyAi, thinkFighter, thinkCivil, gunAi } from './sim-ai.js';
import { Mission } from './sim-mission.js';
import { WEAPONS, ORDER, fullStores } from './sim-weapons.js';
import { initSpace, autopilot, AUTO, AUTO_NAME, SPACE } from './sim-space.js';
import { Orbital } from './sim-orbital.js';
import { Battle } from './sim-battle.js';
import { Ground } from './sim-ground.js';
import { Sea, stepSwim, stepFloat, TOP, SAFE, BROKE } from './sim-sea.js';

const V3 = THREE.Vector3;
export const BULLET_SPEED = 1050;
const BULLET_LIFE = 2.1, MAX_BULLETS = 1024;
const WAVES = [1, 2, 2, 3, 3, 4, 4];

/**
 * Where to point the nose so that rounds fired now meet the target. Writes a world point to `out`
 * and returns time of flight in seconds, or -1 when there is no solution (out = target position).
 */
export function leadPoint(shooter, target, bulletSpeed, out) {
  const dx = target.pos.x - shooter.pos.x, dy = target.pos.y - shooter.pos.y, dz = target.pos.z - shooter.pos.z;
  const vx = target.vel.x - shooter.vel.x, vy = target.vel.y - shooter.vel.y, vz = target.vel.z - shooter.vel.z;
  const a = vx * vx + vy * vy + vz * vz - bulletSpeed * bulletSpeed, b = 2 * (dx * vx + dy * vy + dz * vz), c = dx * dx + dy * dy + dz * dz;
  out.copy(target.pos);
  if (a > -1) return -1;
  const disc = b * b - 4 * a * c; if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / (2 * a); if (!(t > 0) || t > 8) return -1;
  const k = 0.5 * t * t, ka = target.accX === undefined ? 0 : k * 0.85;
  out.set(target.pos.x + vx * t + (target.accX || 0) * ka, target.pos.y + vy * t + (target.accY || 0) * ka + G * k, target.pos.z + vz * t + (target.accZ || 0) * ka);
  return t;
}

let planeId = 1, missileId = 1;

function makePlane() {
  return {
    id: 0, kind: 'jet', team: 0, name: '', civil: false, hostile: false, pos: new V3(), quat: new THREE.Quaternion(), vel: new V3(),
    throttle: 0, ab: 0, aoa: 0, slip: 0, g: 1, speed: 0, mach: 0, agl: 0, heading: 0, pitch: 0, roll: 0, health: 1, alive: true,
    onGround: false, gear: 0, flaps: 0, brake: 0, stall: 0, surf: { ail: 0, ele: 0, rud: 0 }, rpm: 0, ammo: 0, missiles: 0, flares: 0, firing: false,
    gearDown: false, wreck: false, // wreck: shot down, falling and burning until it hits the ground
    // internals
    P: PARAMS.jet, ax: new Float64Array(9), stick: { p: 0, r: 0, y: 0 }, ai: makeAi(), accX: 0, accY: 0, accZ: 0,
    wx: 0, wy: 0, wr: 0, spool: 0, thrustMul: 1, gLimit: 9, gp: 0, gRoll: 0, gSl: 0, relP: 0, relR: 0, holdG: 0, holdR: 0, airT: 0,
    groundY: 0, groundT: 0, gearMan: null, flapMan: null, gunAcc: 0, armor: 1, wreckT: 0, lastHit: -99, skillRef: SKILL.normal, mslT: 0, role: '', drone: false, slide: null, slideT: 0, restT: 0, wet: false, float: 0, unport: 0, skV: 0, sink: 0, skim: 0, medT: -9, inV: 0, inA: 0,
    wpn: 'ir', stores: null, hung: undefined, ripple: 0, ripT: 0, aim: new V3(), aimOk: false, shift: new V3(), // player weapons, see sim-weapons.js
  };
}

export class Sim {
  constructor(world) {
    this.world = world; this.mode = 'free'; this.difficulty = 'normal'; this.skill = SKILL.normal;
    this._gndT = 0; this.warp = 1; this.planes = []; this.missiles = []; this.flares = []; this.incoming = [];
    this.score = 0; this.kills = 0; this.wave = 0; this.time = 0; this.target = null; this.lock = 0; this.mission = null;
    this._planePool = []; this._free = [];
    for (let i = 0; i < 14; i++) this._free.push(makePlane());
    this._mFree = []; for (let i = 0; i < 60; i++) this._mFree.push({ id: 0, w: WEAPONS.ir, spot: { pos: new V3(), vel: new V3(), alive: true }, free: false, pos: new V3(), vel: new V3(), quat: new THREE.Quaternion(), alive: false, owner: null, target: null, decoy: null, age: 0, burning: false, ax: 0, ay: 0, az: 0, gMax: 30 });
    this._fFree = []; for (let i = 0; i < 48; i++) this._fFree.push({ pos: new V3(), vel: new V3(), alive: false, age: 0 });
    this.bullets = { n: 0, x: new Float64Array(MAX_BULLETS), y: new Float64Array(MAX_BULLETS), z: new Float64Array(MAX_BULLETS), vx: new Float32Array(MAX_BULLETS), vy: new Float32Array(MAX_BULLETS), vz: new Float32Array(MAX_BULLETS), age: new Float32Array(MAX_BULLETS), team: new Uint8Array(MAX_BULLETS) };
    this._bOwner = new Array(MAX_BULLETS).fill(null);
    this._cb = {}; this._ev = []; for (let i = 0; i < 16; i++) this._ev.push(new V3()); this._evI = 0;
    this._lp = new V3(); this._tick = 0; this._locked = false; this._inc = false; this._waveT = -1; this._manualT = 0; this._tokT = 0; this._opts = null; this._occl = false; this._occlT = 0;
    this.stats = { terrain: 0, shotDown: 0 }; this.ground = new Ground(this); this.kids = false; this._droneT = 0; this._calls = 0;
    this.coop = null; this.sea = null; this.orbital = null; this.battle = null; this.player = this._free[0]; derive(this.player);
  }

  on(type, cb) { (this._cb[type] || (this._cb[type] = [])).push(cb); return () => { const l = this._cb[type], i = l.indexOf(cb); if (i >= 0) l.splice(i, 1); }; }
  /** Flown by a person: the player, or in co-op the aircraft on the other machine. */
  _human(p) { return p === this.player || !!p.wing; }
  _emit(type, a, b, c, d) { const l = this._cb[type]; if (l) for (let i = 0; i < l.length; i++) l[i](a, b, c, d); }
  _v(x, y, z) { const v = this._ev[this._evI = (this._evI + 1) & 15]; return v.set(x, y, z); }

  // ---------------------------------------------------------------- setup
  start(opts = {}) {
    const o = this._opts = { mode: 'free', aircraft: 'jet', difficulty: 'normal', ...opts };
    this.mode = o.mode; this.difficulty = SKILL[o.difficulty] ? o.difficulty : 'normal'; this.skill = SKILL[this.difficulty];
    this.score = 0; this.kills = 0; this.wave = 0; this.time = 0; this._waveT = o.mode === 'dogfight' ? 3 : -1; this.warp = 1; this._wr = this._wp = this._cT = 0;
    this._reset(); this.kids = o.mode === 'trucks'; this.real = !!o.realSea; this.coop = o.mode === 'coop' ? o.link : null;   // coop.js
    const armed = o.mode !== 'free';
    if (armed && o.aircraft !== 'jet') this._emit('message', 'Combat needs the jet');
    this.player = this._spawn(armed || !PARAMS[o.aircraft] || o.aircraft === 'bandit' || o.aircraft === 'bear' ? 'jet' : o.aircraft, 0, 'You', o.spawn || {});
    this.player.throttle = this.player.onGround ? 0 : 0.7;
    this.player.spool = this.player.throttle;
    this.mission = null; if (this.player.P.missiles) this._arm(this.player);
    if (o.mode === 'free' && this.player.P.missiles) { this.ground.startRange(); for (let i = 0; i < 3; i++) this._spawnDrone(i); this._calls = 1; }
    if (this.kids) { this.player.wpn = 'truck'; this._sync(this.player); this.ground.startTrucks(); }
    if (o.mode === 'free' && this.player.pos.y < 15000) for (let i = 0; i < 4; i++) this._spawnCivil(i);
    if (o.mode === 'scramble') { this.mission = new Mission(this); this.mission.begin(); }
    if (this.coop) this.coop.begin(this);
    this.orbital = this.player.P.laser ? new Orbital(this) : null;       // lasers, and targets once in space
    this.battle = this.orbital ? new Battle(this) : null;                // and visitors to fight, see sim-battle.js
    this.sea = this.player.P.diver && this.world.sea ? new Sea(this, this.world.sea) : null;
    if (this.sea && o.spawn?.wet) { const q = this.player; q.wet = true; q.pos.y = o.spawn.y; q.throttle = q.spool = 0.6; q.vel.multiplyScalar(0.25); derive(q); }
  }

  /** Put the player back in the air, keeping score and wave (dogfight) or restarting (other modes). */
  respawn(spawn) {
    if (this.mode === 'scramble') { this.start({ ...this._opts, spawn: spawn || this._opts.spawn }); return; }
    const w = this.wave, s = this.score, k = this.kills;
    this.start({ ...this._opts, spawn: spawn || this._opts.spawn });
    if (this.mode === 'dogfight') { this.wave = Math.max(0, w - 1); this.score = s; this.kills = k; }
  }

  // ---------------------------------------------------------------- weapons
  _arm(q) { q.stores = fullStores(); if (this.coop) for (const k of ORDER) if (!this.coop.arms.includes(k)) q.stores[k] = 0; if (!WEAPONS[q.wpn]) q.wpn = 'ir'; q.ripple = 0; this._sync(q); }
  _sync(q) { q.missiles = q.stores[q.wpn]; q.hung = q.stores.ir + q.stores.radar; }
  selectWeapon(k) {
    const q = this.player; if (!q.stores || !WEAPONS[k] || this.kids || q.wpn === k || this.coop && !this.coop.arms.includes(k)) return;
    q.wpn = k; this._sync(q); this.lock = 0; this.target = null; this._manualT = 0; this._emit('message', WEAPONS[k].name); this._emit('weapon', k);
  }
  /** Fire the selected weapon. A lock helps but is not needed. */
  _shoot(q) {
    const w = WEAPONS[q.wpn], M = this.mission; if (this.kids) { q.stores.truck = w.n; this._sync(q); }
    if (q.onGround || (M && M._hot && !M._hot()) || this.coop?.holdFire) { this._emit('message', 'Weapons hold'); return; }
    if (q.missiles <= 0) { this._emit('message', `${w.name}: none left`); return; }
    const t = this.lock >= 1 && this.target && this._lockable(this.target, w) ? this.target : null;
    if (w.seek === 'spot') { q.stores.truck--; this._sync(q); const o = this.ground.fire(q, this.kids ? this._kidAim(q) : q.aimOk ? q.aim : null); this._emit('truck', o); if (!this.kids) this._emit('message', 'Truck away!'); return; }
    if (!w.seek) { q.ripple = Math.min(q.missiles, w.salvo); q.ripT = 0; return; }
    q.stores[q.wpn]--; const m = this._launch(q, t, w); if (!m) { q.stores[q.wpn]++; return; } this._sync(q); m.free = !t;
    if (w.seek === 'ground' && !t) { if (q.aimOk) { m.spot.pos.copy(q.aim); m.target = m.spot; m.free = false; } else m.free = true; }
    if (w.call && this.time > this._calls) { this._calls = this.time + 5; this._emit('radio', { from: 'Viper 1', text: w.call }); }
  }
  _ripple(q, h) {
    if (q.ripple <= 0) return; q.ripT -= h; if (q.ripT > 0) return; q.ripT = 0.08; q.ripple--; if (q.wpn !== 'rkt' || q.stores.rkt <= 0) { q.ripple = 0; return; }
    q.stores.rkt--; const m = this._launch(q, null, WEAPONS.rkt); this._sync(q); if (!m) return; const a = q.ax, V = q.speed + 70, e = () => (Math.random() - 0.5) * 0.012, x = e(), y = e(); m.free = true;
    m.vel.set((a[6] + a[0] * x + a[3] * y) * V, (a[7] + a[1] * x + a[4] * y) * V, (a[8] + a[2] * x + a[5] * y) * V);
  }
  _lockable(t, w) { return w.seek === 'ground' ? !!t.ground : w.seek === 'air' ? !t.ground : false; }
  /** Where the nose points on the surface, out to the weapon's reach. */
  _sight(q) {
    const w = WEAPONS[q.wpn], a = q.ax, W = this.world; q.aimOk = false; if (w.seek === 'air' || q.onGround) return; let t0 = 0;
    for (let t = 60; t < w.range; t += 25 + t * 0.03) {
      if (q.pos.y + a[7] * t < W.obstacleAt(q.pos.x + a[6] * t, q.pos.z + a[8] * t)) { let lo = t0, hi = t; for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (q.pos.y + a[7] * m < W.obstacleAt(q.pos.x + a[6] * m, q.pos.z + a[8] * m)) hi = m; else lo = m; } q.aim.set(q.pos.x + a[6] * hi, q.pos.y + a[7] * hi, q.pos.z + a[8] * hi); q.aimOk = true; return; }
      t0 = t;
    }
    if (!w.seek) q.aim.set(q.pos.x + a[6] * 2500, q.pos.y + a[7] * 2500, q.pos.z + a[8] * 2500);
  }
  /** Kids' mode: the truck roughly ahead, else a spot on the ground in front. */
  _kidAim(q) {
    let best = null, bs = 1e9; const fx = Math.sin(q.heading), fz = -Math.cos(q.heading);
    for (const o of this.ground.items) { if (o.shot || !o.alive || o.state !== 'drive') continue; const x = o.pos.x - q.pos.x, z = o.pos.z - q.pos.z, R = Math.hypot(x, z), c = (x * fx + z * fz) / R; if (c < -0.1 || R > 3200) continue; const s = R * (2.2 - c); if (s < bs) { bs = s; best = o; } }
    if (best) { const T = Math.max(1.1, best.pos.distanceTo(q.pos) / Math.max(230, q.speed + 90)) + 0.6; return this._lp.set(best.pos.x + best.vel.x * T, best.pos.y, best.pos.z + best.vel.z * T); }
    const d = 900, x = q.pos.x + fx * d, z = q.pos.z + fz * d; return this._lp.set(x, this.world.heightAt(x, z), z);
  }

  _spawnDrone(i) {
    const q = this.player, b = q.heading + (i - 1) * 0.7 + (Math.random() - 0.5) * 0.4, r = 3000 + Math.random() * 2500, x = q.pos.x + Math.sin(b) * r, z = q.pos.z - Math.cos(b) * r;
    const p = this._spawn('bandit', 1, 'Target drone', { x, z, y: Math.max(this._maxGround(x, z, 1500) + 500, clamp(q.pos.y + 100, 700, 3500)), heading: Math.random() * 6.28, speed: 150 }); p.drone = true; p.ammo = p.missiles = p.flares = 0; p.armor = 8; return p;
  }
  /** Free flight: replace drones that were shot down. */
  _range(dt) {
    if (this.mode !== 'free' || !this.player.stores || !this.player.alive) return;
    if (this._calls === 1 && !this.player.onGround && this.time > 4) { this._calls = 0; this._emit('radio', { from: 'Sidecar', text: 'Viper 1, range is hot. Drones and barges are yours.' }); }
    let n = 0; for (const p of this.planes) if (p.drone && p.alive) n++; if (n >= 3) { this._droneT = 7; return; } this._droneT -= dt; if (this._droneT < 0) { this._droneT = 7; this._spawnDrone(1); }
  }

  _reset() {
    this.ground.reset();
    while (this.planes.length) this._free.push(this.planes.pop());
    while (this.missiles.length) { const m = this.missiles.pop(); m.alive = false; this._mFree.push(m); }
    while (this.flares.length) { const f = this.flares.pop(); f.alive = false; this._fFree.push(f); }
    this.incoming.length = 0; this.bullets.n = 0; this.target = null; this.lock = 0;
    if (this._locked) { this._locked = false; this._emit('lock', false); }
    if (this._inc) { this._inc = false; this._emit('incoming', false); }
  }

  _spawn(kind, team, name, s) {
    const p = this._free.pop() || makePlane(), P = PARAMS[kind], w = this.world;
    p.id = planeId++; p.kind = kind; p.team = team; p.name = name; p.P = P; p.civil = false; p.hostile = team === 1; p.role = ''; p.drone = false; p.slide = null; p.wet = false; p.skim = p.float = p.unport = p.sink = 0; p.medT = -9; p.remote = p.wing = false; p.nid = 0; p.stores = null; p.hung = undefined; p.aimOk = false; p.ripple = 0;
    const gy = w.heightAt(s.x || 0, s.z || 0), ground = !!s.onGround;
    p.pos.set(s.x || 0, ground ? gy + P.gearH : Math.max(s.y ?? 1500, gy + 150), s.z || 0);
    p.heading = s.heading || 0;
    const sp = s.speed ?? (ground ? 0 : kind === 'cessna' ? 58 : kind === 'bear' ? 165 : 230);
    // start trimmed so the nose does not bob
    const trim = ground ? 0 : clamp((P.mass * G / Math.max(1, 0.5 * airDensity(p.pos.y) * sp * sp * P.S) - P.CL0) / P.CLa, -0.05, 0.25);
    setHPR(p.quat, p.heading, trim, 0);
    p.vel.set(Math.sin(p.heading) * sp, 0, -Math.cos(p.heading) * sp);
    p.onGround = ground; p.gearDown = ground || kind === 'cessna'; p.gear = p.gearDown ? 1 : 0; p.gearMan = p.flapMan = null;
    p.flaps = ground && kind !== 'cessna' ? 0.5 : 0; p.brake = 0; p.stall = 0; p.ab = 0; p.g = 1; p.aoa = p.slip = 0;
    p.health = 1; p.alive = true; p.wreck = false; p.wreckT = 0; p.throttle = p.spool = ground ? 0 : 0.7; p.rpm = 0.35;
    p.ammo = P.ammo; p.missiles = P.missiles; p.flares = P.flares; p.firing = false; p.gunAcc = 0; p.mslT = 0;
    p.wx = p.wy = p.wr = p.gp = p.gRoll = p.gSl = p.relP = p.relR = p.holdG = p.holdR = 0; p.airT = 0; p.accX = p.accY = p.accZ = 0;
    p.stick.p = p.stick.r = p.stick.y = 0; p.surf.ail = p.surf.ele = p.surf.rud = 0; p.thrustMul = 1; p.gLimit = P.gMax; p.armor = 1; p.lastHit = -99;
    p.groundY = gy; p.groundT = 0; p.agl = p.pos.y - gy;
    const a = p.ai; a.mode = 'attack'; a.t = a.atkT = a.defCd = a.burstT = a.ex = a.ey = a.far = 0; a.pauseT = 1.5; a.mslCd = 6 + Math.random() * 6; a.flareCd = 0;
    a.think = Math.random() * 0.1; a.token = false; a.target = null; a.lead = null; a.skill = 0; a.wT = 0; a.wx = p.pos.x; a.wz = p.pos.z; a.avoid = a.pull = false; a.minG = -1;
    a.dx = Math.sin(p.heading); a.dy = 0; a.dz = -Math.cos(p.heading); a.side = Math.random() < 0.5 ? -1 : 1; a.jink = Math.random() * 6; a.slot = p.id % 7;
    if (P.space) { initSpace(p); if (p.pos.y > SPACE) { p.throttle = p.spool = 0; p.auto = 'pro'; setHPR(p.quat, p.heading, 0, 0); if (s.fuel) p.fuel = s.fuel; } }
    derive(p); this.planes.push(p); return p;
  }

  _spawnFighter(team, name, s, sk) {
    const p = this._spawn(team === 1 ? 'bandit' : 'jet', team, name, s), S = team === 1 ? this.skill : SKILL.normal;
    p.ai.skill = clamp(sk, 0, 1); p.skillRef = SKILL.normal; p.thrustMul = team === 1 ? S.thrust : 1;
    p.gLimit = Math.max(6.5, S.g * 1.1); p.armor = team === 1 ? S.hp * (1 + sk * 0.3) : 30; return p;
  }

  _spawnCivil(i) {
    const q = this.player, b = i * 1.7 + 0.6, r = 1200 + i * 900, x = q.pos.x + Math.sin(b) * r, z = q.pos.z + Math.cos(b) * r;
    const p = this._spawn('cessna', 0, 'C-G' + 'ABDF'[i % 4] + 'KTZ', { x, z, y: Math.max(this._maxGround(x, z, 1500) + 400, clamp(q.pos.y - 100 + i * 60, 500, 2500)), heading: i * 2.1, speed: 55 });
    p.civil = true; p.flapMan = 0;
  }
  _maxGround(x, z, r) {
    let m = this.world.heightAt(x, z);
    for (let i = 0; i < 16; i++) { const k = r * (i & 1 ? 1 : 0.5), a = i * 0.785; m = Math.max(m, this.world.heightAt(x + Math.sin(a) * k, z + Math.cos(a) * k)); }
    return m;
  }

  _startWave() {
    const n = ++this.wave, q = this.player, cnt = n <= WAVES.length ? WAVES[n - 1] : 5, sk = Math.min(1, (n - 1) * 0.12);
    const base = q.heading + (Math.random() - 0.5) * 1.6;
    for (let i = 0; i < cnt; i++) {
      const a = base + (i - (cnt - 1) / 2) * 0.12, r = 5200 + Math.random() * 1800 + i * 150;
      this._placeFighter(this._spawnFighter(1, 'Bandit ' + (i + 1), {}, sk), a, r);
    }
    if (n >= 3) {
      let w = null; for (const p of this.planes) if (p.team === 0 && !p.civil && p !== q && p.alive) w = p;
      if (!w) { w = this._spawnFighter(0, 'Viper 2', {}, 0); this._placeFighter(w, q.heading + 2.4, 700); w.vel.copy(q.vel).setLength(Math.max(200, q.speed)); w.heading = q.heading; setHPR(w.quat, q.heading, 0, 0); derive(w); this._emit('message', 'Viper 2 is on your wing'); }
      else { w.missiles = 3; w.ammo = w.P.ammo; }
    }
    this._emit('wave', n); this._emit('message', cnt === 1 ? 'Bandit inbound' : cnt + ' bandits inbound');
  }
  /** Position a fighter relative to the player, pointed at the player, clear of terrain. */
  _placeFighter(p, bearing, r, q = this.player) {
    const x = q.pos.x + Math.sin(bearing) * r, z = q.pos.z - Math.cos(bearing) * r;
    const y = Math.max(this._maxGround(x, z, 2200) + 500, clamp(q.pos.y + (Math.random() - 0.4) * 700, 900, 6000)), h = bearing + Math.PI, sp = 225;
    p.pos.set(x, y, z); p.heading = h; setHPR(p.quat, h, 0, 0); p.vel.set(Math.sin(h) * sp, 0, -Math.cos(h) * sp); p.wx = p.wy = p.wr = 0; p.ai.far = 0; p.groundT = 0; derive(p);
  }
  _refill(p) { if (p.stores) this._arm(p); p.ammo = p.P.ammo; if (!p.stores) p.missiles = p.P.missiles; p.flares = p.P.flares; if (p.P.rocket) p.fuel = 1; }

  // ---------------------------------------------------------------- main step
  update(dt, controls) {
    if (!(dt > 0)) return; dt = Math.min(dt, 0.1); const q = this.player;
    if (this.warp > 1) {                                   // check before and during, so nothing is hit at high speed
      const lim = () => { const m = this._warpMax(); if (m >= this.warp) return false; this.warp = m; this._emit('message', m > 1 ? 'Time x' + m : this._why || 'Normal time'); return true; }; lim();
      if (q.P.space && q.pos.y > 105000) {                 // up here only the player moves: cheap steps
        let t = dt * (this.warp - 1); this.time += t; for (let i = 0; i < 900 && t > 1e-6 && q.alive; i++) { const h = Math.min(q.burn || q.burning ? 1 / 60 : 0.05, t); t -= h; this._stepPlayer(h, controls || {}); if (i % 20 === 19 && lim()) break; }
      } else for (let i = 1; i < this.warp; i++) { this._update(dt, controls); if (!q.alive || q.onGround || q.slide || (i % 2 && lim())) break; }
    }
    this._update(dt, controls);
  }
  _update(dt, controls) {
    this.time += dt; this._tick++;
    const c = controls || {}, q = this.player; if (this.battle && this.battle._back) { this.battle._back = false; c.throttle = q.throttle; c.boost = false; }
    if (this.mission) this.mission.preStep(dt, c); if (this.coop) this.coop.pre(dt);
    if (q.alive && !q.slide) this._edges(c);
    // Substeps divide the frame exactly (<= 1/120 s player, <= 1/60 s everything else): no accumulator jitter.
    const n = Math.ceil(dt * 120 - 1e-6), m = Math.ceil(dt * 60 - 1e-6), h = dt / n, H = dt / m;
    for (let i = 0; i < n && (q.alive || q.slide); i++) this._stepPlayer(h, c);
    if (q.P.space && q.alive && !q.slide) { const B = this.battle; if (!B || !B.active) { this._space(dt, c); if (this.orbital && q.alive) this.orbital.update(dt, c); if (B && q.alive) B.idle(dt, c); } }
    if (this.battle && this.battle.active) this.battle.update(dt, c);     // goes on for a moment after the player is shot down
    this._assign(dt);
    for (let i = 0; i < m; i++) {
      if (this.coop) this.coop.sub(H);
      for (let j = this.planes.length - 1; j >= 0; j--) {
        const p = this.planes[j];
        if (p.wreck) this._stepWreck(p, H); else if (p !== q && p.alive) this._stepAi(p, H);
      }
      if (q.alive && !q.slide) { this._playerGun(H, c); if (q.stores) this._ripple(q, H); }
      this.ground.step(H);
      this._stepMissiles(H); this._stepFlares(H); this._stepBullets(H);
    }
    for (let j = this.planes.length - 1; j >= 0; j--) { const p = this.planes[j]; if (!this._human(p) && !p.alive && !p.wreck) this._remove(j); }
    this._targeting(dt, c); this._collide(); this._rearm(dt); this._waves(dt); this._range(dt); if (this.sea) this.sea.update(dt);
    if (this.mission) this.mission.update(dt); if (this.coop) this.coop.post(dt);
  }
  _remove(j) {
    const p = this.planes[j]; this.planes.splice(j, 1); this._free.push(p);
    for (const o of this.planes) if (o.ai.target === p) o.ai.target = o.ai.lead = null;
    for (const m of this.missiles) { if (m.target === p) m.target = null; }
    if (this.target === p) this.target = null;
  }

  _edges(c) {
    const q = this.player; if (this.battle && this.battle.active) { this.battle.edges(c); if (this.battle._back) { c.throttle = q.throttle; c.burn = false; } return; }
    if (c.gear) { c.gear = false; if (q.P.afterburner && !q.onGround) { q.gearMan = !q.gearDown; } }
    if (c.flaps) { c.flaps = false; const f = q.flapMan === null ? q.flaps : q.flapMan; q.flapMan = f > 0.75 ? 0 : f > 0.25 ? 1 : 0.5; }
    if (c.flare) { c.flare = false; if (q.flares > 0) { this._dropFlare(q); this._dropFlare(q); } }
    if (c.missile) {
      c.missile = false;
      if (q.stores) this._shoot(q);
    }
    if (q.P.diver) { if (c.fire && !this._smk && this.sea) this.sea.call(); this._smk = !!c.fire; }                          // sonar
    if (q.kind === 'tutor') { if (c.fire && !this._smk) q.smoke = !q.smoke; this._smk = !!c.fire; }           // display smoke on and off
    if (q.P.orbiter && c.weapon) { c.weapon = 0; this._autoNext(); }
    if (c.weapon) { const k = c.weapon; c.weapon = 0; if (q.stores) { const O = this.coop ? this.coop.arms : ORDER; this.selectWeapon(k === 'next' ? O[(O.indexOf(q.wpn) + 1) % O.length] : ORDER[k - 1]); } }
    if (c.time) { const d = c.time; c.time = 0; this._warpNext(d); }
    if (c.cycleTarget) { c.cycleTarget = false; this._cycle(); }
  }

  /** Slow, shallow contact that the landing gear cannot take: the aircraft slides on its belly instead of exploding. */
  _canBelly(p, sink, slope = 0) { return Math.hypot(p.vel.x, p.vel.z) < (p.P.afterburner ? 125 : 60) && sink < 11 && Math.abs(p.roll) < 0.8 && p.pitch > -0.3 && p.pitch < 0.75 && Math.abs(slope) < 0.22; }
  _belly(p, kind, sink) {
    p.slide = kind; p.slideT = p.restT = 0; p.onGround = false; p.firing = false; p.ripple = 0; p.lost = false; p.hopV = Math.min(5, sink * 0.35 + 1.2); p.yawV = (p.roll || (Math.random() - 0.5) * 0.3) * 0.5; p.health = Math.max(0.15, p.health - 0.4 - sink * 0.02);
    this._emit('belly', p, kind, sink);
  }
  _stepSlide(p, h) {
    const W = this.world, P = p.P; p.slideT += h; p.throttle = 0; p.spool = Math.max(0, p.spool - h * 0.5); p.ab = 0; p.rpm = Math.max(0, p.rpm - h * 0.25); p.gear = Math.max(0, p.gear - h); p.brake = 0; p.stall = 0; p.g = 1; p.aoa = 0;
    let V = Math.hypot(p.vel.x, p.vel.z); const g = W.heightAt(p.pos.x, p.pos.z), wet = g < 0.8 && W.isWater(p.pos.x, p.pos.z); if (wet !== (p.slide === 'water')) { p.slide = wet ? 'water' : 'ground'; }
    const o = W.obstacleAt(p.pos.x, p.pos.z); if (o > g + 5 && V > 6) { p.slide = null; this._crash(p, 'building'); return; }
    const dx = V > 0.5 ? p.vel.x / V : 0, dz = V > 0.5 ? p.vel.z / V : 0, up = (W.heightAt(p.pos.x + dx * 9, p.pos.z + dz * 9) - g) / 9; if (up > 0.5 && V > 22) { p.slide = null; this._crash(p, 'terrain'); return; }
    // a couple of skips, then it settles
    const rest = (wet ? 0 : g) + (wet ? P.bellyH * 0.45 : P.bellyH * 0.85); p.hopV -= G * h; let y = p.pos.y + p.hopV * h; const down = y <= rest; if (down) { y = wet ? Math.max(rest, p.pos.y - 3 * h) : rest; if (p.hopV < -2 && V > 40) { this._emit('scrape', p, p.slide, 2.2); p.hopV *= -0.4; } else p.hopV = 0; }
    const dec = down ? (wet ? 7 + V * V * 0.0016 : 6.5 + G * up) : 1.5; V = Math.max(0, V - dec * h); p.vel.set(dx * V, p.hopV, dz * V); p.pos.x += p.vel.x * h; p.pos.z += p.vel.z * h; p.pos.y = y; p.speed = V; p.mach = V / 340; p.groundY = g; p.agl = p.pos.y - g;
    p.yawV *= Math.exp(-h * 0.5); const k = clamp(V / 40, 0, 1), hd = p.heading + p.yawV * k * h * 1.4, t = 1 - Math.exp(-h * 3), bob = wet ? Math.sin(this.time * 1.1) * 0.02 * (1 - k) : 0; setHPR(p.quat, hd, p.pitch + ((down ? 0.03 : 0.06) + (wet ? 0 : Math.atan(up)) + bob - p.pitch) * t, p.roll + (bob * 1.5 - p.roll) * t); derive(p);
    p.scr = (p.scr || 0) - h; if (down && V > 3 && p.scr <= 0) { p.scr = 0.05; this._emit('scrape', p, p.slide, V / 60); }
    if (V < 1.5) { p.vel.set(0, 0, 0); p.restT += h; if (wet) p.pos.y -= Math.min(p.restT, 6) * 0.03 * h; if (p.restT > 1.6 && !p.lost) { p.lost = true; p.alive = false; p.speed = 0; this._playerDown(p.slide === 'water' ? 'ditched' : 'belly'); } }
  }

  // ---------------------------------------------------------------- space
  _autoSay(t, id) { this._emit('message', t); if (id) this._emit('space', id); }
  /** Next autopilot mode that makes sense from here. */
  _autoNext() {
    const q = this.player, up = q.pos.y > 60000, ok = { off: 1, orbit: q.fuel > 0 && !(q.orb.pe > 150000), pro: up, retro: up, home: up }; if (q.onGround) { this.setAuto(q.auto === 'orbit' ? 'off' : 'orbit'); return; }
    let i = AUTO.indexOf(q.auto); do i = (i + 1) % AUTO.length; while (!ok[AUTO[i]]); this.setAuto(AUTO[i]);
  }
  setAuto(m) { const q = this.player; q.auto = m; q.homeT = 0; q.done = q.burning = q.glide = false; q.sk = 1; q.bank = q.roll; q.side = 0; q.range = 1e9; q.wait = 0; this._emit('message', AUTO_NAME[m]); }
  /** Highest time speed-up allowed just now, and why not more. */
  _warpMax() {
    const q = this.player; this._why = ''; const no = (t) => { this._why = t; return 1; };
    if (!q.alive || q.slide || q.onGround) return no('Time speeds up once you are flying');
    if (this.battle && this.battle.active) return no('No speeding up time in a fight');
    if (this.mode === 'coop') return no('Time stays normal with two players'); if (this.kids || this.mode === 'dogfight' || (this.mission && this.mission.result !== 'success')) return no('No speeding up time in a fight');
    if (q.P.space && q.pos.y > 105000) { const w = q.burning || q.wait > 0 && q.wait < 40; return w || q.burn > 0 || q.throttle > 0.9 && q.fuel > 0 ? 4 : q.wait > 0 && q.wait < 500 ? 10 : 100; }
    if (this.incoming.length) return no('Missile: time back to normal');
    for (const p of this.planes) if (p.hostile && p.alive && !p.drone && p.pos.distanceToSquared(q.pos) < 4e8) return no('Enemy near: time back to normal');
    if (q.auto && q.auto !== 'off') return q.pos.y > 11000 ? 10 : q.auto === 'home' && q.agl > 2500 ? 4 : no(q.auto === 'home' ? 'Nearly home' : 'Climb first');
    if (q.heat > 0.05) return 4;
    if (q.wet) return no('No speeding up time under water'); if (q.float) return no('Take off first');
    if (q.agl < 250) return no('Too low to speed up time');
    if (q.gearDown && q.P.afterburner) return no('Gear is down');
    // five real seconds of clear air ahead
    const T = 5 * Math.max(2, this.warp), v = q.vel, W = this.world; for (let i = 1; i <= 12; i++) { const t = T * i / 12, y = q.pos.y + Math.min(v.y, 0) * t; if (y < 20000 && y < W.heightAt(q.pos.x + v.x * t, q.pos.z + v.z * t) + 120) return no(this.warp > 1 ? 'Terrain ahead: time back to normal' : 'Terrain ahead'); }
    return 10;
  }
  _warpNext(d = 1) {
    const W = [1, 2, 4, 10, 30, 100], m = this._warpMax(); let i = W.indexOf(this.warp) + d; if (d > 0 && m <= 1) { this._emit('message', this._why); return; }
    if (i >= W.length || W[i] > m) i = d > 0 ? 0 : W.length - 1; if (i < 0) i = 0; this.warp = W[i]; const q = this.player; this._wr = q.roll; this._wp = Math.asin(clamp(q.vel.y / Math.max(1, q.speed), -1, 1)); this._emit('message', this.warp > 1 ? 'Time x' + this.warp : 'Normal time');
  }
  /** Stick while time is sped up: it asks for a gentle bank or climb, which builds slowly; let go and the aircraft levels itself. */
  _calm(q, h, pitch, roll) {
    const o = this._cs || (this._cs = { p: 0, r: 0 }), k = h / this.warp, V = Math.max(40, q.speed), fp = Math.asin(clamp(q.vel.y / V, -1, 1));
    const to = (a, b, d) => a + clamp(b - a, -d, d); this._wr = to(this._wr, roll * 0.6, k * 0.35); this._wp = to(this._wp, pitch * (q.P.prop ? 0.12 : 0.25), k * 0.12);
    o.r = clamp((this._wr - q.roll) * 1.5, -0.6, 0.6); o.p = clamp((this._wp - fp) * 3 + (1 / Math.max(0.5, Math.cos(q.roll)) - 1) * 0.12, -0.5, 0.6); return o;
  }
  /** Once a frame for space aircraft: heating, and what the camera needs to know about coordinate jumps. */
  _space(dt, c) {
    const q = this.player;
    if (q.auto !== 'off') c.throttle = q.throttle;
    if (q.heat > 1) { q.health -= (q.heat - 1) * dt * 0.12; this._emit('hot', q.heat); if (q.health <= 0) { this._damage(q, 1, q.pos.x, q.pos.y, q.pos.z, null); if (this._cb) this._emit('playerDown', 'It came down too steeply and burned up.'); return; } }
    if (q.jumped) { q.jumped = false; if (this.orbital && q.jump.psi) this.orbital.turn(-q.jump.psi); this._emit('rebase', q.jump); }
    if (!q.wasSpace && q.pos.y > SPACE) { q.wasSpace = true; this._emit('message', 'You are in space'); this._emit('space', 'karman'); } else if (q.pos.y < 60000) q.wasSpace = false;
  }

  _stepPlayer(h, c) {
    const q = this.player, P = q.P; if (this.battle && this.battle.active) { this.battle.step(h, c); return; }
    let pitch = clamp(c.pitch || 0, -1, 1), roll = clamp(c.roll || 0, -1, 1), yaw = clamp(c.yaw || 0, -1, 1), brake = !!c.brake;
    if (q.P.space && q.auto !== 'off' && !q.onGround) {
      const hold = q.auto === 'pro' || q.auto === 'retro', lim = hold && P.orbiter ? 0.15 : 0.35; if (Math.abs(pitch) > lim || Math.abs(roll) > lim || hold && P.orbiter && Math.abs(yaw) > lim) { this.setAuto('off'); c.throttle = q.throttle; }
      else { pitch = roll = yaw = 0; if (q.auto !== 'orbit' && q.auto !== 'home') q.throttle = c.boost ? 1 : clamp(c.throttle ?? q.throttle, 0, 1); autopilot(q, h, this._say || (this._say = (t, id) => this._autoSay(t, id))); if (q.auto === 'off' || q.auto === 'pro') { c.throttle = q.throttle; c.boost = false; } }
    } else if (q.P.space && q.auto === 'orbit') { q.throttle = 1; pitch = q.speed > P.vRot + 4 ? 0.45 : 0; roll = 0; brake = false; }        // take-off run
    else q.throttle = c.boost ? 1 : clamp(c.throttle ?? q.throttle, 0, 1);
    if (this.mission && this.mission.locked) { q.throttle = Math.min(q.throttle, 0.05); brake = true; }
    if (q.slide) { this._stepSlide(q, h); return; }
    if (this.coop) { if (this.coop.away) { if (!q.onGround) { this.coop.hold(q, h); return; } q.throttle = 0; brake = true; } else this.coop.ctr = null; }
    if (this.warp > 1) this._cT = 1.5; else if (this._cT > 0) this._cT -= h;   // speeding down again with the stick held over must not snap the aircraft round
    if ((this.warp > 1 || this._cT > 0 && pitch < 0.2) && !q.onGround && !(q.auto && q.auto !== 'off')) { if (q.P.space && q.grip < 0.5) { pitch /= this.warp; roll /= this.warp; yaw = 0; } else { const o = this._calm(q, h, pitch, roll); pitch = o.p; roll = o.r; yaw = 0; } }
    if (this.kids && !q.onGround) { const k = this._kidFly(q, pitch, roll); pitch = k.p; roll = k.r; yaw = 0; }
    const air = P.diver && !q.onGround && !q.float && !q.skim && q.throttle < 0.12 && q.speed > 50;      // the Puffin's air brakes open by themselves with the throttle closed, and fold well before it stalls
    q.brake += ((brake || air ? 1 : 0) - q.brake) * Math.min(1, h * 5);
    if (!P.afterburner && !q.onGround) q.brake = 0;
    // gear and flaps
    if (P.afterburner && !q.onGround) {
      const auto = q.gearDown ? !(q.agl > 12 && (q.vel.y > 3 || q.speed > 130)) : q.agl < 160 && q.speed < 105 && q.vel.y < -0.5;
      if (q.gearMan !== null && q.gearMan === auto) q.gearMan = null;
      if (q.speed > 210) q.gearMan = null;
      q.gearDown = q.gearMan === null ? auto : q.gearMan;
      if (P.diver && this.sea && (q.wet || q.agl < 200 && this.world.isWater(q.pos.x, q.pos.z))) { q.gearDown = false; q.gearMan = null; }     // no wheels out over water
    }
    q.gear = clamp(q.gear + (q.gearDown ? h : -h) / 2.4, 0, 1);
    const fAuto = P.afterburner ? (q.onGround ? 0.5 : q.speed < 120 && (q.gearDown || q.speed < 85) ? (q.vel.y < 0 && q.gearDown ? 1 : 0.5) : 0) : 0;
    let fT = q.flapMan === null ? fAuto : q.flapMan; if (P.afterburner && q.speed > 150) { q.flapMan = null; fT = 0; }
    q.flaps += clamp(fT - q.flaps, -h * 0.5, h * 0.5);

    if (q.onGround) {
      const cause = stepGround(q, h, this.world, pitch, roll, yaw, brake || (this.mission && this.mission.locked));
      if (cause === 'water' && P.diver && this.sea) { q.onGround = false; this._float(q); return; }
      if (cause) { const V = Math.hypot(q.vel.x, q.vel.z); if (V < 125 && cause === 'water' || V < 45) this._belly(q, cause === 'water' ? 'water' : 'ground', 1); else this._crash(q, cause); return; }
      q.groundY = this.world.heightAt(q.pos.x, q.pos.z);
      if (q.speed > 8 && this.world.obstacleAt(q.pos.x, q.pos.z) > q.groundY + 4 + P.gearH) this._crash(q, 'building');
      return;
    }
    if (q.wet) { this._swim(q, h, pitch, roll, yaw); return; }
    if (q.skim) { this._skim(q, h, pitch, roll); return; }
    if (q.float) { this._afloat(q, h, pitch, roll, yaw, brake); return; }
    if (P.diver && this.sea && q.agl < 45 && q.throttle < 0.4 && q.speed < SAFE.speed + 2 && pitch < 0.1 && this.world.isWater(q.pos.x, q.pos.z)) { q.holdG = -clamp(q.agl * 0.20, 1.2, 6.5) / Math.max(q.speed, 30) + Math.min(pitch, 0) * 0.045; pitch = 0; q.relP = Math.max(q.relP, 0.4); }     // slow, low and throttled back: it glides down and rounds out onto the water by itself
    q.airT += h;
    stepPilot(q, h, pitch, roll, yaw);
    this._terrain(q, h, true);
  }

  /** Into the water at any speed and angle, and it simply swims on. */
  /** First contact with the sea. A gentle landing leaves it afloat. Otherwise: realistic mode breaks it up; easy mode ploughs in if flat and fast, or dives straight in. */
  _touchSea(q) {
    const V = q.speed, a = Math.asin(clamp(-q.vel.y / Math.max(V, 1), -1, 1)), tilt = Math.abs(q.roll); q.inV = V; q.inA = a;
    if (V < SAFE.speed && -q.vel.y < SAFE.sink && tilt < SAFE.roll && q.pitch > SAFE.pitch && (this.real || q.stick.p > -0.3)) { this._float(q); return; }
    if (this.real) { this._breakUp(q, V > SAFE.speed ? 'speed' : tilt >= SAFE.roll ? 'tilt' : 'sink'); return; }
    if (a > 0.32 || V < 48 || tilt > 1) { this._dive(q); return; }
    q.skim = 1e-3; q.skV = q.vel.y * 0.25; q.sink = 0; q.gear = 0; q.gearDown = false; q.brake = 0; this._emit('skim', q, V);
  }
  /** Down on the water, or up from below it: from here on it is a boat until it has the speed to fly. */
  _float(q, up = 0) {
    q.wet = false; q.skim = q.sink = 0; q.float = 1e-3; q.unport = up ? 0.9 : 0; q.skV = up ? clamp(up, 1.2, 10) : Math.max(q.vel.y * 0.5, -2.5); q.medT = this.time; q.gear = 0; q.gearMan = null; q.gearDown = false; q.groundT = 0; if (!up) q.pos.y = Math.max(q.pos.y, 0.5); this._emit('splash', q.pos, clamp(q.speed / 45, 0.4, 1.4), up ? 'out' : 'touch');
  }
  _afloat(q, h, pitch, roll, yaw, brake) {
    if (stepFloat(q, h, pitch, roll, yaw, brake, !this.real, (x, z) => this.world.isWater(x, z))) { q.float = 0; q.pos.y = Math.max(q.pos.y, 1.25); q.vel.y = 1.6; q.airT = 0; q.relP = q.relR = 0; q.holdG = 0.06; q.groundT = 0; q.agl = q.pos.y; derive(q); this._emit('liftoff', q); return; }
    // stick forward: down it goes, if it is slow enough
    const lim = this.real ? 26 : 48; if (pitch < -0.45 && !(q.unport > 0)) { if (q.speed < lim) q.sink += h; else if (this.time > (this._hintT || 0)) { this._hintT = this.time + 6; this._emit('message', 'Slow down to dive'); } } else q.sink = Math.max(0, q.sink - h * 2);
    if (q.sink > 0) { const s = Math.min(q.sink / 0.55, 1); setHPR(q.quat, q.heading, q.pitch + (-0.34 - q.pitch) * Math.min(1, h * 5), q.roll); q.pos.y -= s * 2.6 * h; q.vel.y = -2; derive(q); if (s >= 1) { q.inV = Math.max(q.speed, 14); q.inA = 0.3; q.vel.y = -5; q.pos.y = Math.min(q.pos.y, -0.6); derive(q); this._dive(q); } }
  }
  /** Too fast, too steep or a wing down: water is as hard as concrete at that speed. */
  _breakUp(q, why) {
    const V = Math.round(q.speed * 3.6 / 10) * 10; q.alive = false; q.wreck = false; q.health = 0; q.throttle = q.ab = 0; this._emit('breakup', q); q.vel.set(0, 0, 0); q.speed = 0;
    this._playerDown(BROKE[why](V));
  }
  _skim(q, h, pitch, roll) {
    q.skim += h; const W = this.world; q.ab = 0; q.spool += (q.throttle - q.spool) * Math.min(1, h * 2); q.stall = 0; q.airT += h;
    let V = Math.hypot(q.vel.x, q.vel.z); V = Math.max(20, V - (7 + 0.0021 * V * V) * h);                       // planing drag grows with the square of speed
    if (pitch > 0.4 && V > 44 && q.skim > 0.2 && !q.sink) { q.skim = 0; q.vel.y = 7; q.pos.y = 1.3; q.groundT = 0; q.agl = 1.3; derive(q); this._emit('skimEnd', q, true); return; }     // pull up: it skips off again
    if (!q.sink && (pitch < -0.3 || V < 50 || q.skim > 1.25)) q.sink = 1e-3; if (q.sink) q.sink += h;
    const s = clamp(q.sink / 0.42, 0, 1), rest = (0.42 + Math.sin(q.skim * 11) * 0.16 * clamp(V / 90, 0, 1)) * (1 - s) - 1.15 * s * s; q.skV += ((rest - q.pos.y) * 70 - q.skV * 11) * h; q.pos.y += q.skV * h;
    const hd = q.heading + roll * 0.4 * h, k = 1 - Math.exp(-h * 5), pt = q.pitch + (0.075 * (1 - s) - 0.30 * s - q.pitch) * k; q.vel.set(Math.sin(hd) * V, q.skV, -Math.cos(hd) * V); q.pos.x += q.vel.x * h; q.pos.z += q.vel.z * h; setHPR(q.quat, hd, pt, q.roll + (roll * 0.18 - q.roll) * k); derive(q);
    q.surf.ail = roll; q.groundY = 0; q.agl = Math.max(0, q.pos.y); q.g += (1 - q.g) * k; q.aoa = q.slip = 0; if (s >= 1 || !W.isWater(q.pos.x + q.vel.x * 0.3, q.pos.z + q.vel.z * 0.3)) { this._emit('skimEnd', q, false); q.inV = V; q.inA = 0.3; this._dive(q); }
  }
  _dive(q) { q.wet = true; q.skim = q.float = q.sink = 0; q.medT = this.time; q.gear = 0; q.gearMan = null; q.brake = 0; q.holdG = q.holdR = 0; this._emit('splash', q.pos, clamp(q.speed / 70, 0.7, 2.2), 'in'); this._hintT = this.time + 6; }
  _swim(q, h, pitch, roll, yaw) {
    const B = this.world.sea, x0 = q.pos.x, z0 = q.pos.z; stepSwim(q, h, pitch, roll, yaw, B);
    if (B.bedAt(q.pos.x, q.pos.z) > TOP - 2) {             // too shallow to swim: slide along the beach, and off it
      const e = 14, nx = B.bedAt(x0 - e, z0) - B.bedAt(x0 + e, z0), nz = B.bedAt(x0, z0 - e) - B.bedAt(x0, z0 + e), l = Math.hypot(nx, nz) || 1, v = q.vel, d = (v.x * nx + v.z * nz) / l, k = d < 6 ? 6 - d : 0;
      v.x += nx / l * k; v.z += nz / l * k; q.pos.x = x0 + v.x * h; q.pos.z = z0 + v.z * h; const w = Math.atan2(nx, -nz) - q.heading, t = Math.atan2(Math.sin(w), Math.cos(w)); if (Math.abs(t) > 1.2) setHPR(q.quat, q.heading + Math.sign(t) * h * 1.1, q.pitch, q.roll); derive(q);
    }
    const n = B.push(q.pos, 1.9, this._pn || (this._pn = { x: 0, y: 0, z: 0 }));
    if (n) { const v = q.vel, d = v.x * n.x + v.y * n.y + v.z * n.z; if (d < 0) { v.x -= n.x * d * 1.15; v.y -= n.y * d * 1.15; v.z -= n.z * d * 1.15; if (d < -7 && this.time > (this._bumpT || 0)) { this._bumpT = this.time + 0.5; this._emit('bump', q.pos, clamp(-d / 30, 0.2, 1)); } } derive(q); }
    q.groundY = B.bedAt(q.pos.x, q.pos.z); q.agl = q.pos.y - q.groundY;
    if (q.pos.y > TOP) {                                   // nose up through the surface: it pops out, loses its speed and floats
      const land = this.world.heightAt(q.pos.x, q.pos.z) >= 0.6; if (!land && (q.vel.y > 3.5 && q.pitch > 0.1 || pitch > 0.25 && q.speed > 3)) { if (q.speed < 12 || q.pos.y > -0.7) this._float(q, Math.max(q.vel.y * 0.3, 1.2)); return; }
      q.pos.y = TOP; if (q.vel.y > 0) q.vel.y = 0; if (q.pitch > 0) setHPR(q.quat, q.heading, q.pitch * Math.exp(-h * 5), q.roll); derive(q);
    }
  }

  /** Kids' mode: the stick only suggests. Banks gently, levels itself, keeps a safe height and an easy speed. */
  _kidFly(q, pitch, roll) {
    const o = this._kid || (this._kid = { p: 0, r: 0 }), V = Math.max(60, q.speed), W = this.world; let g = q.pos.y - q.agl;
    for (let i = 1; i < 7; i++) { const d = V * i * 1.1; g = Math.max(g, W.obstacleAt(q.pos.x + q.vel.x / V * d, q.pos.z + q.vel.z / V * d) - (i > 3 ? 40 : 0)); }
    const h = q.pos.y - g, want = clamp(pitch * 0.4 + clamp((125 - h) / 260, -0.12, 0.6) * (pitch < 0 && h > 105 ? 0.2 : 1), h < 95 ? 0.08 : -0.3, h > 900 ? 0 : 0.45), fp = Math.asin(clamp(q.vel.y / V, -1, 1));
    o.r = clamp((roll * 0.95 - q.roll) * 2.2, -1, 1); o.p = clamp((want - fp) * 2.4 + (1 / Math.max(0.5, Math.cos(q.roll)) - 1) * 0.3 + (Math.abs(roll) > 0.1 ? 0.16 : 0), -0.5, 1);
    q.throttle = clamp((108 - q.speed) / 25 + 0.4, 0.1, 1); return o;
  }

  /** Ground / water / building contact while airborne. */
  _terrain(p, h, pilot) {
    p.groundT -= h;
    if (p.groundT <= 0 || p.agl < 60) {
      p.groundY = this.world.heightAt(p.pos.x, p.pos.z);
      p.groundT = p.agl > 400 ? 0.1 : 0;
    }
    p.agl = p.pos.y - p.groundY;
    if (p.agl > 420) return;
    const P = p.P;
    if (p.agl > 6) { // buildings and bridges
      const o = this.world.obstacleAt(p.pos.x, p.pos.z);
      if (o > p.groundY + 6 && p.pos.y - P.bellyH < o) { this._crash(p, 'building'); }
      return;
    }
    const legs = p.gear > 0.3 ? P.gearH : P.bellyH;
    if (p.agl > legs) return;
    if (this.world.isWater(p.pos.x, p.pos.z) && p.groundY < 0.8) { if (pilot && p.P.diver && this.sea) { this._touchSea(p); return; } if (pilot && !this.kids && this._canBelly(p, -p.vel.y)) this._belly(p, 'water', -p.vel.y); else this._crash(p, 'water'); return; }
    if (!pilot) { this._crash(p, 'terrain'); return; }
    const V = Math.max(1, Math.hypot(p.vel.x, p.vel.z)), fx = p.vel.x / V, fz = p.vel.z / V, d = 6;
    const sF = (this.world.heightAt(p.pos.x + fx * d, p.pos.z + fz * d) - this.world.heightAt(p.pos.x - fx * d, p.pos.z - fz * d)) / (2 * d);
    const sink = sF * V - p.vel.y;
    if (sink < 0) return;
    if (p.gear <= 0.3 || sink > P.sinkMax || Math.abs(p.roll) > 0.6 || p.pitch < -0.2 || p.pitch > 0.42 || Math.abs(sF) > 0.25 || Math.abs(p.slip) > 0.6) { if (!this.kids && this._canBelly(p, sink, sF)) this._belly(p, 'ground', sink); else this._crash(p, 'terrain'); return; }
    p.onGround = true; p.gSl = Math.atan(sF); p.gp = clamp(p.pitch - p.gSl, 0, 0.3); p.gRoll = p.roll; p.pos.y = p.groundY + P.gearH; p.wr = 0;
    if (p.airT > 1) this._emit('touchdown', sink * 196.85);
  }

  _stepAi(p, h) {
    if (p.remote) { this.coop.step(p, h); return; }
    const a = p.ai, bear = p.kind === 'bear';
    a.think -= h;
    if (a.think <= 0) {
      const dt = p.civil ? 0.3 : bear ? 0.25 : 0.1; a.think += dt; if (a.think < 0) a.think = dt;
      if (p.civil || p.drone) thinkCivil(this, p);
      else if (this.mission && this.mission.think(p, dt)) { /* mission script flew it */ }
      else thinkFighter(this, p, dt);
      lookAhead(this.world, p, p.civil || p.drone ? 200 : bear ? 500 : 200);
    }
    if ((p.civil || p.drone) && this.player.pos.y < 15000 && p.pos.distanceToSquared(this.player.pos) > 16000 * 16000) {
      const b = this.player.heading + (Math.random() - 0.5) * 2, r = 6000, x = this.player.pos.x + Math.sin(b) * r, z = this.player.pos.z - Math.cos(b) * r;
      p.pos.set(x, Math.max(this._maxGround(x, z, 1500) + 400, 600), z); p.groundT = 0; a.wT = 0;
    }
    const S = p.team === 1 ? this.skill : p.skillRef;
    flyAi(p, h, a.g, p.civil || p.drone ? 0.5 : bear ? p.P.pMax : S.roll);
    if (!p.civil && !bear && !p.drone) gunAi(this, p, h);
    this._terrain(p, h, false);
  }

  _stepWreck(p, h) {
    p.wreckT += h; const v = p.vel, k = 1 - 0.12 * h;
    v.x *= k; v.z *= k; v.y = v.y * k - G * h;
    p.pos.x += v.x * h; p.pos.y += v.y * h; p.pos.z += v.z * h;
    rotate(p.quat, 0.5 * h, 0.2 * h, -2.6 * h * p.ai.side); derive(p);
    const g = this.world.obstacleAt(p.pos.x, p.pos.z); p.agl = p.pos.y - g;
    if (p.agl < 1) {
      p.wreck = false; p.pos.y = g + 1; p.vel.set(0, 0, 0); p.speed = 0;
      this._emit('explode', this._v(p.pos.x, g + 1, p.pos.z), 1.3, this.world.isWater(p.pos.x, p.pos.z) ? 'water' : 'ground');
    } else if (p.wreckT > 25) p.wreck = false;
  }

  // ---------------------------------------------------------------- damage
  _crash(p, cause) {
    if (!p.alive) return;
    if (this.kids && p === this.player) { p.pos.y = this.world.obstacleAt(p.pos.x, p.pos.z) + 45; p.vel.y = Math.max(p.vel.y, 12); p.onGround = false; return; }   // boing
    p.alive = false; p.wreck = false; p.health = 0; p.firing = false; p.throttle = 0; p.ab = 0;
    this._emit('explode', this._v(p.pos.x, Math.max(p.pos.y, p.groundY), p.pos.z), 1.5, cause === 'water' ? 'water' : 'ground');
    p.vel.set(0, 0, 0); p.speed = 0;
    if (p === this.player) this._playerDown(cause);
    else { this.stats.terrain++; this._killed(p, this.time - p.lastHit < 12); }
  }
  _playerDown(cause) {
    this.lock = 0; if (this.mission) this.mission.playerDown(cause); if (this.coop) this.coop.down(cause);
    this._emit('playerDown', cause);
  }
  _killed(p, byPlayer) {
    if (this.coop) { this.coop.killed(p); return; }
    if (p.team === 1 && byPlayer) { this.kills++; this.score += (p.kind === 'bear' ? 250 : 100) * (this.difficulty === 'ace' ? 2 : this.difficulty === 'easy' ? 1 : 1.5); }
    this._emit('kill', p, byPlayer);
    if (this.mission) this.mission.onKill(p, byPlayer);
  }
  _damage(p, amt, x, y, z, owner) {
    if (!p.alive || p.slide) return;
    if (this.coop) { if (p.remote) { this.coop.hit(p, amt, owner); this._emit('hit', p, this._v(x, y, z), owner === this.player); return; } if (p === this.player && this.coop.shield()) return; }
    const by = owner === this.player; p.health -= amt; if (by) p.lastHit = this.time;
    this._emit('hit', p, this._v(x, y, z), by);
    if (by && this.mission) this.mission.onAttack(p);
    if (p.health > 0) return;
    p.health = 0; p.alive = false; p.wreck = true; p.wreckT = 0; p.firing = false; p.ab = 0; p.throttle = 0;
    this._emit('explode', this._v(p.pos.x, p.pos.y, p.pos.z), p.kind === 'bear' ? 2.2 : 1.2, 'air');
    if (p === this.player) this._playerDown('shot'); else { this.stats.shotDown++; this._killed(p, by || this.time - p.lastHit < 6); }
  }
  _collide() {
    const q = this.player; if (!q.alive || q.onGround || q.slide) return;
    for (const p of this.planes) {
      if (p === q || !p.alive || p.wing) continue;
      const r = p.kind === 'bear' ? 20 : 8;
      if (p.pos.distanceToSquared(q.pos) < r * r) { this._damage(p, 2, p.pos.x, p.pos.y, p.pos.z, q); this._damage(q, this.difficulty === 'easy' ? 0.5 : 2, q.pos.x, q.pos.y, q.pos.z, p); }
    }
  }

  // ---------------------------------------------------------------- guns
  _lead(p, t, a) { const r = leadPoint(p, t, BULLET_SPEED, this._lp); a.wx = this._lp.x; a.wy = this._lp.y; a.wz = this._lp.z; return r; }

  _playerGun(h, c) {
    const q = this.player; q.firing = false;
    if (this.kids) { this._kidT = (this._kidT || 0) - h; if (c.fire && this._kidT <= 0) { this._kidT = 0.7; q.stores.truck = 9; this._sync(q); this._shoot(q); } return; }
    if (!q.P.gunRate || !c.fire || q.onGround || q.ammo <= 0 || (this.mission && this.mission.locked) || this.coop?.holdFire) return;
    q.firing = true;
    // slight aim assist: any enemy whose lead point is inside a small cone bends the rounds to it
    let best = null, bc = Math.cos(this.skill.assist);
    for (const p of this.planes) {
      if (p.team !== 1 || !p.alive || !p.hostile) continue;
      const t = leadPoint(q, p, BULLET_SPEED, this._lp); if (t < 0 || t > 1.7) continue;
      const x = this._lp.x - q.pos.x, y = this._lp.y - q.pos.y, z = this._lp.z - q.pos.z, l = Math.sqrt(x * x + y * y + z * z), k = (x * q.ax[6] + y * q.ax[7] + z * q.ax[8]) / l;
      if (k > bc) { bc = k; best = p; }
    }
    this._gun(q, h, best, 0, 0);
  }
  /** Fire for h seconds. With `t`, rounds are aimed at its lead point offset by ex/ey radians, else along the nose. */
  _gun(p, h, t, ex, ey) {
    if (p.ammo <= 0) { p.firing = false; return; }
    const ai = p !== this.player, rate = ai ? 25 : p.P.gunRate, b = this.bullets, a = p.ax;
    p.gunAcc += rate * h;
    if (p.gunAcc < 1) return;
    let dx = a[6], dy = a[7], dz = a[8];
    if (t && leadPoint(p, t, BULLET_SPEED, this._lp) > 0) {
      const x = this._lp.x - p.pos.x, y = this._lp.y - p.pos.y, z = this._lp.z - p.pos.z, l = 1 / Math.sqrt(x * x + y * y + z * z), k = ai ? 1 : 0.75;
      if ((x * dx + y * dy + z * dz) * l > 0.99) { dx += (x * l - dx) * k; dy += (y * l - dy) * k; dz += (z * l - dz) * k; }
    }
    while (p.gunAcc >= 1 && p.ammo > 0) {
      p.gunAcc -= 1; p.ammo--;
      if (b.n < MAX_BULLETS) {
        const i = b.n++, sx = ex + (Math.random() - 0.5) * 0.006, sy = ey + (Math.random() - 0.5) * 0.006, f = p.gunAcc / rate;
        const vx = p.vel.x + (dx + a[0] * sx + a[3] * sy) * BULLET_SPEED, vy = p.vel.y + (dy + a[1] * sx + a[4] * sy) * BULLET_SPEED, vz = p.vel.z + (dz + a[2] * sx + a[5] * sy) * BULLET_SPEED;
        b.x[i] = p.pos.x + a[6] * 7 + (vx - p.vel.x) * f; b.y[i] = p.pos.y + a[7] * 7 + (vy - p.vel.y) * f; b.z[i] = p.pos.z + a[8] * 7 + (vz - p.vel.z) * f;
        b.vx[i] = vx; b.vy[i] = vy; b.vz[i] = vz; b.age[i] = 0; b.team[i] = p.team; this._bOwner[i] = p;
      }
      if (this.mission && !ai) this.mission.stats.shots++;
      this._emit('fire', p);
    }
  }
  _killBullet(i) {
    const b = this.bullets, l = --b.n;
    if (i !== l) { b.x[i] = b.x[l]; b.y[i] = b.y[l]; b.z[i] = b.z[l]; b.vx[i] = b.vx[l]; b.vy[i] = b.vy[l]; b.vz[i] = b.vz[l]; b.age[i] = b.age[l]; b.team[i] = b.team[l]; this._bOwner[i] = this._bOwner[l]; }
    this._bOwner[l] = null;
  }
  _stepBullets(h) {
    const b = this.bullets, S = this.skill, w = this.world; this._bt = (this._bt || 0) + 1;
    for (let i = b.n - 1; i >= 0; i--) {
      b.age[i] += h; if (b.age[i] > BULLET_LIFE) { this._killBullet(i); continue; }
      b.vy[i] -= G * h;
      const mx = b.vx[i] * h, my = b.vy[i] * h, mz = b.vz[i] * h, x0 = b.x[i], y0 = b.y[i], z0 = b.z[i], team = b.team[i], own = this._bOwner[i];
      b.x[i] = x0 + mx; b.y[i] = y0 + my; b.z[i] = z0 + mz;
      let hit = false;
      for (let j = 0; j < this.planes.length; j++) {
        const p = this.planes[j]; if (p.team === team || !p.alive) continue;
        // swept test in the target's frame (planes have already moved this step)
        const vx = mx - p.vel.x * h, vy = my - p.vel.y * h, vz = mz - p.vel.z * h;
        const rx = x0 - (p.pos.x - p.vel.x * h), ry = y0 - (p.pos.y - p.vel.y * h), rz = z0 - (p.pos.z - p.vel.z * h);
        const t = clamp(-(rx * vx + ry * vy + rz * vz) / (vx * vx + vy * vy + vz * vz + 1e-9), 0, 1);
        const cx = rx + vx * t, cy = ry + vy * t, cz = rz + vz * t, man = this._human(p), R = man ? 6 : p.P.radius;
        if (cx * cx + cy * cy + cz * cz < R * R) {
          const dmg = man ? S.dmg : p.kind === 'bear' ? 1 / 45 : 1 / p.armor;
          if (own === this.player && this.mission) this.mission.stats.hits++;
          if (!own || !own.remote) this._damage(p, dmg, p.pos.x + cx * 0.4, p.pos.y + cy * 0.4, p.pos.z + cz * 0.4, own); hit = true; break;
        }
      }
      if (!hit && team === 0 && this.ground.items.length) { const o = this.ground.sweep(x0, y0, z0, b.x[i], b.y[i], b.z[i], 0); if (o) { this.ground.hit(o, 1 / 25, own === this.player, b.vx[i], b.vz[i]); hit = true; } }
      if (hit) { this._killBullet(i); continue; }
      if (b.y[i] < 3500 && (i + this._bt) % 3 === 0) {
        const g = w.obstacleAt(b.x[i], b.z[i]);
        if (b.y[i] < g) { this._emit('impact', this._v(b.x[i], g, b.z[i]), g < 0.8 && w.isWater(b.x[i], b.z[i]) ? 'water' : 'ground'); this._killBullet(i); }
      }
    }
  }

  // ---------------------------------------------------------------- missiles and flares
  _mayMissile(p, t) {
    if (!this._human(t)) return true;
    if (t.onGround || (this.time < 12)) return false;
    let n = 0; for (const m of this.missiles) if (m.target === t) n++;
    return n < this.skill.maxAir;
  }
  _launch(p, t, w = WEAPONS.ir) {
    const m = this._mFree.pop(); if (!m) return null;
    if (!p.stores) p.missiles--; m.w = w; m.free = m.remote = false; m.id = missileId++; m.alive = true; m.owner = p; m.target = t; m.decoy = null; m.age = 0; m.burning = true; m.ax = m.ay = m.az = 0;
    m.gMax = p === this.player ? w.g : p.team === 0 ? 24 : this.skill.missileG;
    const s = m.id & 1 ? 1 : -1, a = p.ax;
    m.pos.set(p.pos.x + a[0] * 3.5 * s - a[3], p.pos.y + a[1] * 3.5 * s - a[4], p.pos.z + a[2] * 3.5 * s - a[5]);
    m.vel.set(p.vel.x + a[6] * 25 - a[3] * 4, p.vel.y + a[7] * 25 - a[4] * 4, p.vel.z + a[8] * 25 - a[5] * 4); m.quat.copy(p.quat);
    this.missiles.push(m); if (p === this.player && this.mission) this.mission.stats.missilesFired++;
    this._emit('missile', m); return m;
  }
  _dropFlare(p) {
    if (p.flares <= 0) return; const f = this._fFree.pop() || this.flares.shift();
    p.flares--; f.alive = true; f.age = 0; f.pos.copy(p.pos); const a = p.ax, s = p.flares & 1 ? 14 : -14;
    f.vel.set(p.vel.x * 0.85 + a[0] * s - a[3] * 22, p.vel.y * 0.85 + a[1] * s - a[4] * 22, p.vel.z * 0.85 + a[2] * s - a[5] * 22);
    this.flares.push(f); this._emit('flare', f);
    const man = this._human(p); let pr = man ? this.skill.playerFlare : p.team === 0 ? 0.5 : 0.35 + 0.15 * p.ai.skill;
    if (man) pr = 1 - Math.sqrt(1 - pr); // two per press
    if (p.ab > 0.5) pr *= 0.7;
    for (const m of this.missiles) if (m.target === p && !m.remote && m.pos.distanceToSquared(p.pos) < 3500 * 3500 && Math.random() < pr * m.w.flare) { m.target = null; m.decoy = f; }
    if (this.coop) this.coop.flare(p);
  }
  _stepFlares(h) {
    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i], k = Math.exp(-0.9 * h); f.age += h;
      f.vel.x *= k; f.vel.z *= k; f.vel.y = f.vel.y * k - G * h; f.pos.addScaledVector(f.vel, h);
      if (f.age > 4.5) { f.alive = false; this.flares.splice(i, 1); this._fFree.push(f); }
    }
  }
  _stepMissiles(h) {
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i], v = m.vel; if (m.remote) { if (!this.coop || this.coop.stepMissile(m, h)) { m.alive = false; m.target = null; this.missiles.splice(i, 1); this._mFree.push(m); } continue; }
      m.age += h; const w = m.w; m.burning = m.age < w.burn;
      if (m.decoy && !m.decoy.alive) m.decoy = null;
      if (m.target && !m.target.alive) m.target = null;
      if (m.free && w.seek === 'air' && !m.target && m.age > 0.5) this._acquire(m);
      const t = m.target, T = t || m.decoy, V = Math.max(1, v.length()), ux = v.x / V, uy = v.y / V, uz = v.z / V;
      let cx = 0, cy = 0, cz = 0;
      if (!T && m.free) cy = G;                                   // no lock: hold the launch direction
      if (T && m.age > 0.3) {
        const rx = T.pos.x - m.pos.x, ry = T.pos.y - m.pos.y, rz = T.pos.z - m.pos.z, R2 = rx * rx + ry * ry + rz * rz + 1, R = Math.sqrt(R2);
        const cosL = (rx * ux + ry * uy + rz * uz) / R;
        if (cosL < (w.seek === 'ground' ? -0.2 : 0.42) && m.age > 0.7) { m.target = null; m.decoy = null; }
        else {
          const wx = T.vel.x - v.x, wy = T.vel.y - v.y, wz = T.vel.z - v.z;
          const ox = (ry * wz - rz * wy) / R2, oy = (rz * wx - rx * wz) / R2, oz = (rx * wy - ry * wx) / R2;
          cx = 4 * (wy * oz - wz * oy); cy = 4 * (wz * ox - wx * oz) + G; cz = 4 * (wx * oy - wy * ox);
          // slow after launch: PN alone is lazy, so also pull the nose to the target
          const k = Math.max(0, 1.5 - m.age) * 60; cx += (rx / R - ux * cosL) * k; cy += (ry / R - uy * cosL) * k; cz += (rz / R - uz * cosL) * k;
          const d = cx * ux + cy * uy + cz * uz; cx -= ux * d; cy -= uy * d; cz -= uz * d;
          const lim = m.gMax * G * clamp(V / 420, 0.25, 1), c = Math.sqrt(cx * cx + cy * cy + cz * cz);
          if (c > lim) { const s = lim / c; cx *= s; cy *= s; cz *= s; }
          // a hard beaming turn can break the seeker's hold
          if (t && t.P && t.g > (t.P.gMax > 5 ? 5 : 9) && R < 2600) {
            const asp = Math.abs(rx * t.ax[6] + ry * t.ax[7] + rz * t.ax[8]) / R;
            if (asp < 0.45 && Math.random() < h * (this._human(t) ? 0.55 : w === WEAPONS.radar ? 0.05 : 0.12)) m.target = null;
          }
        }
      }
      const kl = 1 - Math.exp(-h / 0.1); m.ax += (cx - m.ax) * kl; m.ay += (cy - m.ay) * kl; m.az += (cz - m.az) * kl;
      const acc = (m.burning ? w.acc : 0) - 9e-5 * V * V * airDensity(m.pos.y) / 1.225 - (m.ax * m.ax + m.ay * m.ay + m.az * m.az) * 0.00035;
      const x0 = m.pos.x, y0 = m.pos.y, z0 = m.pos.z;
      v.x += (ux * acc + m.ax) * h; v.y += (uy * acc + m.ay - G) * h; v.z += (uz * acc + m.az) * h;
      m.pos.x += v.x * h; m.pos.y += v.y * h; m.pos.z += v.z * h;
      aimQuat(m.quat, v);
      // proximity fuze, swept in each enemy's frame
      let boom = false;
      if (m.age > 0.45) for (const p of this.planes) {
        if (!p.alive || p.team === m.owner.team || p.civil || !p.hostile && p !== t && p.team === 1) continue;
        const vx = m.pos.x - x0 - p.vel.x * h, vy = m.pos.y - y0 - p.vel.y * h, vz = m.pos.z - z0 - p.vel.z * h;
        const rx = x0 - p.pos.x + p.vel.x * h, ry = y0 - p.pos.y + p.vel.y * h, rz = z0 - p.pos.z + p.vel.z * h;
        const s = clamp(-(rx * vx + ry * vy + rz * vz) / (vx * vx + vy * vy + vz * vz + 1e-9), 0, 1), man = this._human(p), R = man ? 10 : p.kind === 'bear' ? 24 : w.fuze;
        const dx = rx + vx * s, dy = ry + vy * s, dz = rz + vz * s;
        if (dx * dx + dy * dy + dz * dz < R * R && (s < 1 || dx * dx + dy * dy + dz * dz < 9)) {
          const x = p.pos.x + dx, y = p.pos.y + dy, z = p.pos.z + dz; boom = true;
          this._emit('explode', this._v(x, y, z), w.boom, 'air');
          this._damage(p, man ? this.skill.mDmg : p.kind === 'bear' ? w.bear : p.team === 0 ? 0.5 : w.air, x, y, z, m.owner); break;
        }
      }
      if (!boom && m.owner.team === 0 && this.ground.items.length && m.age > 0.3 && this.ground.sweep(x0, y0, z0, m.pos.x, m.pos.y, m.pos.z, 3)) { boom = true; this._emit('explode', this._v(m.pos.x, m.pos.y, m.pos.z), w.boom, 'ground'); this.ground.blast(m.pos.x, m.pos.y, m.pos.z, w.blast, w.seek ? 1.5 : 0.4, m.owner === this.player, v.x, v.z); }
      if (!boom && m.pos.y < 3500) {
        const g = this.world.obstacleAt(m.pos.x, m.pos.z);
        if (m.pos.y < g) { boom = true; this._emit('explode', this._v(m.pos.x, g, m.pos.z), w.boom, g < 0.8 && this.world.isWater(m.pos.x, m.pos.z) ? 'water' : 'ground'); if (m.owner.team === 0) this.ground.blast(m.pos.x, g, m.pos.z, w.blast, w.seek ? 1.5 : 0.4, m.owner === this.player, v.x, v.z); }
      }
      if (!boom && (m.age > w.life || (m.age > 5 && !m.target && !m.decoy && V < w.vmin))) { boom = true; this._emit('explode', this._v(m.pos.x, m.pos.y, m.pos.z), 0.4, 'air'); }
      if (boom) { if (this.coop) this.coop.boom(m); m.alive = false; m.target = null; m.decoy = null; this.missiles.splice(i, 1); this._mFree.push(m); }
    }
    const inc = this.incoming; inc.length = 0;
    for (let i = 0; i < this.missiles.length; i++) if (this.missiles[i].target === this.player) inc.push(this.missiles[i]);
    if ((inc.length > 0) !== this._inc) { this._inc = inc.length > 0; this._emit('incoming', this._inc); }
  }

  // ---------------------------------------------------------------- targeting
  /** A missile fired without a lock takes the first hostile aircraft its seeker sees ahead. */
  _acquire(m) {
    const v = m.vel, V = v.length() || 1; let bc = 0.93;
    for (const p of this.planes) { if (!p.alive || !p.hostile || p.team === m.owner.team) continue; const x = p.pos.x - m.pos.x, y = p.pos.y - m.pos.y, z = p.pos.z - m.pos.z, R = Math.hypot(x, y, z); if (R > m.w.range * 0.8) continue; const c = (x * v.x + y * v.y + z * v.z) / (R * V); if (c > bc) { bc = c; m.target = p; } }
    if (m.target) m.free = false;
  }
  /** What the sensors show for the selected weapon: surface targets for the Maverick, otherwise aircraft. */
  _foes() {
    const l = this._fl || (this._fl = []), w = WEAPONS[this.player.wpn] || WEAPONS.ir; l.length = 0; const surf = this.kids || w.seek === 'ground' || w.seek === 'spot';
    if (surf) for (const o of this.ground.items) if (o.alive && !o.shot) l.push(o);
    if (!l.length && !this.kids) for (const p of this.planes) if (p.team === 1 && p.alive) l.push(p); return l;
  }
  _score(p) {
    const q = this.player, x = p.pos.x - q.pos.x, y = p.pos.y - q.pos.y, z = p.pos.z - q.pos.z, R = Math.sqrt(x * x + y * y + z * z) + 1;
    return Math.acos(clamp((x * q.ax[6] + y * q.ax[7] + z * q.ax[8]) / R, -1, 1)) + R / 9000 + (p.kind === 'bear' && this._anyFighter ? 2 : 0);
  }
  _cycle() {
    if (!this.player.P.missiles) return;
    let best = null, first = null; const id = this.target ? this.target.id : 0;
    for (const p of this._foes()) { if (p.id > id && (!best || p.id < best.id)) best = p; if (!first || p.id < first.id) first = p; }
    const t = best || first; if (t !== this.target) this.lock = 0; this.target = t; this._manualT = 8;
  }
  _targeting(dt) {
    const q = this.player; this._manualT -= dt;
    if (this.target && !this.target.alive) { this.target = null; this.lock = 0; this._manualT = 0; }
    if (!q.alive || !q.P.missiles) { this.target = null; this.lock = 0; }
    else {
      if (this._manualT <= 0 || !this.target) {
        let best = null, bs = 1e9; this._anyFighter = false;
        for (const p of this.planes) if (p.team === 1 && p.alive && p.hostile && p.kind === 'bandit') this._anyFighter = true;
        for (const p of this._foes()) { const s = this._score(p) - (p === this.target ? 0.35 : 0); if (s < bs) { bs = s; best = p; } }
        if (best !== this.target) { this.target = best; this.lock = 0; }
      }
      const w = WEAPONS[q.wpn] || WEAPONS.ir; if (q.stores) this._sight(q);
      const t = this.target; let ok = false;
      if (t && t.hostile && this._lockable(t, w) && q.missiles > 0 && !q.onGround && !this.coop?.holdFire) {
        const x = t.pos.x - q.pos.x, y = t.pos.y - q.pos.y, z = t.pos.z - q.pos.z, R = Math.sqrt(x * x + y * y + z * z) + 1;
        ok = R < w.range && (x * q.ax[6] + y * q.ax[7] + z * q.ax[8]) / R > (this.lock >= 1 ? w.hold : w.cone);
        if (ok) {
          this._occlT -= dt;
          if (this._occlT <= 0) { this._occlT = 0.25; this._occl = false; for (let i = 1; i < 10; i++) { const f = i / 10; if (this.world.heightAt(q.pos.x + x * f, q.pos.z + z * f) > q.pos.y + y * f) { this._occl = true; break; } } }
          ok = !this._occl;
        }
      }
      this.lock = clamp(this.lock + (ok ? dt / (this.skill.lockT * w.lockT) : -dt * 2), 0, 1);
    }
    const l = this.lock >= 1; if (l !== this._locked) { this._locked = l; this._emit('lock', l); }
  }

  /** Hand out attack slots so only a few bandits press at once, and pull stragglers back into the fight. */
  _assign(dt) {
    if (this.coop) { this.coop.assign(dt); return; }
    this._tokT -= dt; if (this._tokT > 0) return; this._tokT = 0.5;
    const q = this.player, S = this.skill; let left = S.tokens;
    let wing = null; for (const p of this.planes) { if (p.team === 0 && p !== q && p.alive && !p.civil) wing = p; if (p.team === 1) p.ai.token = p.ai.token && p.alive && q.alive && p.ai.mode !== 'extend'; if (p.ai.token) left--; }
    while (left > 0) {
      let best = null, bd = 1e18;
      for (const p of this.planes) if (p.team === 1 && p.alive && p.kind === 'bandit' && p.hostile && !p.ai.token && p.ai.mode !== 'extend') { const d = p.pos.distanceToSquared(q.pos); if (d < bd) { bd = d; best = p; } }
      if (!best || !q.alive) break; best.ai.token = true; left--;
    }
    for (const p of this.planes) {
      if (p.civil || p.drone || p === q || !p.alive || p.kind === 'bear') continue;
      const a = p.ai;
      if (p.team === 1) {
        a.target = a.token || !wing ? (q.alive ? q : wing) : wing;
        if (this.mode === 'dogfight' && q.alive) { a.far = p.pos.distanceToSquared(q.pos) > 13000 * 13000 ? a.far + 0.5 : 0; if (a.far > 6) { this._placeFighter(p, q.heading + (Math.random() - 0.5) * 1.4, 7000); } }
      } else {
        let bt = null, bd = 1e18; for (const e of this.planes) if (e.team === 1 && e.alive && e.hostile) { const d = e.pos.distanceToSquared(p.pos) * (e === this.target ? 2 : 1); if (d < bd) { bd = d; bt = e; } }
        a.target = bt;
      }
    }
  }

  /** No reloading in the air: stores come back on the ground, or between dogfight waves. */
  _rearm(dt) {
    const q = this.player; if (!q.alive || !q.P.missiles) return;
    if (this.kids) { if (q.ammo <= 0) q.ammo = q.P.ammo; return; }             // small children never run dry
    this._gndT = q.onGround && q.speed < 25 ? this._gndT + dt : 0; if (!(this._gndT > 2)) return; this._gndT = 0;
    if (q.ammo < q.P.ammo || q.flares < q.P.flares || q.stores && (this.coop ? this.coop.arms : ORDER).some((k) => q.stores[k] < WEAPONS[k].n)) { this._refill(q); this._emit('message', 'Rearmed'); }
  }

  _waves(dt) {
    if (this.coop) { this.coop.waves(dt); return; }
    if (this.mode !== 'dogfight' || !this.player.alive) return;
    if (this._waveT >= 0) { if (this.player.onGround || this.player.agl < 100) { this._waveT = Math.max(this._waveT, 2); return; } this._waveT -= dt; if (this._waveT < 0) this._startWave(); return; }
    for (const p of this.planes) if (p.team === 1 && p.alive) return;
    this._waveT = 5; this.score += this.wave * 50; this._refill(this.player); this._emit('message', 'Wave clear. Rearmed');
  }
}

/** Orientation with the nose (-Z) along v and up as close to world up as possible. */
function aimQuat(q, v) { setHPR(q, Math.atan2(v.x, -v.z), Math.atan2(v.y, Math.sqrt(v.x * v.x + v.z * v.z)), 0); }

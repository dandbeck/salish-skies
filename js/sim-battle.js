// Battle mode: strange ships turn up in orbit, and if you accept the fight the orbit stands still while you fly an arcade dogfight.
// No DOM, no rendering. See CONTRACT.md, "Battle in space".
//
// During a fight the ship moves in plain world coordinates: the throttle sets a speed, not a push, and letting go stops the turn.
// The orbital velocity is put away in begin() and given back in end(), so the orbit afterwards is the one you left.
import * as THREE from 'three';
import { rotate, derive } from './sim-flight.js';
import { RE, transport, mapFrame } from './sim-space.js';

const V3 = THREE.Vector3, D = Math.PI / 180, { min, max, abs, exp, sqrt, random } = Math;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), rnd = (a, b) => a + (b - a) * random(), go = (x) => x * (0.4 + 0.6 * abs(x));

/** Guns draw on the gun battery. `sh` and `hull` multiply the damage done to shields and to what is underneath. */
export const GUNS = {
  rivet:    { name: 'Rivet',    note: 'Fast and dependable. Good against everything',      speed: 760, rate: 6.5, dmg: 9,  cost: 3.7, sh: 1,   hull: 1,   life: 1.5, hue: 0 },
  riptide:  { name: 'Riptide',  note: 'Tears shields away, hardly scratches armour',       speed: 640, rate: 5,   dmg: 10, cost: 4.7, sh: 2.6, hull: 0.4, life: 1.7, hue: 1 },
  splitter: { name: 'Splitter', note: 'Slow and heavy. Cracks hulls once shields are down', speed: 560, rate: 2.8, dmg: 22, cost: 8.6,   sh: 0.4, hull: 1.8, life: 1.9, hue: 2 },
};
/** `turn` rad/s, `lockT` seconds to lock, `cone` how far off the nose the target may sit while locking. */
export const MISSILES = {
  heron:     { name: 'Heron',      note: 'Quick lock, sharp turns. For fighters',           n: 16, salvo: 1, speed: 430, turn: 2.4,  lockT: 0.9, cone: 20 * D, range: 1600, dmg: 85,  blast: 14, life: 7,  gap: 0.45, size: 1 },
  sandpiper: { name: 'Sandpipers', note: 'A flock of four at a time, hard to dodge',        n: 40, salvo: 4, speed: 400, turn: 2.0,  lockT: 1.5, cone: 24 * D, range: 1500, dmg: 32,  blast: 12, life: 7,  gap: 0.9,  size: 0.6 },
  orca:      { name: 'Orca',       note: 'Heavy torpedo. Slow, for big ships',              n: 5,  salvo: 1, speed: 260, turn: 0.75, lockT: 2.4, cone: 14 * D, range: 2600, dmg: 750, blast: 55, life: 16, gap: 1.6,  size: 2.1 },
};
/** The Thrum. `hit` lists spheres along the body [z, radius]. */
export const FOES = {
  skitter: { name: 'Skitter', r: 11,  hit: [[0, 11]], sh: 50,  hull: 85,   speed: 155, turn: 1.2,  burst: 5, rate: 6,   dmg: 8,  shot: 430, reach: 700, score: 100, boom: 1.3 },
  burr:    { name: 'Burr',    r: 15,  hit: [[0, 15]], sh: 150, hull: 210,  speed: 130, turn: 0.95, burst: 7, rate: 5,   dmg: 10, shot: 430, reach: 800, score: 250, boom: 2, spores: true },
  maw:     { name: 'Maw',     r: 74,  hit: [[-48, 21], [-18, 27], [16, 27], [48, 17]], sh: 900, hull: 3000, speed: 26, turn: 0.09, dmg: 12,shot: 330, reach: 1300, score: 1500, boom: 6, spores: true, big: true, turrets: [[0, 27, -20], [0, -27, -10], [24, 6, 14], [-24, 6, 14]] },
};
export const ENCOUNTERS = [
  [['skitter', 'skitter']],
  [['skitter', 'skitter'], ['skitter', 'skitter', 'skitter']],
  [['skitter', 'skitter'], ['burr', 'skitter', 'skitter']],
  [['skitter', 'skitter', 'skitter'], ['burr', 'burr', 'skitter']],
  [['skitter', 'burr', 'skitter'], ['maw', 'skitter', 'skitter']],
];
export const SKILLS = {
  easy:   { tokens: 1, dmg: 0.6, err: 0.05,  hull: 0.8, turn: 0.85, spore: 16 },
  normal: { tokens: 2, dmg: 1.2, err: 0.03, hull: 1,   turn: 1,    spore: 11 },
  ace:    { tokens: 3, dmg: 2,   err: 0.014, hull: 1.2, turn: 1.15, spore: 7 },
};
export const SHIP = { mounts: [[5.62, -0.42, -5], [-5.62, -0.42, -5]], pitch: 1.5, yaw: 1.35, roll: 2.5, slide: 75, sh: 100, hull: 100, assist: 3 * D, decoys: 20 };
export const DEFAULT_LOADOUT = { guns: ['rivet', 'splitter'], missiles: ['heron', 'sandpiper'] };
export const SIDES = ['front', 'rear', 'left', 'right'];
const PIPS = 12, PIP_MAX = 8, HAIL = 25, FIRST = 25, AGAIN = 20, PASSED = 60, LOST = 5200, SWEEP = 160, FAR = 10000, RUSH = 900, UPV = new V3(0, 1, 0);

/** Top speed, boost speed and recharge rates for a share of the reactor (0 to 8, 4 is even). */
export const maxSpeed = (e) => 105 + 13 * e;
export const gunCharge = (g) => 5 + 3.6 * g;
export const shieldCharge = (s) => 1.15 * s;
export const boostCharge = (e) => 5 + 2.6 * e;

let id = 1; const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _u = new V3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), ZERO = new V3();

/** Where to aim so that a shot leaving `from` at `speed` (plus the shooter's own motion v) meets the target. */
export function lead(from, v, speed, pos, vel, out) {
  const dx = pos.x - from.x, dy = pos.y - from.y, dz = pos.z - from.z, vx = vel.x - v.x, vy = vel.y - v.y, vz = vel.z - v.z;
  const a = vx * vx + vy * vy + vz * vz - speed * speed, b = 2 * (dx * vx + dy * vy + dz * vz), c = dx * dx + dy * dy + dz * dz, q = b * b - 4 * a * c;
  const t = a < -1 && q >= 0 ? (-b - sqrt(q)) / (2 * a) : 0; return out.set(pos.x + vx * t, pos.y + vy * t, pos.z + vz * t);
}
/** Direction on the unit sphere, evenly spread. */
const dir = (o) => { const u = rnd(-1, 1), a = rnd(0, 6.2832), q = sqrt(1 - u * u); return o.set(Math.cos(a) * q, u, Math.sin(a) * q); };

export class Battle {
  constructor(sim) {
    this.sim = sim; this.state = 'quiet'; this.t = FIRST; this.level = 0; this.wins = 0; this.kills = 0; this.score = 0;
    this.foes = []; this.bolts = []; this.missiles = []; this.decoys = []; this.incoming = []; this.target = null; this.lock = 0; this.aim = new V3(); this.aimed = false;
    this.loadout = { guns: [...DEFAULT_LOADOUT.guns], missiles: [...DEFAULT_LOADOUT.missiles] }; this.me = null; this.keep = { v: new V3(), y: 0, throttle: 0 };
    this._free = Array.from({ length: 150 }, () => ({ pos: new V3(), vel: new V3(), age: 0, life: 1, foe: false, gun: null, dmg: 0, hue: 0, big: 1, target: null, owner: null }));
  }
  /** True from accepting the fight until it is over: the orbit stands still. */
  get active() { return this.state === 'fight' || this.state === 'won' || this.state === 'lost'; }
  get jets() { return this.sim.player.jets; }
  get skill() { return SKILLS[this.sim.difficulty] || SKILLS.normal; }
  get plan() { const n = this.level; if (n < ENCOUNTERS.length) return ENCOUNTERS[n]; const p = ENCOUNTERS[2 + (n - ENCOUNTERS.length) % 3].map((w) => [...w]); for (let i = 0; i < min(4, n - ENCOUNTERS.length + 1); i++) p[i % p.length].push(i % 3 === 2 ? 'burr' : 'skitter'); return p; }
  /** What the scanner says before you decide. */
  get contact() { const n = this.plan.flat(), big = n.includes('maw'); return { ships: n.length, waves: this.plan.length, big, text: big ? 'A very large ship, with escorts' : n.length < 3 ? 'Two small ships' : `${n.length} ships` }; }
  _say(t) { this.sim._emit('message', t); }

  // ---------------------------------------------------------------- before the fight
  /** In space and not being flown somewhere by the autopilot: somebody may turn up. */
  get open() { const S = this.sim, q = S.player, O = S.orbital; return !!O && O.up && q.alive && !q.onGround && S.mode === 'free' && q.auto !== 'orbit' && q.auto !== 'home'; }
  /** Seconds until the next contact, 0 when they are only waiting for the rocket to stop, or -1 when nobody is coming. */
  get due() { return this.state === 'quiet' && this.open ? max(0, this.t) : -1; }
  /** Runs while not fighting. The wait is in real seconds and goes on whatever the pilot does; a contact brings time back to normal. */
  idle(dt, c) {
    const S = this.sim, q = S.player, ok = this.open;
    if (this.state === 'quiet') { if (ok && c && c.answer > 0) this.t = min(this.t, 0); if (ok && (this.t -= dt) <= 0 && q.burn < 0.02 && !(q.throttle > 0.9 && q.fuel > 0)) { this.pace = S.warp; S.warp = 1; this.state = 'hail'; this.t = HAIL; if (c) c.answer = 0; S._emit('contact', this.contact); } else if (c) c.answer = 0; return; }
    if (this.state === 'hail') {
      const a = c ? c.answer : 0; if (c) c.answer = 0; this.t -= dt;
      if (a > 0) this.accept(); else if (a < 0 || this.t <= 0 || !ok) this.decline(a < 0);
    }
  }
  accept() { if (this.state !== 'hail') return; this.state = 'arming'; this.sim._emit('engage', this.contact); }
  decline(said = true) { if (this.state !== 'hail' && this.state !== 'arming') return; this.state = 'quiet'; this.t = PASSED; if (this.pace > 1 && this.open) this.sim.warp = min(this.pace, this.sim._warpMax()); this.pace = 1; this._say(said ? 'You let them pass' : 'The strange ships move on'); this.sim._emit('contactGone'); }

  // ---------------------------------------------------------------- start and finish
  begin(loadout) {
    const S = this.sim, q = S.player, L = loadout || this.loadout, pick = (l, T, d) => { const r = [...new Set(l)].filter((k) => Object.hasOwn(T, k)).slice(0, 2); for (const k of d) if (r.length < 2 && !r.includes(k)) r.push(k); return r; };
    this.loadout = { guns: pick(L.guns || [], GUNS, DEFAULT_LOADOUT.guns), missiles: pick(L.missiles || [], MISSILES, DEFAULT_LOADOUT.missiles), both: !!L.both };
    const O = S.orbital; if (O) { if (O.items.length && !O._won) O.group--; O.clear(); }
    this.keep.v.copy(q.vel); this.keep.y = q.pos.y; this.keep.throttle = q.throttle > 0.9 ? 0 : q.throttle; S.warp = 1; q.auto = 'off'; q.shift.set(0, 0, 0); q.burn = q.ab = 0; q.jumped = false; q.stick.p = q.stick.r = q.stick.y = 0;
    if (!q.far) { q.M = mapFrame(q.M || new Float64Array(9), q.pos.x, q.pos.z); q.far = true; }        // from here on the place on Earth is carried by M, see sweep in step()
    this._arm(); this._clear(); this.wave = 0; this.shots = this.hits = this.down = 0; this.time = 0; this.state = 'fight'; q.tight = true; this._thr = 0.6; q.throttle = 0.6; q.health = 1;
    q.vel.set(q.ax[6], q.ax[7], q.ax[8]).multiplyScalar(80); derive(q); q.mach = 9; S._emit('battle', true); this._wave();
  }
  _arm() { const L = this.loadout; this.me = { hull: SHIP.hull, sh: SIDES.map(() => SHIP.sh), guns: 100, boost: 100, pips: [4, 4, 4], gun: 0, linked: !!L.both, cools: [0, 0], msl: 0, ammo: L.missiles.map((k) => MISSILES[k].n), decoys: SHIP.decoys, cool: 0, mcool: 0, ripple: 0, ript: 0, side: 1, hitT: 9, hitSide: 0, burning: false, dry: 0, slide: new V3() }; }
  _clear() { this.foes.length = this.missiles.length = this.decoys.length = this.incoming.length = 0; while (this.bolts.length) this._free.push(this.bolts.pop()); this.target = null; this.lock = 0; this.aimed = false; }
  /** Back to the orbit exactly as it was: same path, wherever the fight ended. */
  end(how) {
    const S = this.sim, q = S.player, K = this.keep; if (!this.active) return; this._clear(); q.vel.copy(K.v).multiplyScalar(sqrt((RE + K.y) / (RE + q.pos.y))); q.wx = q.wy = q.wr = 0; q.burn = 0; q.throttle = K.throttle; q.health = 1; q.stick.p = q.stick.r = q.stick.y = 0; this.jets.fill(0);
    this._back = true; q.tight = false; derive(q); q.auto = 'pro'; if (S.orbital) S.orbital._t = 12;
    this.state = 'quiet'; this.t = AGAIN; if (how === 'won') { this.wins++; this.level++; } S._emit('battle', false, how, { kills: this.down, time: this.time, aim: this.shots ? this.hits / this.shots : 0 });
    this._say(how === 'won' ? 'Back in orbit' : 'You broke off. Back in orbit');
  }
  leave() { if (this.state === 'fight') this.end('left'); else if (this.state === 'won') this.end('won'); }
  /** After being shot down: the same fight from the top. */
  retry() {
    const S = this.sim, q = S.player, K = this.keep, v = K.v.clone(), t = K.throttle; q.alive = true; q.wreck = false; q.health = 1; this.state = 'quiet'; q.vel.copy(v); derive(q); this.begin(this.loadout); K.v.copy(v); K.throttle = t; S._emit('respawn');
  }

  _wave() {
    // They come out of deep space, high on the side away from the Earth and roughly ahead, so that the pilot stands between them and home.
    const P = this.plan, list = P[this.wave++], q = this.sim.player, a = q.ax, S = this.skill, big = list.includes('maw'), l = Math.hypot(a[6], a[8]), hd = (l > 0.1 ? Math.atan2(a[6], -a[8]) : rnd(0, 6.28)) + rnd(-30, 30) * D, el = rnd(30, 46) * D;
    const F = new V3(Math.sin(hd) * Math.cos(el), Math.sin(el), -Math.cos(hd) * Math.cos(el)), X = new V3(Math.cos(hd), 0, Math.sin(hd)), Y = new V3().crossVectors(X, F);
    list.forEach((k, i) => {
      const K = FOES[k], f = i - (list.length - 1) / 2, R = FAR + (K.big ? 300 : rnd(-150, 150)), pos = q.pos.clone().addScaledVector(F, R).addScaledVector(X, K.big ? 0 : f * (big ? 260 : 130)).addScaledVector(Y, K.big ? 0 : rnd(-70, 70));
      const o = { id: id++, kind: k, K, name: K.name, r: K.r, pos, vel: new V3(), quat: new THREE.Quaternion(), sh: K.sh, shMax: K.sh, hull: K.hull * S.hull, hullMax: K.hull * S.hull, alive: true, t: random() * 9, in: -i * 0.22, state: 'approach', st: 0, want: new V3(), way: new V3(), cool: rnd(0.8, 2.2), left: 0, tok: false, spore: rnd(0.5, 1) * S.spore, seed: random() * 99,
        hot: 0, mark: new V3(), flash: 0, dir: new V3(0, 0, 1), shT: 9, hurt: 9, tc: K.turrets ? K.turrets.map(() => rnd(1, 3)) : null };
      o.want.subVectors(q.pos, pos).normalize(); this._face(o, o.want, 99); o.vel.copy(o.want).multiplyScalar(RUSH); this.foes.push(o);
    });
    this.sim._emit('wave', this.wave); this._say(big ? 'A Maw! Take its shields down, then use heavy weapons' : this.wave > 1 ? 'More of them, coming from deep space' : 'Coming in from deep space, heading for Earth');
  }

  // ---------------------------------------------------------------- the pilot
  /** Buttons, once a frame. */
  edges(c) {
    const m = this.me, L = this.loadout, S = this.sim; c.time = 0; c.answer = 0;
    if (c.leave) { c.leave = false; this.leave(); return; }
    if (c.gear) { c.gear = false; if (m.linked) { m.linked = false; m.gun = 0; } else if (m.gun < L.guns.length - 1) m.gun++; else { m.linked = true; m.gun = 0; } this._say(m.linked ? 'Both guns' : GUNS[L.guns[m.gun]].name); S._emit('weapon'); }
    if (c.flaps) { c.flaps = false; m.linked = !m.linked; this._say(m.linked ? 'Both guns' : GUNS[L.guns[m.gun]].name); S._emit('weapon'); }
    if (typeof c.weapon === 'number' && c.weapon) { this.power(c.weapon - 1); c.weapon = 0; } else if (c.weapon) { c.weapon = 0; m.msl = (m.msl + 1) % L.missiles.length; this.lock = 0; m.ripple = 0; this._say(MISSILES[L.missiles[m.msl]].name); S._emit('weapon'); }
    if (c.power) { c.power = 0; const p = m.pips, i = p.findIndex((v) => v > 4); this.power(i < 0 ? 0 : i < 2 ? i + 1 : 3, true); }
    if (c.cycleTarget) { c.cycleTarget = false; this.cycle(); }
    if (c.missile) { c.missile = false; this._launch(); }
    if (c.flare) { c.flare = false; this._decoy(); }
    if (c.stop) { c.stop = false; c.throttle = 0; }
    if (c.match) { c.match = false; if (this.target) { c.throttle = clamp(this.target.vel.length() / maxSpeed(m.pips[2]), 0, 1); this._say('Speed matched'); } }
  }
  /** 0 guns, 1 shields, 2 engines: moves reactor power there from the other two. 3 evens it out. `full` sends all that fits. */
  power(i, full) {
    const p = this.me.pips; if (i > 3 || i < 0) return; if (i === 3 || full) p.fill(4); if (i < 3) for (let n = full ? 4 : 2; n > 0 && p[i] < PIP_MAX; n--) { const a = (i + 1) % 3, b = (i + 2) % 3, k = p[a] >= p[b] ? a : b; if (!p[k]) break; p[k]--; p[i]++; }
    this._say(i === 3 ? 'Power even' : 'Power to ' + ['guns', 'shields', 'engines'][i]); this.sim._emit('weapon');
  }
  /** Flying: the throttle is a speed, the stick turns the nose, and `sx`, `sy` slide sideways. */
  step(h, c) {
    const S = this.sim, q = S.player, m = this.me, s = q.stick, a = q.ax, J = this.jets, won = this.state === 'won';
    if (this._thr !== undefined) { c.throttle = this._thr; this._thr = undefined; } c.boost = false; q.throttle = clamp(c.throttle ?? q.throttle, 0, 1);
    const k = 1 - exp(-h / 0.06); s.p += (clamp(c.pitch || 0, -1, 1) - s.p) * k; s.r += (clamp(c.roll || 0, -1, 1) - s.r) * k; s.y += (clamp(c.yaw || 0, -1, 1) - s.y) * k;
    const tx = go(s.p) * SHIP.pitch, ty = -go(s.r) * SHIP.yaw, tr = go(s.y) * SHIP.roll, kr = 1 - exp(-h / 0.13), ax = tx - q.wx, ay = ty - q.wy, ar = tr - q.wr; q.wx += ax * kr; q.wy += ay * kr; q.wr += ar * kr;
    const want = !!c.burn && m.dry <= 0; if (want && m.boost > 0) { m.boost -= 24 * h; if (m.boost <= 0) { m.boost = 0; m.dry = 1.2; } } const was = m.burning; m.burning = want && m.boost > 0; if (m.burning !== was) S._emit('boost', m.burning); if (!m.burning) m.boost = min(100, m.boost + boostCharge(m.pips[2]) * h); if (m.dry > 0) m.dry -= h;
    const top = maxSpeed(m.pips[2]), V = m.burning ? top * 1.9 + 20 : q.throttle * top, sx = clamp(c.sx || 0, -1, 1) * SHIP.slide, sy = clamp(c.sy || 0, -1, 1) * SHIP.slide, v = q.vel, kv = 1 - exp(-h / (m.burning ? 0.32 : 0.45));
    const f = v.x * a[6] + v.y * a[7] + v.z * a[8], r = v.x * a[0] + v.y * a[1] + v.z * a[2], u = v.x * a[3] + v.y * a[4] + v.z * a[5];
    // what the thrusters are asked for: pitch, yaw left, roll right, right, up, forward. Holding a turn keeps them glowing; starting and stopping one fires them hard.
    J[0] = s.p * 0.45 + ax * 0.9; J[1] = -s.r * 0.45 + ay * 0.9; J[2] = s.y * 0.45 + ar * 0.6; J[3] = clamp(sx / SHIP.slide * 0.6 + (sx - r) / 90, -1, 1); J[4] = clamp(sy / SHIP.slide * 0.6 + (sy - u) / 90, -1, 1); J[5] = clamp((V - f) / 60, -1, 1);
    v.x += (a[6] * V + a[0] * sx + a[3] * sy - v.x) * kv; v.y += (a[7] * V + a[1] * sx + a[4] * sy - v.y) * kv; v.z += (a[8] * V + a[2] * sx + a[5] * sy - v.z) * kv;
    transport(q.M, v.x * h * SWEEP, v.z * h * SWEEP);      // from 400 km up, 100 m/s over the ground cannot be seen at all: the Earth rolls by as if the ship were far faster
    q.pos.addScaledVector(v, h); rotate(q.quat, q.wx * h, q.wy * h, -q.wr * h); derive(q); q.mach = 9;                // no speed of sound out here
    const b = m.burning ? 1 : clamp(0.1 + 0.5 * q.throttle + J[5] * 0.2, 0, 0.7); q.burn += (b - q.burn) * (1 - exp(-h / 0.12)); q.ab = 0; q.g = 1; q.grip = 0; q.aoa = q.slip = q.stall = q.heat = q.flaps = q.brake = 0; q.accX = q.accY = q.accZ = 0; q.surf.ail = q.surf.ele = q.surf.rud = 0; q.agl = q.pos.y; q.lasing = false;
    m.guns = min(100, m.guns + gunCharge(m.pips[0]) * h); m.hitT += h; let lo = 0; for (let i = 1; i < 4; i++) if (m.sh[i] < m.sh[lo]) lo = i; m.sh[lo] = min(SHIP.sh, m.sh[lo] + shieldCharge(m.pips[1]) * h * (won ? 8 : 1));      // the weakest side is mended first
  }

  update(dt, c) {
    const S = this.sim, q = S.player; this.time += dt; this.t2 = (this.t2 || 0) + dt;
    if (q.alive && this.state === 'fight') { this._targeting(dt); this._shoot(dt, c || {}); this._ripple(dt); } else this.aimed = false;
    this._think(); for (const o of this.foes) this._foe(o, dt); this._apart(dt); this._bolts(dt); this._missiles(dt);
    for (let i = this.decoys.length - 1; i >= 0; i--) { const d = this.decoys[i]; d.age += dt; d.pos.addScaledVector(d.vel, dt); d.vel.multiplyScalar(exp(-dt * 0.8)); if (d.age > 3.2) { d.alive = false; this.decoys.splice(i, 1); } }
    this.incoming.length = 0; for (const m of this.missiles) if (m.foe && m.target === q) this.incoming.push(m);
    if (this.state === 'fight' && q.alive) {
      if (!this.foes.length) { if (this.wave < this.plan.length) { if ((this._gap = (this._gap ?? 1.5) - dt) <= 0) { this._gap = undefined; this._wave(); } } else { this.state = 'won'; this.t = 6; for (const m of this.missiles) m.age = 99; this._say('They are gone. You won!'); S._emit('battleWon'); } }
      else { let d = 1e9; for (const o of this.foes) d = o.state === 'approach' ? 0 : min(d, o.pos.distanceTo(q.pos)); this.away = d > LOST ? (this.away || 0) + dt : 0; if (this.away > 5) { this.away = 0; this.end('left'); } }
    } else if (this.state === 'won' && (this.t -= dt) <= 0) this.end('won');
  }

  // ---------------------------------------------------------------- targets and locks
  _off(o) { const q = this.sim.player, x = o.pos.x - q.pos.x, y = o.pos.y - q.pos.y, z = o.pos.z - q.pos.z, d = Math.hypot(x, y, z) || 1; return Math.acos(clamp((x * q.ax[6] + y * q.ax[7] + z * q.ax[8]) / d, -1, 1)); }
  cycle() { const L = this.foes.filter((o) => o.alive); if (!L.length) return; L.sort((a, b) => a.id - b.id); const i = L.indexOf(this.target); this.target = L[(i + 1) % L.length]; this.lock = 0; this.sim._emit('weapon'); }
  _targeting(dt) {
    const q = this.sim.player, m = this.me; if (!this.target || !this.target.alive) { let b = null, bs = 1e9; for (const o of this.foes) { const s = this._off(o) + o.pos.distanceTo(q.pos) / 900 + (o.K.big ? 1.5 : 0); if (s < bs) { bs = s; b = o; } } this.target = b; this.lock = 0; }
    const T = this.target; this.aimed = false; if (!T) return; const G = GUNS[this.loadout.guns[m.gun]]; lead(q.pos, ZERO, G.speed, T.pos, T.vel, this.aim); this.aimed = true;
    const M = MISSILES[this.loadout.missiles[m.msl]], d = T.pos.distanceTo(q.pos), ok = m.ammo[m.msl] > 0 && d < M.range + T.r && this._off(T) < M.cone * (this.lock >= 1 ? 1.5 : 1) + Math.atan(T.r / d); const was = this.lock >= 1;
    this.lock = clamp(this.lock + (ok ? dt / M.lockT : -dt * 1.6), 0, 1); if (this.lock >= 1 && !was) this.sim._emit('lock', true);
  }

  // ---------------------------------------------------------------- shooting
  _bolt() { return this._free.pop() || this.bolts.shift(); }
  /** One gun at its own pace, or both together with half as many rounds from each. */
  _shoot(dt, c) {
    const m = this.me, q = this.sim.player, a = q.ax, cd = m.cools; m.cool -= dt; for (let i = 0; i < 2; i++) cd[i] = max(cd[i] - dt, c.fire ? -dt : 0); if (!c.fire || m.cool > 0) return;
    const L = this.loadout.guns, use = []; let cost = 0; L.forEach((k, i) => { if ((m.linked || i === m.gun) && cd[i] <= 0) { use.push(i); cost += GUNS[k].cost; } }); if (!use.length) return;
    if (m.guns < cost) { if (!m.empty) this._say('Gun battery empty. Let it charge'); m.empty = true; m.cool = 0.25; return; } if (m.guns > 25) m.empty = false; m.guns -= cost; m.cool = 0; q.lasing = true;
    // a shot with the nose near the lead mark is helped onto it: thumbs and arrow keys are not mice
    const T = this.target, dx = this.aim.x - q.pos.x, dy = this.aim.y - q.pos.y, dz = this.aim.z - q.pos.z, d = Math.hypot(dx, dy, dz) || 1, near = T && this.aimed && Math.acos(clamp((dx * a[6] + dy * a[7] + dz * a[8]) / d, -1, 1)) < SHIP.assist + Math.atan(T.r * 0.5 / d);
    use.forEach((n) => { const k = L[n], G = GUNS[k]; cd[n] += (m.linked ? 2 : 1) / G.rate; for (const M of SHIP.mounts) {
      const b = this._bolt(), y = M[1] + (m.linked ? (n ? 0.45 : -0.25) : 0); b.pos.set(q.pos.x + a[0] * M[0] + a[3] * y - a[6] * M[2], q.pos.y + a[1] * M[0] + a[4] * y - a[7] * M[2], q.pos.z + a[2] * M[0] + a[5] * y - a[8] * M[2]);
      if (near) lead(b.pos, ZERO, G.speed, T.pos, T.vel, _a); else _a.set(q.pos.x + a[6] * 700, q.pos.y + a[7] * 700, q.pos.z + a[8] * 700); b.vel.subVectors(_a, b.pos).setLength(G.speed); b.age = 0; b.life = G.life; b.foe = false; b.gun = G; b.dmg = G.dmg; b.hue = G.hue; b.big = k === 'splitter' ? 1.5 : 1; b.target = null; b.owner = q; this.bolts.push(b); this.shots++; this.sim._emit('bolt', b, k, M[0] > 0 ? 1 : -1);
    } });
  }
  _launch() {
    const m = this.me, k = this.loadout.missiles[m.msl], M = MISSILES[k]; if (this.state !== 'fight' || m.mcool > 0 || m.ripple > 0) return; if (!m.ammo[m.msl]) { this._say(`${M.name}: none left`); return; }
    if (k === 'orca' && this.lock < 1) { this._say('Hold the nose on it until it locks'); return; } m.ripple = min(M.salvo, m.ammo[m.msl]); m.ript = 0; m.mcool = M.gap; m.lockOn = this.lock >= 1 ? this.target : null;
  }
  _ripple(dt) {
    const m = this.me, q = this.sim.player; if (m.mcool > 0) m.mcool -= dt; if (m.ripple <= 0 || (m.ript -= dt) > 0) return; const k = this.loadout.missiles[m.msl], M = MISSILES[k], a = q.ax; m.ripple--; m.ript = 0.07; m.ammo[m.msl]--; m.side = -m.side; const none = !m.ammo[m.msl];
    const x = 2.4 * m.side, y = -1.1, z = 1, fan = M.salvo > 1 ? 0.35 : 0.05; _b.set(a[6] + a[0] * m.side * fan + a[3] * rnd(-fan, fan) * 0.7, a[7] + a[1] * m.side * fan + a[4] * rnd(-fan, fan) * 0.7, a[8] + a[2] * m.side * fan + a[5] * rnd(-fan, fan) * 0.7).normalize();
    this._rocket(q, m.lockOn && m.lockOn.alive ? m.lockOn : null, _a.set(q.pos.x + a[0] * x + a[3] * y - a[6] * z, q.pos.y + a[1] * x + a[4] * y - a[7] * z, q.pos.z + a[2] * x + a[5] * y - a[8] * z), _b, M, k, false);
    if (none) { m.ripple = 0; const n = m.ammo.findIndex((v) => v > 0); if (n >= 0) { m.msl = n; this.lock = 0; this._say(`${M.name}: all gone. ${MISSILES[this.loadout.missiles[n]].name} next`); } }
  }
  _rocket(owner, target, pos, d, M, kind, foe) { const m = { id: id++, kind, M, owner, target, foe, pos: pos.clone(), vel: d.clone().multiplyScalar(max(120, M.speed * 0.4)), quat: new THREE.Quaternion().setFromUnitVectors(_c.set(0, 0, -1), d), age: 0, alive: true, burning: true, wob: random() * 6 }; this.missiles.push(m); this.sim._emit('rocket', m); return m; }
  _decoy() {
    const m = this.me, q = this.sim.player, a = q.ax; if (m.decoys <= 0) { this._say('No decoys left'); return; } m.decoys--;
    for (const s of [-1, 1]) { const d = { pos: q.pos.clone().addScaledVector(_a.set(a[6], a[7], a[8]), -8), vel: new V3(-a[6] * 40 + a[0] * 45 * s - a[3] * 20, -a[7] * 40 + a[1] * 45 * s - a[4] * 20, -a[8] * 40 + a[2] * 45 * s - a[5] * 20).addScaledVector(q.vel, 0.5), age: 0, alive: true }; this.decoys.push(d); this.sim._emit('decoy', d); }
    for (const r of this.missiles) if (r.foe && r.target === q && r.pos.distanceTo(q.pos) < 700 && random() < 0.72) r.target = this.decoys[this.decoys.length - 1];
  }

  // ---------------------------------------------------------------- the Thrum
  /** Only so many press the attack at once; the rest circle and wait. */
  _think() { let n = 0; const q = this.sim.player; for (const o of this.foes) { if (o.tok && (o.state !== 'attack' || !q.alive)) o.tok = false; if (o.tok) n++; } if (!q.alive) return; for (let N = this.skill.tokens; n < N; n++) { let b = null, d = 1e9; for (const o of this.foes) if (!o.tok && !o.K.big && o.state === 'attack' && o.in >= 1) { const e = o.pos.distanceTo(q.pos); if (e < d) { d = e; b = o; } } if (!b) break; b.tok = true; } }
  /** Turn the nose towards unit vector d, leaning into the turn. */
  _face(o, d, ang) { _u.set(0, 1, 0).applyQuaternion(o.quat); _c.set(0, 0, -1).applyQuaternion(o.quat); _u.addScaledVector(_d.subVectors(d, _c), 1.6); if (_u.lengthSq() < 0.01 || abs(_u.dot(d)) > 0.999 * _u.length()) _u.set(d.y, d.z, d.x); _m.lookAt(ZERO, d, _u); _q.setFromRotationMatrix(_m); o.quat.rotateTowards(_q, ang); }
  _foe(o, dt) {
    const q = this.sim.player, K = o.K, S = this.skill; o.t += dt; o.st -= dt; o.shT += dt; o.hurt += dt; o.hot *= exp(-dt * 4); o.flash *= exp(-dt * 3); if (o.in < 1) { const w = o.in; o.in = min(1, o.in + dt / 0.7); if (w < 0 && o.in >= 0) this.sim._emit('arrive', o); if (o.in < 1) return; }
    if (o.shT > 5) o.sh = min(o.shMax, o.sh + o.shMax * 0.04 * dt); const R = _a.subVectors(q.pos, o.pos), d = R.length() || 1; R.divideScalar(d); let v = K.speed, want = o.way;
    if (o.state === 'approach') { // a long fast run in, braking at the end
      const stop = K.big ? 1250 : 800; want.copy(R); v = clamp((d - stop) * 0.5, K.speed, RUSH); if (d < stop + (K.big ? 150 : 330)) { o.state = 'attack'; o.st = 0; o.cool = rnd(0.4, 1.4); this.sim._emit('close', o); }
    } else if (K.big) { // sails past, broadside on, guns working by themselves
      want.copy(R).multiplyScalar((d - 750) / 700); _b.crossVectors(R, UPV).normalize(); want.add(_b).normalize(); this._turrets(o, dt, d);
    } else if (o.state === 'attack') {
      if (o.tok) { lead(o.pos, ZERO, K.shot, q.pos, q.vel, _b); want.subVectors(_b, o.pos).normalize(); if (d > 1100) v = K.speed * 2.2; else if (d < 280) v = K.speed * 0.8; }
      else { _b.set(Math.sin(o.seed + o.t * 0.35), Math.sin(o.seed * 3 + o.t * 0.27) * 0.6, Math.cos(o.seed + o.t * 0.35)).multiplyScalar(620).add(q.pos).sub(o.pos); want.copy(_b).normalize(); v = K.speed * (d > 1300 ? 2.2 : 1); }
      const close = (q.vel.x - o.vel.x) * -R.x + (q.vel.y - o.vel.y) * -R.y + (q.vel.z - o.vel.z) * -R.z; if (d < 85 + o.r + max(0, close) * 0.75) { this._break(o, R, rnd(3, 4.5)); } else if (o.hurt < 0.1 && o.st <= 0 && random() < dt * 5) { o.state = 'dodge'; o.st = rnd(1.2, 2.4); o.jt = 0; }
      if (o.tok && q.alive) this._gun(o, dt, d);
    } else if (o.state === 'dodge') { if ((o.jt = (o.jt || 0) - dt) <= 0) { o.jt = rnd(0.45, 0.9); dir(want); want.addScaledVector(R, -want.dot(R) - 0.35).normalize(); } v = K.speed * 1.35; if (o.st <= 0) { o.state = 'attack'; o.st = 1.5; } }
    else { v = K.speed * 0.95; if (o.st <= 0 || d > 620) { o.state = 'attack'; o.st = 1; } }       // runs for open space, tail showing: the moment to chase it
    if (!q.alive && !K.big) { want.copy(R).negate(); v = K.speed * 1.5; }
    const w = exp(-dt * 5); o.want.multiplyScalar(w).addScaledVector(want, 1 - w).normalize(); this._face(o, o.want, K.turn * S.turn * dt); _c.set(0, 0, -1).applyQuaternion(o.quat); o.vel.lerp(_c.multiplyScalar(v), 1 - exp(-dt / (o.state === 'approach' ? 0.25 : K.big ? 2 : 0.5))); o.pos.addScaledVector(o.vel, dt);
    if (K.spores && o.state !== 'approach' && q.alive && this.state === 'fight') { o.spore -= dt; if (o.spore <= 0 && d < 1400 && d > 200 && this.incoming.length < S.tokens) { o.spore = S.spore * rnd(0.8, 1.3); _b.set(0, 0, -1).applyQuaternion(o.quat); if (K.big || _b.dot(_d.subVectors(q.pos, o.pos).normalize()) > 0.6) { if (K.big) _b.subVectors(q.pos, o.pos).normalize(); this._rocket(o, q, _d.copy(o.pos).addScaledVector(_b, o.r + 4), _b.clone(), SPORE, 'spore', true); this.sim._emit('incoming', true); } } }
  }
  _break(o, R, t) { o.state = 'break'; o.tok = false; o.st = t; dir(o.way); o.way.addScaledVector(R, -o.way.dot(R)).normalize().addScaledVector(R, -0.45).normalize(); }
  _fireAt(o, from, d, err) { const q = this.sim.player, K = o.K, b = this._bolt(); lead(from, ZERO, K.shot, q.pos, q.vel, _d).sub(from).normalize(); b.pos.copy(from); b.vel.copy(_d).add(dir(_u).multiplyScalar(err * rnd(0, 1.6))).setLength(K.shot); b.age = 0; b.life = K.reach * 1.35 / K.shot; b.foe = true; b.gun = null; b.dmg = K.dmg * this.skill.dmg; b.hue = 3; b.big = K.big ? 1.8 : 1.1; b.target = null; b.owner = o; this.bolts.push(b); this.sim._emit('foeBolt', b, o); }
  _gun(o, dt, d) {
    const K = o.K; o.cool -= dt; if (o.cool > 0) return; if (o.left <= 0) { lead(o.pos, ZERO, K.shot, this.sim.player.pos, this.sim.player.vel, _b).sub(o.pos).normalize(); if (d > K.reach || _b.dot(_c.set(0, 0, -1).applyQuaternion(o.quat)) < Math.cos(7 * D)) return; o.left = K.burst; }
    o.left--; o.cool = o.left ? 1 / K.rate : rnd(1.0, 2.0); this._fireAt(o, _b.set(o.left & 1 ? 3 : -3, 0, -o.r * 0.8).applyQuaternion(o.quat).add(o.pos).clone(), d, this.skill.err);
  }
  _turrets(o, dt, d) { const q = this.sim.player; if (!q.alive || d > o.K.reach) return; o.K.turrets.forEach((T, i) => { if ((o.tc[i] -= dt) > 0) return; const p = new V3(...T).applyQuaternion(o.quat), out = p.dot(_b.subVectors(q.pos, o.pos)) / d; if (out < -8) { o.tc[i] = 0.4; return; } o.vol ??= []; o.vol[i] = (o.vol[i] ?? 3) - 1; o.tc[i] = o.vol[i] > 0 ? 0.22 : rnd(2, 3.4); if (o.vol[i] <= 0) o.vol[i] = 3; this._fireAt(o, p.add(o.pos), d, this.skill.err * 1.2); }); }
  /** Ships do not fly through one another. */
  _apart(dt) {
    const L = this.foes, q = this.sim.player; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) { const a = L[i], b = L[j], big = a.K.big || b.K.big, r = (big ? 60 : 26) + min(a.r, b.r); _a.subVectors(a.pos, b.pos); const d = _a.length() || 1; if (d < r) { _a.multiplyScalar((r - d) * dt * 1.5 / d); if (!a.K.big) a.pos.add(_a); if (!b.K.big) b.pos.sub(_a); } }
    if (!q.alive || this.state !== 'fight') return; for (const o of [...L]) { if (o.in < 1) continue; for (const [z, r] of o.K.hit) { _b.set(0, 0, z).applyQuaternion(o.quat).add(o.pos); _a.subVectors(q.pos, _b); const d = _a.length() || 1, R = r * 0.9 + 5; if (d >= R) continue; _a.divideScalar(d); q.pos.addScaledVector(_a, R - d); const v = max(0, -_d.subVectors(q.vel, o.vel).dot(_a)); q.vel.addScaledVector(_a, 40 + v * 0.8); if (!o.K.big) o.vel.addScaledVector(_a, -30 - v * 0.6);
      if (this.t2 - (this._ram || -9) > 0.6) { this._ram = this.t2; const at = q.pos.clone().addScaledVector(_a, -5), n = _a.clone(), hard = 10 + v * 0.22; this._say(v > 90 ? 'Collision!' : 'Scraped it'); this.sim._emit('ram', at, clamp(v / 250, 0.2, 1)); this.hurt(hard, at, 0.45); this.damage(o, hard * 2, 1, 1, at, n); if (o.alive && !o.K.big) this._break(o, n, 3); } break; } }
  }

  // ---------------------------------------------------------------- things that fly and hit
  /** Closest approach of a moving point to a sphere within this step: 0..1, or -1 for a miss. */
  _swept(p, vx, vy, vz, c, r) { const rx = p.x - c.x, ry = p.y - c.y, rz = p.z - c.z, t = clamp(-(rx * vx + ry * vy + rz * vz) / (vx * vx + vy * vy + vz * vz + 1e-9), 0, 1); return (rx + vx * t) ** 2 + (ry + vy * t) ** 2 + (rz + vz * t) ** 2 < r * r ? t : -1; }
  _bolts(dt) {
    const L = this.bolts, q = this.sim.player; for (let i = L.length - 1; i >= 0; i--) {
      const b = L[i]; b.age += dt; let hit = null, bt = 2; if (b.foe) { if (q.alive) { const t = this._swept(b.pos, (b.vel.x - q.vel.x) * dt, (b.vel.y - q.vel.y) * dt, (b.vel.z - q.vel.z) * dt, q.pos, 6.5); if (t >= 0) { hit = q; bt = t; } } }
      else for (const o of this.foes) { if (o.in < 1) continue; const vx = (b.vel.x - o.vel.x) * dt, vy = (b.vel.y - o.vel.y) * dt, vz = (b.vel.z - o.vel.z) * dt; for (const [z, r] of o.K.hit) { const t = this._swept(b.pos, vx, vy, vz, z ? _b.set(0, 0, z).applyQuaternion(o.quat).add(o.pos) : o.pos, r + (o.sh > 0 ? 3 : 0.5)); if (t >= 0 && t < bt) { bt = t; hit = o; } } }
      b.pos.addScaledVector(b.vel, dt * min(1, bt)); if (hit === q) this.hurt(b.dmg, b.pos); else if (hit) { this.hits++; this.damage(hit, b.dmg, b.gun.sh, b.gun.hull, b.pos, b.vel); } if (hit || b.age > b.life) { L.splice(i, 1); b.owner = null; this._free.push(b); }
    }
  }
  _missiles(dt) {
    const L = this.missiles, q = this.sim.player; for (let i = L.length - 1; i >= 0; i--) {
      const m = L[i], M = m.M, T = m.target; m.age += dt; const V = min(M.speed, m.vel.length() + M.speed * 1.4 * dt); _a.copy(m.vel).normalize();
      if (T && T.alive !== false && m.age > 0.18) { lead(m.pos, ZERO, V, T.pos, T.vel, _b).sub(m.pos).normalize(); const an = _a.angleTo(_b), k = an > 1e-4 ? min(1, M.turn * dt / an) : 1; _a.lerp(_b, k).normalize(); } else if (T && T.alive === false) m.target = null;
      m.vel.copy(_a).multiplyScalar(V); m.quat.setFromUnitVectors(_c.set(0, 0, -1), _a); let hit = false;
      if (m.foe) { const t = T === q || !T ? this._swept(m.pos, (m.vel.x - q.vel.x) * dt, (m.vel.y - q.vel.y) * dt, (m.vel.z - q.vel.z) * dt, q.pos, 9) : T.pos.distanceTo(m.pos) < 12 ? 0 : -1; if (t >= 0) { hit = true; if (T === q || !T) { if (q.alive) this.hurt(M.dmg * this.skill.dmg, m.pos); } } }
      else for (const o of this.foes) { if (o.in < 1) continue; for (const [z, r] of o.K.hit) if (this._swept(m.pos, (m.vel.x - o.vel.x) * dt, (m.vel.y - o.vel.y) * dt, (m.vel.z - o.vel.z) * dt, _d.set(0, 0, z).applyQuaternion(o.quat).add(o.pos), r + 4) >= 0) { hit = true; break; } if (hit) break; }
      m.pos.addScaledVector(m.vel, dt); if (!hit && m.age <= M.life) continue; m.alive = false; L.splice(i, 1); this.sim._emit('rocketEnd', m, hit);
      if (hit && !m.foe) for (const o of [...this.foes]) { let d = 1e9; for (const [z, r] of o.K.hit) d = min(d, _b.set(0, 0, z).applyQuaternion(o.quat).add(o.pos).distanceTo(m.pos) - r); if (d < M.blast) this.damage(o, M.dmg * clamp(1.3 - max(0, d) / M.blast, 0.3, 1), 0.8, 1, m.pos, m.vel); }
    }
  }
  /** Damage to one of them. What the shield cannot take goes through to the hull. */
  damage(o, dmg, ks, kh, at, v) {
    if (!o.alive) return; const S = this.sim; let left = dmg; o.dir.subVectors(at, o.pos).normalize(); o.hurt = 0;
    if (o.sh > 0) { o.shT = 0; o.flash = 1; const d = left * ks; if (o.sh >= d) { o.sh -= d; S._emit('shieldHit', o, at); return; } left *= 1 - o.sh / d; o.sh = 0; S._emit('shieldHit', o, at); }
    o.shT = 0; o.hull -= left * kh; o.hot = 1; o.mark.subVectors(at, o.pos).clampLength(0, o.r * (o.K.big ? 1 : 0.6)); S._emit('hullHit', o, at, v || o.dir); if (o.hull > 0) return;
    o.hull = 0; o.alive = false; this.foes.splice(this.foes.indexOf(o), 1); this.kills++; this.down++; this.score += o.K.score; S._emit('foeDown', o); if (this.target === o) { this.target = null; this.lock = 0; } if (!this.foes.length && this.wave < this.plan.length) this._gap = 1.5;
  }
  /** Damage to the player: the shield on the side it came from, then the hull. `through` is the part no shield stops: another ship weighs more than a bolt. */
  hurt(dmg, at, through = 0) {
    const S = this.sim, q = S.player, m = this.me, a = q.ax; if (!q.alive || this.state !== 'fight') return; const x = at.x - q.pos.x, y = at.y - q.pos.y, z = at.z - q.pos.z, f = x * a[6] + y * a[7] + z * a[8], r = x * a[0] + y * a[1] + z * a[2], i = abs(f) >= abs(r) ? (f >= 0 ? 0 : 1) : r < 0 ? 2 : 3;
    m.hitT = 0; m.hitSide = i; const had = m.sh[i], t = min(had, dmg * (1 - through)); m.sh[i] -= t; if (had > 0 && m.sh[i] <= 0) { this._say({ front: 'Front', rear: 'Rear', left: 'Left', right: 'Right' }[SIDES[i]] + ' shield down'); S._emit('shieldDown', i); } const left = dmg - t; S._emit('hurt', at, left > 0, i, t); if (left <= 0) return; m.hull -= left; q.health = clamp(m.hull / SHIP.hull, 0, 1); if (m.hull > 0) return;
    m.hull = 0; q.health = 0; q.alive = false; q.burn = 0; q.vel.multiplyScalar(0.2); this.state = 'lost'; this.incoming.length = 0; this.jets.fill(0); S._emit('foeDown', { pos: q.pos, r: 12, kind: 'raven', K: { boom: 2 }, mine: true }); S._playerDown(through ? 'You collided with one of them.' : 'The Thrum shot you down.');
  }
}
const SPORE = { name: 'Spore', speed: 235, turn: 1.0, dmg: 38, blast: 8, life: 9, size: 1.6 };

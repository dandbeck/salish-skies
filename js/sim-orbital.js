// Lasers and things to shoot at in space. No DOM, no rendering.
//
// In orbit everything does 7.7 km/s, so all of this lives in coordinates relative to the player (`rel`, metres, local axes: x east,
// y up, z south). Whoever is coasting shares the player's free fall, so only the player's own thrust and drag move the rest about.
// That also makes the map jumps described in sim-space.js harmless.
import * as THREE from 'three';
import { SPACE, netWeight } from './sim-space.js';

const V3 = THREE.Vector3, D = Math.PI / 180, clamp = (v, a, b) => (v < a ? a : v > b ? b : v), rnd = (a, b) => a + (b - a) * Math.random();
/** Bolts leave both wingtip cannons together and meet on the target. Slow enough to watch, as in the films. `cone` is how far off the nose may be and still hit; `mount` is in body axes. */
export const LASER = { speed: 620, rate: 4.5, life: 2.4, len: 30, cone: 1.7 * D, reach: 1400, mount: [5.62, -0.42, 1.2] };
export const KINDS = {
  sat:    { name: 'Dead satellite', r: 14, hp: 4,  boom: 1.5 },
  rock:   { name: 'Space rock',     r: 18, hp: 6,  boom: 1.6 },
  chip:   { name: 'Bit of rock',    r: 8,  hp: 2,  boom: 0.8 },
  drone:  { name: 'Target drone',   r: 12, hp: 4,  boom: 1.3 },
  saucer: { name: 'Flying saucer',  r: 23, hp: 16, boom: 2.6 },
};
export const GROUPS = [['sat', 'rock', 'sat', 'sat'], ['drone', 'rock', 'drone', 'rock'], ['drone', 'drone', 'sat', 'drone', 'rock'], ['saucer', 'drone', 'drone']];
const LOST = 6000, MAX_BOLTS = 32; let id = 1;
const _a = new V3(), _b = new V3(), _q = new THREE.Quaternion();

export class Orbital {
  constructor(sim) {
    this.sim = sim; this.items = []; this.bolts = []; this._free = Array.from({ length: MAX_BOLTS }, () => ({ rel: new V3(), vel: new V3(), age: 0, target: null }));
    this.hits = 0; this.group = 0; this.aim = null; this.fresh = 0; this._t = sim.player.pos.y > SPACE ? 0.8 : 3; this._cool = 0; this._hint = 0; this._won = false;
  }
  get up() { return this.sim.player.pos.y > SPACE; }
  /** Engine off, normal time, and not on the way up or home: the moment to have targets around. */
  get quiet() { const q = this.sim.player; return this.up && !q.onGround && q.burn < 0.02 && !q.burning && !(q.throttle > 0.9 && q.fuel > 0) && this.sim.warp === 1 && q.auto !== 'orbit' && q.auto !== 'home'; }

  clear() { this.items.length = 0; while (this.bolts.length) this._free.push(this.bolts.pop()); this.aim = null; this._t = 4; }
  /** The local axes were turned by psi about the vertical. */
  turn(psi) { const c = Math.cos(psi), s = Math.sin(psi), f = (v) => { const x = v.x, z = v.z; v.x = x * c - z * s; v.z = x * s + z * c; }; for (const o of this.items) { f(o.rel); f(o.vr); f(o.home); f(o.goal); f(o.off); f(o.ov); } for (const b of this.bolts) { f(b.rel); f(b.vel); } }

  add(kind, rel) {
    const K = KINDS[kind], o = { id: id++, kind, name: K.name, r: K.r, hp: K.hp, max: K.hp, alive: true, t: Math.random() * 6, hot: 0, seed: (Math.random() * 1e4) | 0, rel: rel.clone(), vr: new V3(), step: new V3(), pos: new V3(), quat: new THREE.Quaternion().random(),
      axis: new V3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(), spin: rnd(0.15, 0.5), mark: new V3(), home: rel.clone(), goal: rel.clone(), off: new V3(), ov: new V3(), w: rnd(0.45, 0.75) * (Math.random() < 0.5 ? -1 : 1), next: rnd(1.5, 3) };
    if (kind === 'sat') o.vr.set(rnd(-9, 9), rnd(-5, 5), rnd(-9, 9)); else if (kind === 'rock') o.vr.set(rnd(-22, 22), rnd(-12, 12), rnd(-22, 22));
    this.items.push(o); return o;
  }
  /** A new group ahead of the nose, the first one nearly straight in front. */
  spawn() {
    const n = this.group++, q = this.sim.player, a = q.ax, list = [...GROUPS[n % GROUPS.length]]; for (let i = 0; i < Math.min(4, Math.floor(n / GROUPS.length)); i++) list.push(i & 1 ? 'rock' : 'drone');
    list.forEach((k, i) => {
      const yaw = i ? rnd(9, 32) * D * (i & 1 ? 1 : -1) : rnd(-5, 5) * D, pit = i ? rnd(-15, 17) * D : rnd(0, 5) * D, R = k === 'saucer' ? 480 : i ? rnd(350, 850) : 380, x = Math.sin(yaw) * Math.cos(pit) * R, y = Math.sin(pit) * R, z = Math.cos(yaw) * Math.cos(pit) * R;
      this.add(k, _a.set(a[0] * x + a[3] * y + a[6] * z, a[1] * x + a[4] * y + a[7] * z, a[2] * x + a[5] * y + a[8] * z));
    });
    this._won = false; this.fresh = 0; this.sim._emit('message', list.includes('saucer') ? 'A flying saucer!' : n ? 'More targets ahead' : 'Targets ahead');
  }

  update(dt, c) {
    const S = this.sim, q = S.player; this.fresh += dt;
    if (!this.up || S.warp > 1 || q.auto === 'home' || q.auto === 'orbit') { if (this.items.length || this.bolts.length) { if (!this._won && this.items.length) this.group--; this.clear(); } }
    else if (this.items.length) this._move(dt, q);
    else if (this.quiet && (this._t -= dt) <= 0) this.spawn();
    this.aim = this._pick(q); this._fire(dt, q, c); this._bolts(dt, q);
    for (const o of this.items) o.pos.copy(q.pos).add(o.rel);
  }

  _move(dt, q) {
    const ax = q.accX, ay = q.accY + netWeight(q), az = q.accZ, L = this.items, M = q.shift;            // what the player feels, and coasting things do not
    for (let i = L.length - 1; i >= 0; i--) {
      const o = L[i], R = o.rel; o.t += dt; o.hot *= Math.exp(-dt * 4.5); o.step.copy(R); R.addScaledVector(M, -dt); o.home.addScaledVector(M, -dt);       // the player sliding on thrusters
      if (o.kind === 'drone' || o.kind === 'saucer') {                                     // these have engines: they keep station, lagging behind when the player burns
        o.ov.x += (-ax - 0.3 * o.off.x - 1.1 * o.ov.x) * dt; o.ov.y += (-ay - 0.3 * o.off.y - 1.1 * o.ov.y) * dt; o.ov.z += (-az - 0.3 * o.off.z - 1.1 * o.ov.z) * dt; o.off.addScaledVector(o.ov, dt);
        if (o.kind === 'saucer') { if ((o.next -= dt) <= 0) { o.next = rnd(1.8, 3.4); const f = _a.set(q.ax[6], q.ax[7], q.ax[8]).multiplyScalar(rnd(360, 620)); o.goal.set(f.x + rnd(-210, 210), f.y + rnd(-120, 150), f.z + rnd(-210, 210)); } o.home.lerp(o.goal, 1 - Math.exp(-dt * 1.7)); }
        const hd = o.home.length() || 1; if (hd < o.r + 130) o.home.multiplyScalar(1 + 60 * dt / hd);      // slid right up to it: it backs away
        const e = Math.min(1, o.t), A = o.kind === 'saucer' ? 12 : Math.min(90, o.home.length() * 0.13), l = Math.hypot(o.home.x, o.home.z) || 1, sx = -o.home.z / l, sz = o.home.x / l, u = Math.sin(o.t * o.w) * A * e, v = Math.sin(o.t * o.w * 2) * A * 0.4 * e;     // a lazy figure of eight across the line of sight
        R.set(o.home.x + sx * u + o.off.x, o.home.y + v + o.off.y, o.home.z + sz * u + o.off.z); o.vr.copy(R).sub(o.step).divideScalar(dt);
        if (o.kind === 'drone') o.quat.slerp(_q.setFromUnitVectors(_b.set(0, 0, 1), _a.copy(R).normalize().negate()), 1 - Math.exp(-dt * 4)); else o.quat.setFromAxisAngle(_b.set(0, 1, 0), o.t * 1.3).premultiply(_q.setFromUnitVectors(_b, _a.set(o.vr.x * 0.0022, 1, o.vr.z * 0.0022).addScaledVector(R, -0.5 / (R.length() || 1)).normalize()));     // leans into its dashes, top towards the player
      } else {
        o.vr.x -= ax * dt; o.vr.y -= ay * dt; o.vr.z -= az * dt; const d = R.length() || 1, near = o.r + 75;
        if (d < near) o.vr.addScaledVector(R, 30 * dt / d); else if (d > 1000 && q.burn < 0.02 && o.vr.length() < 60) o.vr.addScaledVector(R, -2.5 * dt / d);    // never into the player, and never quite out of reach
        R.addScaledVector(o.vr, dt); o.quat.premultiply(_q.setFromAxisAngle(o.axis, o.spin * dt));
      }
      if (R.lengthSq() > LOST * LOST) L.splice(i, 1);
      o.step.subVectors(R, o.step);
    }
    if (!L.length) { this._t = 4; if (!this._won) this.group--; }                           // flew away from them: the same group again
  }

  /** The target nearest the nose, if it is near enough for the bolts to find it. */
  _pick(q) {
    let best = null, be = LASER.cone; const a = q.ax; if (!this.up) return null;
    for (const o of this.items) { const d = o.rel.length(); if (d > LASER.reach) continue; const e = Math.acos(clamp((o.rel.x * a[6] + o.rel.y * a[7] + o.rel.z * a[8]) / d, -1, 1)) - Math.atan(o.r / d); if (e < be) { be = e; best = o; } } return best;
  }
  _fire(dt, q, c) {
    this._cool -= dt; this._hint -= dt; q.lasing = false; if (!c || !c.fire) return;
    if (!this.up) { if (this._hint <= 0) { this._hint = 5; this.sim._emit('message', 'Lasers work in space, above 100 km'); } return; }
    if (this.sim.warp > 1) { this.sim.warp = 1; this.sim._emit('message', 'Normal time'); }
    q.lasing = true; if (this._cool > 0) return; this._cool = Math.max(0, this._cool + 1 / LASER.rate);
    const a = q.ax, M = LASER.mount, T = this.aim; let b = null;
    for (const s of [-1, 1]) {
      if (!(b = this._free.pop())) return; const x = M[0] * s, y = M[1], z = -M[2]; b.rel.set(a[0] * x + a[3] * y + a[6] * z, a[1] * x + a[4] * y + a[7] * z, a[2] * x + a[5] * y + a[8] * z); b.age = 0; b.target = T;
      if (T) this._lead(b, T); else b.vel.set(a[6] * 800, a[7] * 800, a[8] * 800).sub(b.rel).setLength(LASER.speed);     // both sides meet 800 m ahead
      this.bolts.push(b); this.sim._emit('laser', b, s);
    }
  }
  _lead(b, o) { const t = _a.subVectors(o.rel, b.rel).length() / LASER.speed; b.vel.copy(_a.addScaledVector(o.vr, t)).setLength(LASER.speed); }
  _bolts(dt, q) {
    const L = this.bolts;
    for (let i = L.length - 1; i >= 0; i--) {
      const b = L[i]; b.age += dt; if (b.target && b.target.alive && b.age < 1.6) { _b.copy(b.vel); this._lead(b, b.target); if (_b.angleTo(b.vel) > 0.06) { b.vel.copy(_b); b.target = null; } }
      let hit = null, bt = 2; const mx = b.vel.x * dt, my = b.vel.y * dt, mz = b.vel.z * dt;
      for (const o of this.items) {                        // swept, in the target's frame: targets have already moved
        const vx = mx - o.step.x, vy = my - o.step.y, vz = mz - o.step.z, rx = b.rel.x - o.rel.x + o.step.x, ry = b.rel.y - o.rel.y + o.step.y, rz = b.rel.z - o.rel.z + o.step.z, t = clamp(-(rx * vx + ry * vy + rz * vz) / (vx * vx + vy * vy + vz * vz + 1e-9), 0, 1);
        if ((rx + vx * t) ** 2 + (ry + vy * t) ** 2 + (rz + vz * t) ** 2 < (o.r + 1.5) ** 2 && t < bt) { bt = t; hit = o; }
      }
      b.rel.x += mx; b.rel.y += my; b.rel.z += mz;
      if (hit) this._hit(hit, b, q); if (hit || b.age > LASER.life) { L.splice(i, 1); b.target = null; this._free.push(b); }
    }
  }
  /** `mark` is the place on the target that glows afterwards. */
  _hit(o, b, q) {
    if (!o.alive) return; const S = this.sim; o.mark.copy(b.rel).sub(o.rel).clampLength(0, o.r * 0.6); const at = _a.copy(b.vel).setLength(-o.r * 0.45).add(o.mark).add(o.rel).add(q.pos); o.hot = 1; o.hp--; S._emit('zap', o, at, b.vel); if (o.hp > 0) return;
    o.alive = false; o.pos.copy(q.pos).add(o.rel); this.items.splice(this.items.indexOf(o), 1); this.hits++; S._emit('spaceKill', o);
    if (o.kind === 'rock') for (let i = 0; i < 3; i++) { const v = _b.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize(), p = this.add('chip', o.rel); p.rel.addScaledVector(v, 6); p.vr.copy(o.vr).addScaledVector(v, rnd(14, 26)); p.spin = rnd(0.6, 1.8); p.pos.copy(q.pos).add(p.rel); }
    if (!this.items.length) { this._won = true; this._t = 4; S._emit('message', o.kind === 'saucer' ? 'You got the flying saucer!' : 'All clear!'); }
  }
}

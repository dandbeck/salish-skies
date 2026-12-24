// Things on the surface that can be shot: practice barges (free flight) and monster trucks (the kids' mode),
// and the monster trucks the player can fire: thrown at the ground, they land, drive on and blow up.
import * as THREE from 'three';
import { clamp } from './sim-flight.js';

const V3 = THREE.Vector3, UP = new V3(0, 1, 0), TAU = Math.PI * 2;
const _n = new V3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _a = new V3();
const CHEER = ['Kaboom!', 'Nice shot!', 'Wow! Look at that!', 'You got one!'];
const TRUCKS = 7, SPEED = 17;
let gid = 1;

export class Ground {
  constructor(sim) { this.sim = sim; this.items = []; this.kids = false; this.barges = 0; this._t = 0; this._cheer = 0; this.count = 0; }

  reset() { this.items.length = 0; this.kids = false; this.barges = 0; this._t = 0; this.count = 0; }

  _make(kind, name, radius, half) {
    return { id: gid++, kind, name, ground: true, scale: 1, team: 1, hostile: true, civil: false, alive: true, health: 1, pos: new V3(), vel: new V3(), quat: new THREE.Quaternion(), heading: Math.random() * TAU, pitch: 0, roll: 0, speed: 0,
      P: { radius, gMax: 0 }, ax: new Float64Array(9), g: 0, half, state: 'drive', t: 0, spin: new V3(), turn: 0, wheel: 0, steer: 0, shot: false, color: gid % 6, bumps: 0, rest: new THREE.Quaternion(), limp: 0, wob: 0 };
  }

  // ------------------------------------------------------------ barges
  startRange() { this.barges = 4; for (let i = 0; i < this.barges; i++) this._barge(null); }
  _barge(o) {
    const W = this.sim.world, q = this.sim.player.pos;
    for (let k = 0; k < 60; k++) {
      const a = Math.random() * TAU, r = 2500 + Math.random() * (3500 + k * 120), x = q.x + Math.sin(a) * r, z = q.z + Math.cos(a) * r; let ok = W.isWater(x, z);
      for (let i = 0; ok && i < 8; i++) ok = W.isWater(x + Math.sin(i * 0.785) * 160, z + Math.cos(i * 0.785) * 160); if (!ok) continue;
      if (!o) { o = this._make('barge', 'Target barge', 16, 4); this.items.push(o); }
      o.id = gid++; o.alive = true; o.health = 1; o.state = 'float'; o.t = Math.random() * 9; o.pos.set(x, 3, z); o.heading = Math.random() * TAU; o.quat.setFromAxisAngle(UP, -o.heading); o.vel.set(0, 0, 0); return;
    }
  }

  // ------------------------------------------------------------ trucks fired by the player
  /** Throw a truck from the aircraft so that it comes down just short of `aim` (or simply forward when there is none). */
  fire(p, aim) {
    let o = this.items.find((i) => i.shot && !i.alive); if (!o) { if (this.items.filter((i) => i.shot).length >= 10) return null; o = this._make('truck', 'Your truck', 14, 5); o.shot = true; this._size(o, this.sim.kids ? 2.3 : 1.3); o.team = 0; o.hostile = false; this.items.push(o); }
    const a = p.ax; o.id = gid++; o.alive = true; o.state = 'fall'; o.t = 0; o.bumps = 0; o.wob = 0; o.steer = o.turn = 0; o.color = this._c = ((this._c || 0) + 1) % 6; o.quat.copy(p.quat); o.heading = p.heading;
    o.pos.set(p.pos.x - a[3] * 6 + a[6] * 8, p.pos.y - a[4] * 6 + a[7] * 8, p.pos.z - a[5] * 6 + a[8] * 8); o.vel.set(p.vel.x + a[6] * 60, p.vel.y + a[7] * 60, p.vel.z + a[8] * 60);
    if (aim) {
      const dx = aim.x - o.pos.x, dy = aim.y + o.half - o.pos.y, dz = aim.z - o.pos.z, d = Math.hypot(dx, dz) || 1, short = Math.max(0, 1 - 55 / d), T = clamp(Math.hypot(d, dy) / Math.max(230, p.speed + 90), 1.1, 9);
      o.vel.set(dx * short / T, dy / T + 6.5 * T, dz * short / T); o.heading = Math.atan2(dx, -dz);
    }
    o.spin.set(a[0] * -1.1, 0, a[2] * -1.1); return this.last = o;
  }
  _stepShot(o, h) {
    const W = this.sim.world, s = this.sim;
    if (o.state === 'fall') {
      const x0 = o.pos.x, y0 = o.pos.y, z0 = o.pos.z; o.vel.y -= 13 * h; o.pos.addScaledVector(o.vel, h); if (o.t > 14) { this._pop(o); return; }
      for (const p of s.planes) if (p.team === 1 && p.alive && p.hostile && p.pos.distanceToSquared(o.pos) < 18 * 18) { this._pop(o); s._damage(p, p.kind === 'bear' ? 0.9 : 2, o.pos.x, o.pos.y, o.pos.z, s.player); return; }
      const t = this.sweep(x0, y0, z0, o.pos.x, o.pos.y, o.pos.z, 7); if (t) { this._pop(o); return; }
      const top = W.obstacleAt(o.pos.x, o.pos.z), gh = W.heightAt(o.pos.x, o.pos.z), g = gh + o.half, near = o.pos.y - g < Math.max(30, -o.vel.y * 0.7), w = o.spin.length();
      if (near && o.vel.y < 0) { this._stand(o, 1 - Math.exp(-h * 8)); o.spin.multiplyScalar(1 - Math.min(1, h * 5)); } else if (w > 1e-3) { _q.setFromAxisAngle(_a.copy(o.spin).divideScalar(w), w * h); o.quat.premultiply(_q).normalize(); }
      if (top > gh + 3 && o.pos.y - o.half < top) { this._pop(o); return; }
      if (o.pos.y > g) return;
      if (W.isWater(o.pos.x, o.pos.z)) { o.pos.y = g; s._emit('explode', s._v(o.pos.x, 1, o.pos.z), 1.6, 'water'); this._pop(o, true); return; }
      o.pos.y = g; o.bumps++; s._emit('thud', o); const v = Math.hypot(o.vel.x, o.vel.z), k = Math.min(1, 60 / (v + 1)); o.vel.x *= k; o.vel.z *= k; o.heading = Math.atan2(o.vel.x, -o.vel.z);
      if (o.bumps < 3 && o.vel.y < -8) o.vel.y = Math.min(15, -o.vel.y * 0.24); else { o.state = 'drive'; o.t = 0; o.speed = Math.max(24, Math.min(46, v * k)); }
      return;
    }
    // driving: head for the nearest thing worth hitting, then go off
    const kid = s.kids; let best = null, bd = kid ? 1e6 : 320 * 320; for (const i of this.items) if (!i.shot && i.alive && i.state !== 'air') { const d = i.pos.distanceToSquared(o.pos); if (d < bd) { bd = d; best = i; } }
    if (best) { let e = Math.atan2(best.pos.x - o.pos.x, -(best.pos.z - o.pos.z)) - o.heading; e = Math.atan2(Math.sin(e), Math.cos(e)); o.turn = clamp(e * 3, -2.2, 2.2); if (bd < 15 * 15) { this._pop(o); return; } } else o.turn = Math.sin(o.t * 2.6) * 0.5;
    o.steer += (o.turn - o.steer) * Math.min(1, h * 6); o.heading += o.steer * h; const floor = best ? (kid ? 62 : 32) : 17; o.speed += (floor - o.speed) * Math.min(1, h * 0.8);
    o.vel.set(Math.sin(o.heading) * o.speed, 0, -Math.cos(o.heading) * o.speed); o.pos.x += o.vel.x * h; o.pos.z += o.vel.z * h; o.wheel += o.speed / (3.2 * o.scale) * h;
    const gh = W.heightAt(o.pos.x, o.pos.z), g = gh + o.half; o.pos.y += (g + Math.abs(Math.sin(o.t * 6)) * 0.7 - o.pos.y) * Math.min(1, h * 12); this._stand(o, Math.min(1, h * 7));
    if (o.t > (best ? (kid ? 16 : 9) : 4.2) || W.isWater(o.pos.x, o.pos.z) || W.obstacleAt(o.pos.x, o.pos.z) > gh + 3) this._pop(o);
  }
  _pop(o, quiet) {
    o.alive = false; o.t = 0; const s = this.sim, x = o.pos.x, y = o.pos.y, z = o.pos.z;
    if (!quiet) { s._emit('explode', s._v(x, y, z), 2, 'ground'); s._emit('explode', s._v(x + 4, y + 8, z + 3), 1.1, 'air'); } this.blast(x, y, z, 34, 1.2, true, o.vel.x, o.vel.z);
  }

  // ------------------------------------------------------------ trucks to chase
  _size(o, k) { o.scale = k; o.half = 5 * k; o.P.radius = 14 * k; }
  startTrucks() { this.kids = true; for (let i = 0; i < TRUCKS; i++) this._truck(null, i < 5); }
  _flat(x, z) {
    const W = this.sim.world, h = W.heightAt(x, z); if (h < 1 || W.isWater(x, z) || W.obstacleAt(x, z) > h + 1.5) return false;
    for (let i = 0; i < 6; i++) { const X = x + Math.sin(i * 1.047) * 45, Z = z + Math.cos(i * 1.047) * 45, g = W.heightAt(X, Z); if (Math.abs(g - h) > 9 || W.isWater(X, Z) || W.obstacleAt(X, Z) > g + 1.5) return false; }
    return true;
  }
  /** Put a truck on open ground, normally ahead of the player so there is always one to chase. */
  _truck(o, near) {
    const p = this.sim.player;
    for (let k = 0; k < 40; k++) {
      const a = p.heading + (Math.random() - 0.5) * (1.1 + k * 0.13), r = (near ? 550 : 900) + Math.random() * (900 + k * 60), x = p.pos.x + Math.sin(a) * r, z = p.pos.z - Math.cos(a) * r; if (!this._flat(x, z)) continue;
      if (!o) { o = this._make('truck', 'Monster truck', 14, 5); this._size(o, 2.3); this.items.push(o); }
      o.id = gid++; o.alive = true; o.health = 1; o.state = 'drive'; o.t = 0; o.bumps = 0; o.color = Math.floor(Math.random() * 6); o.heading = Math.random() * TAU; o.speed = SPEED; o.turn = 0; o.wob = 0; o.pos.set(x, this.sim.world.heightAt(x, z) + o.half, z); this._stand(o, 1); return true;
    }
    return false;
  }
  /** Wheels on the ground: orientation from heading and slope. */
  _stand(o, k) {
    const W = this.sim.world, x = o.pos.x, z = o.pos.z, e = 7; _n.set(W.heightAt(x - e, z) - W.heightAt(x + e, z), 2 * e, W.heightAt(x, z - e) - W.heightAt(x, z + e)).normalize();
    _q.setFromUnitVectors(UP, _n).multiply(_q2.setFromAxisAngle(UP, -o.heading)); o.quat.slerp(_q, k);
  }

  step(h) {
    for (const o of this.items) {
      o.t += h;
      if (o.kind === 'barge') {
        if (o.alive) { o.pos.y = 3 + Math.sin(o.t * 0.8) * 0.35; _q2.setFromAxisAngle(_a.set(1, 0, 0), Math.sin(o.t * 0.7) * 0.02); o.quat.setFromAxisAngle(UP, -o.heading).multiply(_q2); }
        else if (o.t > 12) this._barge(o);
        continue;
      }
      this._stepTruck(o, h);
    }
    if (this.kids) this._t -= h;
  }

  _stepTruck(o, h) {
    if (o.shot) { if (o.alive) this._stepShot(o, h); return; }
    const W = this.sim.world, p = this.sim.player;
    if (!o.alive) { if (o.t > 2.5 && this._truck(o, false)) { /* a new one rolls up */ } return; }
    if (o.state === 'air') {                              // hit: up it goes, tumbling, and down again
      o.vel.y -= 13 * h; o.pos.addScaledVector(o.vel, h); const w = o.spin.length();
      if (w > 1e-3) { _q.setFromAxisAngle(_a.copy(o.spin).divideScalar(w), w * h); o.quat.premultiply(_q).normalize(); }
      const g = W.heightAt(o.pos.x, o.pos.z) + o.half; if (o.vel.y < 0) this._stand(o, 1 - Math.exp(-h * (o.pos.y - g < 26 ? 7 : 0.6)));   // swings back on to its wheels in time to land
      if (o.pos.y <= g) {
        o.pos.y = g; this.sim._emit('thud', o); o.bumps++;
        if (o.bumps < 3 && o.vel.y < -7) { o.vel.y *= -0.38; o.spin.multiplyScalar(0.25); } else { o.state = 'limp'; o.t = 0; o.speed = Math.max(9, Math.hypot(o.vel.x, o.vel.z)); o.wob = 1; }
      }
      return;
    }
    if (o.state === 'limp' && o.t > 3.2) { this._blow(o); return; }
    // drive: wander, turning away from water, slopes and buildings
    if (o.state === 'drive') { if (p.pos.distanceToSquared(o.pos) > 3600 * 3600) { this._truck(o, false); return; } if (Math.random() < h * 0.4) o.turn = (Math.random() - 0.5) * 0.9; }
    const lim = o.state === 'limp', dx = Math.sin(o.heading), dz = -Math.cos(o.heading), ok = this._flat(o.pos.x + dx * 70, o.pos.z + dz * 70); if (!ok) o.turn = o.turn < 0 ? -1.3 : 1.3; else if (Math.abs(o.turn) > 1) o.turn *= 0.3;
    if (lim) o.turn = Math.sin(o.t * 7) * 1.1;
    o.steer += (o.turn - o.steer) * Math.min(1, h * 4); o.heading += o.steer * 0.55 * h; const v = lim ? o.speed * (1 - o.t / 6) : ok ? SPEED : SPEED * 0.55; o.speed += lim ? 0 : (v - o.speed) * Math.min(1, h * 2);
    o.vel.set(Math.sin(o.heading) * v, 0, -Math.cos(o.heading) * v); o.pos.x += o.vel.x * h; o.pos.z += o.vel.z * h; o.wheel += v / (3.2 * o.scale) * h;
    const g = W.heightAt(o.pos.x, o.pos.z) + o.half; o.pos.y += (g + Math.abs(Math.sin(o.t * 5.5 + o.id)) * (lim ? 0.9 : 0.35) - o.pos.y) * Math.min(1, h * 12); this._stand(o, Math.min(1, h * 6));
    if (lim) { _q2.setFromAxisAngle(_a.set(0, 0, 1), Math.sin(o.t * 11) * 0.03); o.quat.multiply(_q2); }
  }
  _blow(o) {
    o.alive = false; o.t = 0; const s = this.sim, x = o.pos.x, y = o.pos.y, z = o.pos.z; s._emit('explode', s._v(x, y, z), 2.1, 'ground'); s._emit('explode', s._v(x + 5, y + 7, z - 4), 1.2, 'air');
    this.count++; s.kills++; s.score = this.count; s._emit('kill', o, true);
    s._emit('message', this.count === 5 ? 'Five monster trucks!' : this.count === 10 ? 'Ten monster trucks! You are a super pilot!' : this.count === 20 ? 'Twenty monster trucks! Unbelievable!' : CHEER[this._cheer++ % CHEER.length]);
  }

  /** Damage from a weapon. Trucks take off; barges sink when their health is gone. */
  hit(o, amt, byPlayer, dirx = 0, dirz = 0) {
    if (!o.alive) return; const s = this.sim;
    s._emit('hit', o, s._v(o.pos.x, o.pos.y + 2, o.pos.z), byPlayer);
    if (o.kind === 'truck') {
      if (o.state === 'limp') return; o.health -= amt; if (o.health > 0) return; o.health = 1;
      const l = Math.hypot(dirx, dirz) || 1, up = o.state === 'air' ? 17 : 34 + Math.random() * 9; if (o.state === 'air' && o.bumps) return;
      o.state = 'air'; o.t = 0; o.bumps = 0; o.vel.set(o.vel.x * 0.6 + dirx / l * 9, up, o.vel.z * 0.6 + dirz / l * 9);
      const dx = Math.sin(o.heading), dz = -Math.cos(o.heading), k = (Math.random() < 0.5 ? -1 : 1) * (2.2 + Math.random() * 1.6); if (Math.random() < 0.5) o.spin.set(-dz * k, 0.5, dx * k); else o.spin.set(dx * k, 0.7, dz * k);       // somersault or barrel roll
      s._emit('explode', s._v(o.pos.x, o.pos.y - 3, o.pos.z), 0.9, 'ground'); s._emit('launch', o); return;
    }
    o.health -= amt; if (o.health > 0) return; o.health = 0; o.alive = false; o.t = 0; s._emit('explode', s._v(o.pos.x, o.pos.y + 2, o.pos.z), 2.2, 'ground'); s._emit('explode', s._v(o.pos.x + 7, o.pos.y, o.pos.z + 5), 1.2, 'water'); if (byPlayer) { s.kills++; s.score += 50; } s._emit('kill', o, byPlayer); s._emit('message', 'Good hit');
  }

  /** First thing touched by a moving point; extra widens the test. */
  sweep(x0, y0, z0, x1, y1, z1, extra) {
    const vx = x1 - x0, vy = y1 - y0, vz = z1 - z0, L = vx * vx + vy * vy + vz * vz + 1e-9;
    for (const o of this.items) { if (!o.alive || o.shot || o.state === 'limp') continue; const rx = x0 - o.pos.x, ry = y0 - o.pos.y, rz = z0 - o.pos.z, t = clamp(-(rx * vx + ry * vy + rz * vz) / L, 0, 1), a = rx + vx * t, b = ry + vy * t, c = rz + vz * t, R = o.P.radius * 0.7 + extra; if (a * a + b * b + c * c < R * R) return o; }
    return null;
  }
  blast(x, y, z, r, amt, byPlayer, vx, vz) { for (const o of this.items) if (o.alive && !o.shot && o.state !== 'limp') { const d = Math.hypot(o.pos.x - x, o.pos.y - y, o.pos.z - z); if (d < r + o.P.radius * 0.6) this.hit(o, amt, byPlayer, vx, vz); } }
}

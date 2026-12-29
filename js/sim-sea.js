// Under water: how the Puffin swims, and the animals. No DOM, no rendering.
import * as THREE from 'three';
import { clamp, smooth, wrapPi, setHPR, derive, G } from './sim-flight.js';

const { sin, cos, min, max, abs, hypot, atan2, asin, exp, sqrt, random, PI } = Math, V3 = THREE.Vector3, TAU = PI * 2;
export const TOP = -1.5;                                   // closest to the surface while swimming
export const CRUISE = 44, SPRINT = 74;                    // m/s
/** Sea landing in realistic mode: faster than 200 km/h, steeper or more tilted than this and it breaks up. */
export const SAFE = { speed: 56, sink: 5.5, roll: 0.42, pitch: -0.12 };
export const BROKE = { speed: (v) => `You hit the water at ${v} km/h and the Puffin broke up. Touch down below 200 km/h.`, tilt: () => 'A wing dug in and the Puffin broke up. Keep the wings level when you touch down.', sink: () => 'You came down too steeply and the Puffin broke up. Level off just above the water.' };
export const LIFTOFF = 42;                                 // m/s on the water before the wings will carry it

/** One step under water. The craft goes where the nose points; let go and it levels its wings. sea: Sea, bed: Seabed. */
export function stepSwim(p, h, pitch, roll, yaw, bed) {
  const s = p.stick, k = 1 - exp(-h / 0.09); s.p += (pitch - s.p) * k; s.r += (roll - s.r) * k; s.y += (yaw - s.y) * k; s.nx = 0;
  const thr = p.throttle, want = thr <= 0.9 ? thr / 0.9 * CRUISE : CRUISE + (thr - 0.9) * 10 * (SPRINT - CRUISE), v = p.vel, a = p.ax;
  p.ab = 0; p.spool += (thr - p.spool) * (1 - exp(-h / 0.4)); p.rpm = 0.3 + 0.7 * p.spool; p.brake = p.stall = p.flaps = 0; p.gear = max(0, p.gear - h); p.gearDown = false;
  // steering
  const V = p.speed, grip = 0.55 + 0.45 * min(1, V / 25); let hd = p.heading, pt = p.pitch, rl = p.roll;
  rl += clamp((s.r * 1.05 - rl) * 3.4, -2.6, 2.6) * h;
  let q = s.p * (0.5 + 0.5 * abs(s.p)) * 1.25 * grip, r = (sin(rl) * 0.85 + s.y * 0.7) * grip;
  if (q > 0) r += q * sin(rl) * 0.7;                       // pulling in a bank tightens the turn
  q *= q > 0 ? max(cos(rl), 0.3) : 1;
  if (abs(pitch) < 0.05) q -= pt * (abs(pt) < 0.12 ? 0.8 : 0.28);                   // hands off: drift back to level
  // look ahead and nose up over what is coming, more firmly the closer it is
  const y0 = p.pos.y; let up = 0; for (const t of [0.45, 0.9, 1.5]) { const x = p.pos.x + v.x * t, z = p.pos.z + v.z * t, c = y0 + v.y * t - bed.bedAt(x, z) - 3; if (c < 0) up = max(up, min(1, -c / 9 + 0.15) * (1.6 - t * 0.6)); }
  if (up > 0 && V > 8) q = max(q, up * 1.15 * (pt > 1 ? 0 : 1));
  pt = clamp(pt + q * h, -1.35, 1.35); hd += r / max(0.45, cos(pt)) * h;
  setHPR(p.quat, hd, pt, rl);
  // speed: water stops a dive from the air within a second or two
  derive(p); const f = v.x * a[6] + v.y * a[7] + v.z * a[8], side = 1 - exp(-h * 3.2), dv = want - f, acc = clamp(dv, -26, 30) * 0.95 + (dv < -20 ? dv * 1.1 : 0), nf = f + acc * h;
  v.x += (a[6] * f - v.x) * side; v.y += (a[7] * f - v.y) * side; v.z += (a[8] * f - v.z) * side; const g = nf - f; v.x += a[6] * g; v.y += a[7] * g; v.z += a[8] * g;
  p.pos.x += v.x * h; p.pos.y += v.y * h; p.pos.z += v.z * h; p.accX = p.accY = p.accZ = 0; p.g += (1 + V * abs(q) / G * 0.4 - p.g) * k; p.aoa = p.slip = 0;
  p.surf.ail = s.r; p.surf.rud = s.y; p.surf.ele = s.p; derive(p);
}

/** One step afloat, like a flying boat. Slow, it sits deep and pushes a hill of water; past the hump it rises and skims, and the drag drops away.
 *  easy gives a little more push. Returns true when it lifts off. */
export function stepFloat(p, h, pitch, roll, yaw, brake, easy, water) {
  const s = p.stick, k = 1 - exp(-h / 0.1); s.p += (pitch - s.p) * k; s.r += (roll - s.r) * k; s.y += (yaw - s.y) * k; s.nx = 0; p.float += h;
  p.ab = 0; p.spool += (p.throttle - p.spool) * (1 - exp(-h / 0.5)); p.rpm = 0.35 + 0.65 * p.spool; p.stall = 0; p.gear = max(0, p.gear - h); p.gearDown = false; p.brake = 0; p.flaps += clamp(0.5 - p.flaps, -h, h) * 0.6;
  let V = hypot(p.vel.x, p.vel.z); const t = p.spool, plane = smooth(V, 11, 24), hump = exp(-(((V - 13) / 6) ** 2));
  let a = 7.8 * (easy ? 1.2 : 1) * t * t - (V > 0.05 ? 0.5 + V * 0.05 : 0) - 4.1 * hump * min(1, V / 6) - 0.0011 * V * V; if (t < 0.25) a -= 2.6 * plane; if (brake) a -= 5 * min(1, V / 4);
  if (p.unport > 0) { p.unport -= h; if (V > 24) a = min(a, -(V - 21) * 2.6); }       // just surfaced: the water clinging to it takes the speed
  V = max(0, V + a * h);
  const turn = (s.r * 0.8 + s.y) * (V < 11 ? 0.10 + V * 0.045 : 0.60 * 11 / max(V, 11)); let hd = p.heading + turn * h;
  const x = p.pos.x + sin(hd) * V * h, z = p.pos.z - cos(hd) * V * h, L = 7; if (water(x + sin(hd) * L, z - cos(hd) * L)) { p.pos.x = x; p.pos.z = z; } else { V *= exp(-h * 6); hd += (s.r || s.y || 0.4) * h * 0.5; }      // nose on the beach
  const lift = smooth(V, 14, LIFTOFF + 4), bob = (sin(p.float * 1.3) * 0.13 + sin(p.float * 2.1 + 1) * 0.07) * (1 - plane) + sin(p.float * 9) * 0.05 * plane, rest = 0.22 + 0.55 * lift + bob;
  p.skV += ((rest - p.pos.y) * 26 - p.skV * 5.2) * h; p.pos.y += p.skV * h; const y = p.vel; y.set(sin(hd) * V, p.skV, -cos(hd) * V);
  const up = 0.02 + 0.10 * hump * t + 0.035 * plane + max(0, s.p) * 0.13 * smooth(V, 22, 40) + clamp(p.skV, -4, 9) * 0.05 * min(1, p.unport > 0 ? 1.6 : 0.4) + sin(p.float * 1.1) * 0.012 * (1 - plane), g = 1 - exp(-h * 4.5); setHPR(p.quat, hd, p.pitch + (up - p.pitch) * g, p.roll + (s.r * 0.13 * plane + sin(p.float * 0.9) * 0.02 * (1 - plane) - p.roll) * g); derive(p);
  p.surf.ail = s.r; p.surf.rud = s.y; p.surf.ele = s.p; p.g += (1 - p.g) * k; p.aoa = p.slip = 0; p.accX = p.accY = p.accZ = 0; p.agl = max(0, p.pos.y); p.groundY = 0;
  return p.unport <= 0 && (V > LIFTOFF && pitch > 0.12 || V > LIFTOFF + 14);
}

/* ---------- animals ---------- */
// len in metres; depth: where the group likes to be; floor: least water it needs; near: how close counts as seen
export const KINDS = {
  orca: { n: 5, len: 7.2, speed: 9, turn: 0.55, depth: [7, 34], floor: 24, leap: 13.5, gap: 1.5, near: 75, name: 'Orcas', fact: 'The biggest dolphins. Families stay together for life' },
  humpback: { n: 2, len: 14, speed: 5.5, turn: 0.28, depth: [10, 45], floor: 34, leap: 13, gap: 1.2, near: 85, name: 'Humpback whales', fact: 'They sing, and one song can last 20 minutes' },
  blue: { n: 1, len: 25, speed: 7, turn: 0.16, depth: [26, 70], floor: 70, gap: 1, near: 110, name: 'Blue whale', fact: 'The biggest animal that has ever lived' },
  dolphin: { n: 7, len: 2.4, speed: 13, turn: 1.3, depth: [4, 18], floor: 14, leap: 10.5, gap: 1.6, near: 55, name: 'White-sided dolphins', fact: 'They surf the waves that big whales make' },
  shark: { n: 2, len: 4.4, speed: 4, turn: 0.5, depth: [55, 160], hug: 9, floor: 60, gap: 4, near: 50, name: 'Sixgill sharks', fact: 'They live in the deep here. Most sharks have five gills, these have six' },
  turtle: { n: 2, len: 2.1, speed: 2.6, turn: 0.5, depth: [6, 22], floor: 14, gap: 3, near: 40, name: 'Leatherback turtles', fact: 'They swim across the whole Pacific to eat jellyfish' },
  ray: { n: 4, len: 4.6, speed: 5, turn: 0.45, depth: [12, 40], floor: 22, gap: 1.5, near: 50, name: 'Manta rays', fact: 'Visitors from warm seas. They fly under water, just like you' },
  octopus: { n: 1, len: 4.5, speed: 0, turn: 0.2, depth: [10, 60], hug: 1.3, floor: 12, gap: 1, near: 32, name: 'Giant Pacific octopus', fact: 'Three hearts, nine brains and blue blood' },
  jelly: { n: 16, len: 1.7, speed: 0.35, turn: 0.1, depth: [14, 60], floor: 25, gap: 4, near: 35, name: 'Lion\'s mane jellyfish', fact: 'Their tentacles can be longer than a blue whale' },
};
const ORDER = Object.keys(KINDS);

export class Sea {
  constructor(sim, bed) { this.sim = sim; this.bed = bed; this.groups = []; this.list = []; this.found = new Set(); this.called = 0; this.t = 0; this.ready = false; this._o = { x: 0, y: 0, z: 0 }; }
  get total() { return ORDER.length; }
  /** Called once a frame. */
  update(dt) {
    const p = this.sim.player; this.t += dt; if (this.called > 0) this.called -= dt;
    const ok = this.bed.ensure(p.pos.x, p.pos.z, 1600); if (!this.ready) { if (!ok) return; this.ready = true; this._stock(); }
    for (const g of this.groups) this._group(g, dt, p);
    if (p.wet) this._spot(p);
  }
  _stock() {
    const set = ['orca', 'humpback', 'blue', 'dolphin', 'shark', 'turtle', 'ray', 'octopus', 'jelly', 'turtle', 'octopus', 'dolphin'];
    set.forEach((kind, i) => {
      const K = KINDS[kind], g = { kind, K, hd: random() * TAU, y: -20, x: 0, z: 0, w: random() * 9, tick: random(), leapT: 6 + random() * 18, placed: false, m: [] };
      for (let q = 0; q < K.n; q++) { const calf = (kind === 'orca' || kind === 'humpback') && q === K.n - 1, a = { g, i: q, kind, K, size: calf ? 0.48 : kind === 'jelly' ? 0.45 + random() * 0.9 : 0.88 + random() * 0.24, pos: new V3(), vel: new V3(), quat: new THREE.Quaternion(), hd: 0, pt: 0, rl: 0, bend: 0, ph: random() * TAU, seed: random(), leap: 0, ox: 0, oy: 0, oz: 0 }; const r = q ? K.len * K.gap * (0.7 + 0.42 * q ** 0.75) : 0, b = q * 2.4 + 0.6; a.ox = sin(b) * r; a.oz = abs(cos(b)) * r * 0.9 + (q ? K.len * 0.3 : 0); a.oy = q ? (random() - 0.5) * K.len * 0.9 : 0; if (calf) { a.ox = K.len * 0.42; a.oz = K.len * 0.2; a.oy = K.len * 0.12; } if (kind === 'jelly') { a.ox = (random() - 0.5) * 70; a.oz = (random() - 0.5) * 70; a.oy = (random() - 0.5) * 34; } g.m.push(a); this.list.push(a); }
      this.groups.push(g); this._place(g, i, true);
    });
  }
  /** Put a group somewhere that suits it: near the player at the start, later just out of sight and mostly ahead. */
  _place(g, i, first) {
    const p = this.sim.player, K = g.K, near = first ? [90, 420] : [330, 560];
    for (let q = 0; q < 26; q++) {
      const b = p.heading + (random() - 0.5) * (first ? 3.4 : 2.6 + q * 0.15), r = near[0] + (near[1] - near[0]) * (first ? (i % 5 + random()) / 5 : random()) + q * 14, x = p.pos.x + sin(b) * r, z = p.pos.z - cos(b) * r, d = -this.bed.bedAt(x, z);
      if (d < K.floor || K.hug && d > K.depth[1] + 25) continue; if (K.speed > 3 && min(-this.bed.bedAt(x + 90, z), -this.bed.bedAt(x - 90, z), -this.bed.bedAt(x, z + 90), -this.bed.bedAt(x, z - 90)) < K.floor * 0.5) continue;
      g.x = x; g.z = z; g.y = this._level(g, x, z); g.hd = b + PI * (0.5 + random()); g.placed = true;
      for (const a of g.m) { this._slot(a); a.pos.copy(this._o); if (K.hug && !K.speed) a.pos.y = this.bed.bedAt(a.pos.x, a.pos.z) + K.hug; a.hd = g.hd; a.pt = a.rl = a.leap = 0; a.vel.set(sin(g.hd) * K.speed, 0, -cos(g.hd) * K.speed); setHPR(a.quat, a.hd, 0, 0); }
      return;
    }
    g.placed = false; g.tick = 2;                          // nowhere suitable: try again later
  }
  _level(g, x, z) { const K = g.K, b = this.bed.bedAt(x, z); if (K.hug) return b + K.hug; const w = K.depth[0] + (K.depth[1] - K.depth[0]) * (0.5 + 0.5 * sin(this.t * 0.045 + g.w)); return max(-w, b + K.len * 0.55 + 5); }
  _slot(a) { const g = a.g, c = cos(g.hd), s = sin(g.hd), o = this._o; o.x = g.x + c * a.ox - s * a.oz; o.z = g.z + s * a.ox + c * a.oz; o.y = min(g.y + a.oy + sin(this.t * 0.3 + a.ph) * a.K.len * 0.12, -a.K.len * a.size * 0.22 - 1); return o; }

  /** The Puffin's sonar: whales and dolphins come to say hello. */
  call() { if (this.called > 14) return; this.called = 26; this.sim._emit('ping', this.sim.player.pos); }

  _group(g, dt, p) {
    const K = g.K; g.tick -= dt; if (!g.placed) { if (g.tick <= 0) this._place(g, 0, false); return; }
    const dx = p.pos.x - g.x, dz = p.pos.z - g.z, d = hypot(dx, dz); if (d > 1050) { this._place(g, 0, false); return; }
    const social = K.leap || g.kind === 'blue' || g.kind === 'turtle' || g.kind === 'ray', calls = this.called > 0 && social && p.wet, tag = p.wet && social && p.speed < 34 && d < 150;
    if (K.speed) {
      let want = g.hd + (sin(this.t * 0.11 + g.w) + sin(this.t * 0.047 + g.w * 3)) * 0.5, y = this._level(g, g.x, g.z);
      if (calls && d > 48 || tag && d > 60) { want = atan2(dx, -dz); y = clamp(p.pos.y + 3, -90, -K.depth[0]); } else if (calls || tag) { want = p.heading; y = clamp(p.pos.y + 2, -90, -K.depth[0]); }   // swim over, then alongside
      if (g.tick <= 0) { // steer round shallows
        g.tick = 0.35; g.turn = 0; const L = 40 + K.len * 5, F = K.floor * 0.55; for (const [b, t] of [[0, 1], [0.7, -1.4], [-0.7, 1.4]]) if (-this.bed.bedAt(g.x + sin(g.hd + b) * L, g.z - cos(g.hd + b) * L) < F) g.turn += t;
      }
      if (g.turn) want = g.hd + clamp(g.turn, -1.6, 1.6); g.hd += clamp(wrapPi(want - g.hd), -1, 1) * K.turn * 0.7 * dt;
      const V = K.speed * (calls && d > 48 ? 2.1 : calls || tag ? clamp(p.speed / K.speed, 0.6, 2) : 1); g.x += sin(g.hd) * V * dt; g.z -= cos(g.hd) * V * dt; g.y += clamp(max(y, this.bed.bedAt(g.x, g.z) + K.len * 0.5 + 3) - g.y, -V * 0.4, V * 0.4) * min(1, dt * 1.5); g.V = V;
    }
    if (K.leap) { g.leapT -= dt * (d < 260 ? 1.6 : 1); if (g.leapT <= 0) { g.leapT = 9 + random() * 20; const a = g.m[(random() * g.m.length) | 0]; if (a.pos.y > -42 && !a.leap && -this.bed.bedAt(a.pos.x, a.pos.z) > 14) { a.leap = 1; a.lt = 0; } } }
    for (const a of g.m) this._animal(a, dt, p);
  }

  _animal(a, dt, p) {
    const K = a.K, L = K.len * a.size, v = a.vel;
    if (a.kind === 'octopus') { a.pos.y += (this.bed.bedAt(a.pos.x, a.pos.z) + K.hug - a.pos.y) * min(1, dt * 3); a.ph += dt * 0.7; a.hd += sin(this.t * 0.13 + a.seed * 9) * 0.05 * dt; setHPR(a.quat, a.hd, 0, 0); return; }
    if (a.kind === 'jelly') { const o = this._slot(a); a.ph += dt * (1.5 + a.seed * 0.7); const y = o.y + sin(a.ph) * 0.25; a.pos.x += (o.x - a.pos.x) * dt * 0.2; a.pos.z += (o.z - a.pos.z) * dt * 0.2; a.pos.y += (max(y, this.bed.bedAt(a.pos.x, a.pos.z) + 5) - a.pos.y) * dt * 0.8; setHPR(a.quat, a.seed * 6, sin(this.t * 0.2 + a.seed * 20) * 0.2, cos(this.t * 0.17 + a.seed * 30) * 0.2); return; }
    if (a.leap === 1) { // run up to the surface
      a.lt += dt; a.pt += clamp(1.02 - a.pt, -1, 1) * dt * 2.2; const V = K.leap * min(1.1, 0.5 + a.lt * 0.7), c = cos(a.pt); v.x = sin(a.hd) * c * V; v.y = sin(a.pt) * V; v.z = -cos(a.hd) * c * V; a.rl *= exp(-dt * 2); a.ph += dt * 5; if (a.lt > 9) a.leap = 0;
      if (a.pos.y > -L * 0.2 && a.leap) { a.leap = 2; a.spin = (random() - 0.5) * 2.4; this.sim._emit('splash', a.pos, 0.5 + L * 0.06, 'animal'); }
    } else if (a.leap === 2) { // in the air: gravity decides
      v.y -= G * dt; const V = hypot(v.x, v.z); a.pt += (atan2(v.y, V) - a.pt) * min(1, dt * 2.4); a.rl += a.spin * dt; if (a.pos.y < -L * 0.12 && v.y < 0) { a.leap = 3; a.lt = 0; this.sim._emit('splash', a.pos, 0.8 + L * 0.13, 'animal'); }
    } else {
      const o = this._slot(a), dx = o.x - a.pos.x, dy = o.y - a.pos.y, dz = o.z - a.pos.z, far = hypot(dx, dz); let want = far > L * 0.4 ? atan2(dx, -dz) : a.g.hd; const ahead = dx * sin(a.hd) - dz * cos(a.hd); let V = clamp((a.g.V || K.speed) + ahead * 0.35, K.speed * 0.45, (a.g.V || K.speed) * 1.7); if (ahead < 0 && far < L * 3) want = a.g.hd;
      const qx = p.pos.x - a.pos.x, qz = p.pos.z - a.pos.z, qy = p.pos.y - a.pos.y, q = hypot(qx, qy, qz), R = L * 0.5 + 7; if (q < R && p.wet) want = atan2(-qx, qz);                       // make room for the Puffin
      const e = wrapPi(want - a.hd), r = clamp(e * 1.4, -K.turn, K.turn); a.hd += r * dt; a.bend += (r / K.turn - a.bend) * min(1, dt * 2); a.rl += (r * 0.5 - a.rl) * min(1, dt * 1.6);
      let y = dy; const b = this.bed.bedAt(a.pos.x + sin(a.hd) * L, a.pos.z - cos(a.hd) * L) + L * 0.35 + 1.5; y = max(y, b - a.pos.y); a.pt += (clamp(y / (L * 2.5), -0.55, 0.55) - a.pt) * min(1, dt * (a.leap === 3 ? 2 : 1.1)); if (a.leap === 3 && (a.lt += dt) > 2.5) a.leap = 0;
      const c = cos(a.pt), k = 1 - exp(-dt * 1.8); v.x += (sin(a.hd) * c * V - v.x) * k; v.y += (sin(a.pt) * V - v.y) * k; v.z += (-cos(a.hd) * c * V - v.z) * k; a.ph += dt * (1.1 + 1.6 * V / K.speed) * 3.2 / sqrt(L + 1.5);
    }
    a.pos.x += v.x * dt; a.pos.y += v.y * dt; a.pos.z += v.z * dt; if (a.leap !== 2 && a.leap !== 1) a.pos.y = min(a.pos.y, -L * 0.14 - 0.4);
    const fl = this.bed.bedAt(a.pos.x, a.pos.z) + L * 0.22; if (a.pos.y < fl) { a.pos.y += min(fl - a.pos.y, 4) * min(1, dt * 9); if (v.y < 0) v.y *= 0.5; } setHPR(a.quat, a.hd, a.pt, a.rl);
  }

  /** First good look at each kind of animal goes into the log. */
  _spot(p) {
    const f = p.ax; for (const a of this.list) { if (this.found.has(a.kind) || !a.g.placed) continue; const x = a.pos.x - p.pos.x, y = a.pos.y - p.pos.y, z = a.pos.z - p.pos.z, d = hypot(x, y, z); if (d < a.K.near && (x * f[6] + y * f[7] + z * f[8]) > d * 0.72) { this.found.add(a.kind); this.sim._emit('spotted', a.K, a.kind); return; } }
  }
}

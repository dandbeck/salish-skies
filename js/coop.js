// Two-player co-op, simulation side: no DOM, no network library. A Coop object sits on sim.coop while mode is 'coop'.
// Each player flies their own aircraft. The host also owns bandits, waves and enemy missiles; the guest shows copies of them.
// Whoever fired a round decides whether it hit: hits on bandits go to the host, hits on the guest's aircraft go to the guest.
// Everything that arrives passes through parse(), which rebuilds the message from checked numbers and drops the rest.
import { G, clamp, derive, setHPR, rotate } from './sim-flight.js';
import { lookAhead, flyAi, flyPath } from './sim-ai.js';
import { WEAPONS, ORDER } from './sim-weapons.js';
import * as THREE from 'three';

/** Raise when messages change meaning: both players must match. */
export const PROTO = 2;
export const RATE = 0.05, MAX_TEXT = 12000;
const QUIET = 3, GONE = 20, DOWN = 3.5, SHIELD = 5, LEAD_IN = 12;
const PAIR = [2, 3, 4, 4, 5, 6, 6], SOLO = [1, 2, 2, 3, 3, 4, 4], DIFF = ['easy', 'normal', 'ace'];
const ALIVE = 1, FIRE = 2, GROUND = 4, SAFE = 8, AWAY = 16;

// ---------------------------------------------------------------- wire format
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100, r4 = (x) => Math.round(x * 1e4) / 1e4;
/** x y z  vx vy vz  qx qy qz qw  g throttle ab gear brake health flags */
const ROW = [[-4e5, 4e5], [-1000, 8e4], [-4e5, 4e5], [-3000, 3000], [-3000, 3000], [-3000, 3000], [-1, 1], [-1, 1], [-1, 1], [-1, 1], [-15, 15], [0, 1], [0, 1], [0, 1], [0, 1], [0, 1], [0, 31]];
const MROW = [[1, 1e9], [0, ORDER.length - 1], ...ROW.slice(0, 6), [-2, 1e9], [-2, 1e9], [0, 1]];   // id weapon, position, velocity, owner target burning
const num = (v, lo, hi) => typeof v === 'number' && v >= lo && v <= hi;                             // NaN and Infinity fail both
const int = (v, lo, hi) => num(v, lo, hi) && Number.isInteger(v);
const row = (a, spec) => { if (!Array.isArray(a) || a.length !== spec.length) return false; for (let i = 0; i < spec.length; i++) if (!num(a[i], spec[i][0], spec[i][1])) return false; return true; };
const plane = (a) => row(a, ROW) && Number.isInteger(a[16]) && Math.abs(a[6] * a[6] + a[7] * a[7] + a[8] * a[8] + a[9] * a[9] - 1) < 0.01;
const rows = (l, n, ok) => Array.isArray(l) && l.length <= n && l.every(ok);
const CHECK = {
  hello: (m) => int(m.v, 0, 1e6) && { v: m.v },
  ver: (m) => int(m.v, 0, 1e6) && { v: m.v },
  full: () => ({}), bye: () => ({}),
  start: (m) => int(m.r, 1, 1e6) && DIFF.includes(m.d) && typeof m.f === 'boolean' && typeof m.tm === 'string' && /^[a-z]{3,10}$/.test(m.tm) && num(m.w, 0, 1) && typeof m.x === 'boolean' && typeof m.at === 'string' && /^[a-z]{3,10}$/.test(m.at) && { r: m.r, d: m.d, f: m.f, tm: m.tm, w: m.w, x: m.x, at: m.at },
  s: (m) => int(m.n, 1, 1e9) && num(m.c, 0, 1e9) && plane(m.p)
    && rows(m.b, 16, (b) => Array.isArray(b) && b.length === 18 && int(b[17], 1, 1e9) && plane(b.slice(0, 17)))
    && rows(m.m, 40, (q) => row(q, MROW) && Number.isInteger(q[1]))
    && Array.isArray(m.k) && m.k.length === 5 && m.k.every((v) => num(v, 0, 1e7)) && { n: m.n, c: m.c, p: m.p, b: m.b, m: m.m, k: m.k },
  ping: (m) => num(m.a, 0, 1e9) && { a: m.a },
  pong: (m) => num(m.a, 0, 1e9) && num(m.b, 0, 1e9) && { a: m.a, b: m.b },
  hit: (m) => int(m.id, 1, 1e9) && num(m.a, 0, 100) && { id: m.id, a: m.a },
  dmg: (m) => num(m.a, 0, 2) && { a: m.a, n: int(m.n, 0, 1e6) ? m.n : 0 },
  kill: (m) => int(m.id, 1, 1e9) && int(m.by, 0, 2) && typeof m.g === 'boolean' && { id: m.id, by: m.by, g: m.g },
  fl: (m) => int(m.id, 0, 1e9) && { id: m.id },
  bm: (m) => int(m.id, 1, 1e9) && row([m.x, m.y, m.z], ROW.slice(0, 3)) && { id: m.id, x: m.x, y: m.y, z: m.z },
  wave: (m) => int(m.n, 1, 1e5) && int(m.k, 1, 16) && { n: m.n, k: m.k },
  clear: (m) => int(m.n, 1, 1e5) && { n: m.n },
  // 1 v 1, see duel.js
  merge: (m) => int(m.n, 1, 1e6) && row([m.x, m.y, m.z], ROW.slice(0, 3)) && num(m.h, -7, 7) && int(m.a, 0, 1e6) && int(m.b, 0, 1e6) && { n: m.n, x: m.x, y: m.y, z: m.z, h: m.h, a: m.a, b: m.b },
  end: (m) => int(m.a, 0, 1e6) && int(m.b, 0, 1e6) && { a: m.a, b: m.b },
  again: () => ({}),
};
/** Text from the other player -> a clean message, or null. */
export function parse(text) {
  if (typeof text !== 'string' || text.length > MAX_TEXT) return null;
  let m; try { m = JSON.parse(text); } catch { return null; }
  if (!m || typeof m !== 'object' || typeof m.t !== 'string' || !Object.hasOwn(CHECK, m.t)) return null;
  const o = CHECK[m.t](m); if (!o) return null;
  o.t = m.t; if (o.r === undefined) o.r = int(m.r, 0, 1e6) ? m.r : 0; return o;
}

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
export const pack = (p, flags) => [r1(p.pos.x), r1(p.pos.y), r1(p.pos.z), r2(p.vel.x), r2(p.vel.y), r2(p.vel.z), r4(p.quat.x), r4(p.quat.y), r4(p.quat.z), r4(p.quat.w), r2(clamp(p.g, -15, 15)), r2(clamp(p.throttle, 0, 1)), r2(clamp(p.ab, 0, 1)), r2(clamp(p.gear, 0, 1)), r2(clamp(p.brake, 0, 1)), r2(clamp(p.health, 0, 1)), flags];

export class Coop {
  /** send(object, droppable) delivers to the other player; clock() is real time in seconds. */
  constructor({ host, send, clock, foes = true, round = 1 }) {
    this.host = host; this.out = send; this.clock = clock; this.foes = foes; this.round = round; this.sim = null;
    this.away = false;                                              // paused or in the background: autopilot, out of the fight
    this.wing = null; this.wingSafe = false; this.solo = false; this.mine = 0; this.theirs = 0; this.ping = 0; this.onGone = null;
    this.duel = false; this.who = 'wingman'; this.arms = ['ir', 'radar', 'rkt'];                       // weapons carried
    this.t = 0; this.off = 0; this.rtt = 9; this.synced = false; this.seq = 0; this.seen = 0; this.heard = 0; this.quiet = false;
    this.acc = 0; this.pingT = 0; this.deadT = 0; this.safe = 0; this.waveT = LEAD_IN; this.asT = 0; this.holdT = 0; this.budget = 12; this.nag = 9; this.echo = false;
    this.foe = new Map(); this.msl = new Map(); this.dead = new Set(); this.pend = new Map(); this.ctr = null;
  }
  send(m, drop) { if (this.solo) return; m.r = this.round; this.out(m, drop); }

  /** Called at the end of Sim.start. */
  begin(sim) { this.sim = sim; this.t = this.heard = this.clock(); this.safe = SHIELD; this.home = { ...sim._opts.spawn }; }

  // ---------------------------------------------------------------- called by Sim.update
  pre(dt) { this.t = this.clock() - dt; this.budget = Math.min(12, this.budget + dt * 12); }
  sub(h) { this.t += h; }
  post(dt) {
    const s = this.sim, q = s.player; this.t = this.clock();
    if (!q.alive) { this.deadT += dt; if (this.deadT > this._patience()) this.respawn(); }
    if (this.solo) return;
    for (const [id, a] of this.pend) this.send({ t: 'hit', id, a: Math.min(100, r4(a)) }); this.pend.clear();
    this.acc += dt; if (this.acc >= RATE - 1e-4) { this.acc = this.acc > RATE * 3 ? 0 : this.acc - RATE; this._sendState(); }
    this.pingT -= dt; if (this.pingT <= 0) { this.pingT = 1; this.send({ t: 'ping', a: this.clock() }, true); }
    const age = this.t - this.heard; if (!this.wing && (this.nag += dt) > 12) { this.nag = 0; s._emit('message', 'Waiting for your ' + this.who); }
    if (this.wing && age > QUIET && !this.quiet) { this.quiet = true; s._emit('message', 'No signal from your ' + this.who); }
    if (age > (this.wing ? GONE : 120)) { const f = this.onGone; this.drop(`Lost your ${this.who}. Flying on alone`); f?.(); }
  }
  _patience() { return DOWN; }
  _counts() { const s = this.sim; return [s.wave, Math.round(s.score), s.kills, this.mine, this.theirs]; }
  /** Look at a snapshot before it is used; false leaves the picture as it is. */
  _accept() { return true; }
  _wingDown() { this.sim._emit('message', 'Your wingman is down'); }
  get holdFire() { return false; }
  shield() { return this.away || this.sim.time < this.safe; }

  // ---------------------------------------------------------------- sending
  _code(p) { if (!p) return 0; const me = this.host ? -1 : -2; return p === this.sim.player ? me : p === this.wing ? -3 - me : p.nid || 0; }   // -1 host, -2 guest, else bandit id
  _sendState() {
    const s = this.sim, q = s.player, b = [], m = [], fl = (p, x) => (p.alive ? ALIVE : 0) | (p.firing ? FIRE : 0) | (p.onGround ? GROUND : 0) | (x ? SAFE : 0);
    if (this.host) for (const p of s.planes) if (p.team === 1 && p.alive && !p.wing && b.length < 16) { const a = pack(p, fl(p, false)); a.push(p.nid); b.push(a); }
    for (const x of s.missiles) if (!x.remote && m.length < 40) m.push([x.id, Math.max(0, ORDER.findIndex((k) => WEAPONS[k] === x.w)), r1(x.pos.x), r1(x.pos.y), r1(x.pos.z), r1(x.vel.x), r1(x.vel.y), r1(x.vel.z), this._code(x.owner), this._code(x.target), x.burning ? 1 : 0]);
    this.send({ t: 's', n: ++this.seq, c: this.t, p: pack(q, fl(q, this.shield()) | (this.away ? AWAY : 0)), b, m, k: this._counts() }, true);
  }
  /** A round or missile of ours reached an aircraft that lives on the other machine. */
  hit(p, amt, owner) {
    if (p === this.wing) { if (this.host && !this.wingSafe) this.send({ t: 'dmg', a: Math.min(2, r4(amt)) }); }
    else if (!this.host && owner === this.sim.player) this.pend.set(p.nid, (this.pend.get(p.nid) || 0) + amt);
  }
  flare(p) { if (this.echo || p.remote) return; this.send({ t: 'fl', id: p === this.sim.player ? 0 : p.nid }); }
  boom(m) { this.send({ t: 'bm', id: m.id, x: r1(m.pos.x), y: r1(m.pos.y), z: r1(m.pos.z) }); }
  down() { this.deadT = 0; this.sim._emit('message', 'Back in the air in a moment'); }

  // ---------------------------------------------------------------- receiving
  receive(m) {
    const s = this.sim; if (!s || this.solo || m.r !== this.round) return;
    switch (m.t) {
      case 's': this._state(m); break;
      case 'ping': this.send({ t: 'pong', a: m.a, b: this.clock() }, true); break;
      case 'pong': { const now = this.clock(), rtt = now - m.a; if (rtt < 0 || rtt > 5) break; this.ping = this.ping ? this.ping * 0.7 + rtt * 0.3 : rtt; this.rtt += 0.002; if (rtt <= this.rtt || !this.synced) { this.rtt = rtt; this.off = m.b - (m.a + now) / 2; this.synced = true; } break; }
      case 'hit': if (this.host && this.wing) { const p = this._bandit(m.id), a = Math.min(m.a, 2.5, this.budget); if (p && a > 0) { this.budget -= a; p.wHit = s.time; s._damage(p, a, p.pos.x, p.pos.y, p.pos.z, this.wing); } } break;
      case 'dmg': if (!this.host) { const q = s.player; s._damage(q, m.a, q.pos.x, q.pos.y, q.pos.z, null); } break;
      case 'kill': if (!this.host) this._kill(m); break;
      case 'fl': { const p = m.id === 0 ? this.wing : this.host ? null : this.foe.get(m.id); if (p && p.alive) { p.flares = 9; this.echo = true; s._dropFlare(p); this.echo = false; } break; }
      case 'bm': { this._bury(m.id); const x = this.msl.get(m.id); if (x) { x.gone = true; const g = s.world.obstacleAt(m.x, m.z); s._emit('explode', s._v(m.x, m.y, m.z), x.w.boom || 0.5, m.y > g + 6 ? 'air' : s.world.isWater(m.x, m.z) ? 'water' : 'ground'); } break; }
      case 'wave': if (!this.host) { s.wave = m.n; s._emit('wave', m.n); s._emit('message', m.k === 1 ? 'Bandit inbound' : m.k + ' bandits inbound'); } break;
      case 'clear': if (!this.host && s.player.alive) { s._refill(s.player); s._emit('message', 'Wave clear. Rearmed'); } break;
    }
  }
  _bury(id) { this.dead.add('m' + id); if (this.dead.size > 400) this.dead.delete(this.dead.values().next().value); }
  _bandit(id) { for (const p of this.sim.planes) if (p.nid === id && p.team === 1 && p.alive) return p; return null; }
  _state(m) {
    if (m.n <= this.seen) return; this.seen = m.n; const s = this.sim; this.heard = this.clock();   // only flying counts: a stalled tab still answers pings
    if (this.quiet) { this.quiet = false; s._emit('message', this.duel ? 'Your opponent is back' : 'Wingman is back with you'); }
    if (!this.synced) this.off = m.c - this.clock();
    if (!this._accept(m)) return;
    const f = m.p[16], up = !!(f & ALIVE); let w = this.wing;
    if (!w) { if (!up) return; w = this._addWing(m.p); }
    this.wingSafe = !!(f & SAFE); if (up || w.alive) this._feed(w, m.p, m.c, up && !w.alive);
    if (w.alive && !up) {                                           // shot down or crashed
      const low = w.agl < 40; w.alive = false; w.wreck = !low; w.wreckT = 0; w.firing = false; w.health = 0; w.ab = 0;
      s._emit('explode', s._v(w.pos.x, w.pos.y, w.pos.z), 1.3, low ? (s.world.isWater(w.pos.x, w.pos.z) ? 'water' : 'ground') : 'air'); this._wingDown();
    } else if (!w.alive && up) { w.alive = true; w.wreck = false; if (!this.duel) s._emit('message', 'Your wingman is back in the air'); }
    if (!this.host && !this.duel) {
      [s.wave, s.score, s.kills, this.theirs, this.mine] = m.k;
      for (const b of m.b) {
        const id = b[17]; if (this.dead.has(id)) continue; let p = this.foe.get(id);
        if (!p) { p = s._spawn('bandit', 1, 'Bandit', { x: b[0], y: b[1], z: b[2] }); p.remote = true; p.nid = id; p.net = null; p.armor = s.skill.hp * (1 + this._sk(s.wave) * 0.3); p.ammo = 1e9; this.foe.set(id, p); }
        this._feed(p, b, m.c, false); p.seen = this.t;
      }
      for (const [id, p] of this.foe) if (p.nid !== id || !p.remote) this.foe.delete(id); else if (p.alive && this.t - p.seen > 1) this._drop(id, p);
    }
    for (const q of m.m) {
      let x = this.msl.get(q[0]);
      if (!x) {
        if (this.dead.has('m' + q[0])) continue; x = s._mFree.pop(); if (!x) continue;
        const own = q[8] > 0 ? this.foe.get(q[8]) : w; x.w = WEAPONS[ORDER[q[1]]]; x.remote = true; x.nid = q[0]; x.gone = false; x.free = false; x.id = -q[0]; x.alive = true; x.owner = own || w; x.target = x.decoy = null; x.age = 0; x.ax = x.ay = x.az = 0;
        x.pos.set(q[2], q[3], q[4]); x.vel.set(q[5], q[6], q[7]); setHPR(x.quat, Math.atan2(q[5], -q[7]), Math.atan2(q[6], Math.hypot(q[5], q[7])), 0); this.msl.set(q[0], x); s.missiles.push(x); s._emit('missile', x);
      }
      const age = clamp(this.t + this.off - m.c, 0, 0.5); x.vel.set(q[5], q[6], q[7]); const k = x.age < 0.2 ? 1 : 0.5;
      x.pos.x += (q[2] + q[5] * age - x.pos.x) * k; x.pos.y += (q[3] + q[6] * age - x.pos.y) * k; x.pos.z += (q[4] + q[7] * age - x.pos.z) * k;
      x.burning = q[10] > 0.5; x.seen = this.t; const T = q[9], me = this.host ? -1 : -2; x.target = T === me ? s.player : T === -3 - me ? w : T > 0 ? (this.host ? this._bandit(T) : this.foe.get(T) || null) : null;
      if (x.target && !x.target.alive) x.target = null;
    }
  }
  _drop(id, p) { this.foe.delete(id); this.dead.add(id); p.alive = p.wreck = false; }   // Sim.update sweeps it up
  _kill(m) {
    const s = this.sim, p = this.foe.get(m.id), mine = m.by === 2; this.dead.add(m.id); if (!p || !p.alive) return; this.foe.delete(m.id);
    p.alive = false; p.wreck = !m.g; p.wreckT = 0; p.health = 0; p.firing = false; p.ab = 0;
    s._emit('explode', s._v(p.pos.x, p.pos.y, p.pos.z), 1.3, m.g ? (s.world.isWater(p.pos.x, p.pos.z) ? 'water' : 'ground') : 'air'); s._emit('kill', p, mine); if (m.by === 1) s._emit('message', 'Wingman got one');
  }

  // ---------------------------------------------------------------- aircraft flown on the other machine
  _addWing(a) {
    const s = this.sim, p = this.wing = s._spawn('jet', this.duel ? 1 : 0, this.duel ? 'Opponent' : this.host ? 'Wingman' : 'Host', { x: a[0], y: a[1], z: a[2] }); p.remote = p.wing = true; p.net = null; p.ammo = 1e9; p.nid = 0;
    if (!this.host && !this.duel && !(a[16] & GROUND)) { this._feed(p, a, this.t + this.off, true); if (p.pos.distanceTo(s.player.pos) > 1500) this._beside(s.player); }
    s._emit('message', this.duel ? 'Your opponent is here' : this.host ? 'Your wingman has joined' : 'Flying with the host'); this.waveT = Math.max(this.waveT, LEAD_IN); return p;
  }
  /** Take in a snapshot: remember it, estimate acceleration and turn rate, and keep the picture continuous. */
  _feed(p, a, c, snap) {
    let n = p.net; const first = !n || snap;
    if (!n) n = p.net = { c: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ax: 0, ay: 0, az: 0, wx: 0, wy: 0, wz: 0, ex: 0, ey: 0, ez: 0, q: new THREE.Quaternion() };
    const dt = c - n.c, ox = p.pos.x, oy = p.pos.y, oz = p.pos.z; _q.set(a[6], a[7], a[8], a[9]).normalize();
    if (!first && dt > 0.02 && dt < 0.5) {
      const k = 0.6, A = (v, o, w) => w + (clamp((v - o) / dt, -110, 110) - w) * k; n.ax = A(a[3], n.vx, n.ax); n.ay = A(a[4], n.vy, n.ay); n.az = A(a[5], n.vz, n.az);
      _q2.copy(n.q).invert().multiply(_q); const sg = _q2.w < 0 ? -2 / dt : 2 / dt, R = (v, w) => w + (clamp(v * sg, -5, 5) - w) * k; n.wx = R(_q2.x, n.wx); n.wy = R(_q2.y, n.wy); n.wz = R(_q2.z, n.wz);
    } else if (first || dt >= 0.5) n.ax = n.ay = n.az = n.wx = n.wy = n.wz = 0;
    n.c = c; n.x = a[0]; n.y = a[1]; n.z = a[2]; n.vx = a[3]; n.vy = a[4]; n.vz = a[5]; n.q.copy(_q);
    p.g = a[10]; p.throttle = p.spool = a[11]; p.ab = a[12]; p.gear = a[13]; p.gearDown = a[13] > 0.5; p.brake = a[14]; p.health = a[15]; p.rpm = 0.35 + 0.65 * a[11]; p.firing = !!(a[16] & FIRE); p.onGround = !!(a[16] & GROUND);
    p.surf.ail = clamp(-n.wz / 3, -1, 1); p.surf.ele = clamp((a[10] - 1) / 8, -1, 1);
    n.ex = n.ey = n.ez = 0; this._pose(p, n, 0); const ex = ox - p.pos.x, ey = oy - p.pos.y, ez = oz - p.pos.z;
    if (first || ex * ex + ey * ey + ez * ez > 250 * 250) p.quat.copy(n.q); else { n.ex = ex; n.ey = ey; n.ez = ez; p.pos.set(ox, oy, oz); }
    derive(p);
  }
  /** Where the aircraft is now, not where it was when the snapshot left: straight-line plus the last known pull and roll. */
  _pose(p, n, h) {
    const age = clamp(this.t + this.off - n.c, 0, 30), a = Math.min(age, 0.35), k = a * a / 2 + a * (age - a), ty = Math.min(age, 1.2), d = Math.exp(-h * 7); n.ex *= d; n.ey *= d; n.ez *= d;
    p.vel.set(n.vx + n.ax * a, age > 1.2 ? 0 : n.vy + n.ay * a, n.vz + n.az * a);
    p.pos.set(n.x + n.vx * age + n.ax * k + n.ex, n.y + n.vy * ty + n.ay * (a * a / 2 + a * (ty - a)) + n.ey, n.z + n.vz * age + n.az * k + n.ez);
    p.accX = n.ax; p.accY = n.ay; p.accZ = n.az;
    _q.copy(n.q); const b = Math.min(age, 0.25); rotate(_q, n.wx * b, n.wy * b, n.wz * b); if (h > 0) p.quat.slerp(_q, 1 - Math.exp(-h * 20)); return age;
  }
  step(p, h) {
    if (!p.net) return; const s = this.sim, age = this._pose(p, p.net, h); derive(p); p.groundY = s.world.heightAt(p.pos.x, p.pos.z);
    if (age > 1.2 && !p.onGround && p.pos.y < p.groundY + 120) p.pos.y = p.groundY + 120; p.agl = p.pos.y - p.groundY;
    if (p.firing && age < 0.5) { p.ammo = 1e6; s._gun(p, h, null, 0, 0); p.firing = true; }         // tracers to look at; they do no damage
  }
  /** Returns true when the missile is finished. */
  stepMissile(m, h) {
    m.age += h; m.pos.addScaledVector(m.vel, h); if (m.vel.lengthSq() > 1) setHPR(m.quat, Math.atan2(m.vel.x, -m.vel.z), Math.atan2(m.vel.y, Math.hypot(m.vel.x, m.vel.z)), 0);
    if (m.target && !m.target.alive) m.target = null; if (!m.gone && this.t - m.seen < 0.8) return false;
    if (this.msl.get(m.nid) === m) this.msl.delete(m.nid); this._bury(m.nid); return true;
  }

  // ---------------------------------------------------------------- own aircraft
  /** Pause: a gentle, terrain-safe circle until the pilot is back. */
  hold(q, h) {
    const s = this.sim, a = q.ai; if (!this.ctr) { this.ctr = { x: q.pos.x, z: q.pos.z, y: Math.max(q.pos.y, s._maxGround(q.pos.x, q.pos.z, 4000) + 500) }; this.holdT = 0; }
    this.holdT -= h; if (this.holdT <= 0) { this.holdT = 0.1; const c = this.ctr, b = Math.atan2(q.pos.x - c.x, -(q.pos.z - c.z)) + 0.5; flyPath(q, c.x + Math.sin(b) * 2500, c.y, c.z - Math.cos(b) * 2500, 200, false); lookAhead(s.world, q, 300); }
    q.firing = false; q.stick.p = q.stick.r = q.stick.y = 0; q.relP = q.relR = 0; q.gearDown = false; q.gear = Math.max(0, q.gear - h / 2.4); q.flaps = Math.max(0, q.flaps - h * 0.5);
    flyAi(q, h, 2.5, 1); s._terrain(q, h, true);
  }
  _beside(p) {
    const s = this.sim, w = this.wing, x = w.pos.x - w.ax[6] * 140 + w.ax[0] * 70, z = w.pos.z - w.ax[8] * 140 + w.ax[2] * 70, V = clamp(w.speed, 190, 330), h = w.heading;
    p.pos.set(x, Math.max(w.pos.y + 15, s._maxGround(x, z, 1500) + 250), z); p.vel.set(Math.sin(h) * V, 0, -Math.cos(h) * V); setHPR(p.quat, h, 0.03, 0); p.heading = h; p.onGround = false; p.gear = 0; p.gearDown = false; p.groundT = 0; p.holdG = p.holdR = 0; derive(p);
  }
  respawn() {
    const s = this.sim, i = s.planes.indexOf(s.player); this.deadT = 0; if (i >= 0) s._remove(i);
    const q = s.player = s._spawn('jet', 0, 'You', { ...this.home }), w = this.wing; q.throttle = q.spool = 0.8; s._arm(q); if (w && w.alive && !w.onGround && !this.duel) this._beside(q);
    s.lock = 0; s.target = null; this.ctr = null; this.safe = s.time + SHIELD; s._emit('respawn');
  }

  // ---------------------------------------------------------------- host: waves and who fights whom
  _sk(n) { return Math.min(1, Math.max(0, n - 1) * 0.1); }
  _people() { const l = this._pl || (this._pl = []), q = this.sim.player, w = this.wing; l.length = 0; if (q.alive && !this.away) l.push(q); if (w && w.alive && !this.wingSafe) l.push(w); return l; }
  waves(dt) {
    const s = this.sim; if (!this.host || !this.foes || !(this.wing || this.solo)) return; const ppl = this._people();
    if (this.waveT >= 0) {
      const a = ppl.find((p) => !p.onGround && p.agl > 100); if (!a) return; this.waveT -= dt; if (this.waveT >= 0) return;
      const n = ++s.wave, tab = this.solo ? SOLO : PAIR, cnt = tab[Math.min(n, tab.length) - 1], sk = this._sk(n), base = a.heading + (Math.random() - 0.5) * 1.2;
      for (let i = 0; i < cnt; i++) { const p = s._spawnFighter(1, 'Bandit ' + (i + 1), {}, sk); p.nid = p.id; p.wHit = -99; s._placeFighter(p, base + (i - (cnt - 1) / 2) * 0.12, 6200 + Math.random() * 1800 + i * 150, a); }
      s._emit('wave', n); s._emit('message', cnt === 1 ? 'Bandit inbound' : cnt + ' bandits inbound'); this.send({ t: 'wave', n, k: cnt }); return;
    }
    for (const p of s.planes) if (p.team === 1 && p.alive) return;
    this.waveT = 6; s.score += s.wave * 50; if (s.player.alive) { s._refill(s.player); s._emit('message', 'Wave clear. Rearmed'); } this.send({ t: 'clear', n: Math.max(1, s.wave) });
  }
  /** Share the bandits between the two players; only a few may press each of them at once. */
  assign(dt) {
    if (!this.host || (this.asT -= dt) > 0) return; this.asT = 0.5; const s = this.sim, ppl = this._people(), foes = s.planes.filter((p) => p.team === 1 && p.alive), cap = Math.ceil(foes.length / Math.max(1, ppl.length)), load = new Map(ppl.map((p) => [p, 0]));
    const d = (a, b) => a.pos.distanceTo(b.pos);
    for (const p of foes) if (load.has(p.ai.target) && load.get(p.ai.target) < cap) load.set(p.ai.target, load.get(p.ai.target) + 1); else p.ai.target = null;
    for (const p of foes) if (!p.ai.target && ppl.length) { let b = null, bd = 1e18; for (const h of ppl) if (load.get(h) < cap && d(p, h) < bd) { bd = d(p, h); b = h; } p.ai.target = b || ppl[0]; load.set(p.ai.target, load.get(p.ai.target) + 1); }
    for (const p of foes) {
      const a = p.ai; if (!a.target || a.mode === 'extend') a.token = false; else a.token = foes.filter((o) => o !== p && o.ai.target === a.target && o.ai.mode !== 'extend' && (d(o, a.target) < d(p, a.target))).length < s.skill.tokens;
      if (!ppl.length) continue; a.far = ppl.every((h) => d(p, h) > 13000) ? a.far + 0.5 : 0; if (a.far > 6) s._placeFighter(p, a.target.heading + (Math.random() - 0.5) * 1.4, 7000, a.target);
    }
  }
  /** Host: a bandit is gone. Credit goes to whoever hit it last. */
  killed(p) {
    const s = this.sim; if (!this.host || p.team !== 1) return; const me = p.lastHit, wi = p.wHit ?? -99, by = s.time - Math.max(me, wi) > 12 ? 0 : me >= wi ? 1 : 2;
    if (by) { s.kills++; s.score += 100 * (s.difficulty === 'ace' ? 2 : s.difficulty === 'easy' ? 1 : 1.5); if (by === 1) this.mine++; else this.theirs++; }
    s._emit('kill', p, by === 1); if (by === 2) s._emit('message', 'Wingman got one'); this.send({ t: 'kill', id: p.nid, by, g: !p.wreck });
  }

  // ---------------------------------------------------------------- coming and going
  /** The other player has gone. Either side plays on alone; a guest takes over the waves. */
  drop(text) {
    if (this.solo) return; this.solo = true; const s = this.sim, w = this.wing; if (!s) { this.host = true; return; }
    if (w) { w.alive = w.wreck = false; w.wing = false; w.remote = false; const i = s.planes.indexOf(w); if (i >= 0) s._remove(i); } this.wing = null; this.wingSafe = false; this.quiet = false;
    for (const m of this.msl.values()) m.gone = true;
    if (!this.host) { for (const [id, p] of this.foe) this._drop(id, p); this.foe.clear(); this.host = true; this.waveT = 10; }
    if (text) s._emit('message', text);
  }
  /** Host: a new wingman is on the way. */
  expect() { this.solo = false; this.seen = 0; this.synced = false; this.rtt = 9; this.heard = this.clock(); this.quiet = false; this.dead.clear(); this.msl.clear(); }
}

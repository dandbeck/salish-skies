// "1 v 1": the co-op link with the two players on opposite sides and nobody else in the sky. No DOM, no network library.
// Each player still owns their own aircraft and counts their own losses, so nobody can be shot down twice or scored twice.
// The host starts every round and ends the match. Rounds are numbered; whatever was sent in an older round is ignored.
import { Coop, pack } from './coop.js';
import { setHPR } from './sim-flight.js';
import * as THREE from 'three';

/** Rounds to win a match. */
export const GOAL = 5;
const HALF = 2600, LANE = 90, SPEED = 230, READY = 3, BREAK = 3.5, STUCK = 15;

export class Duel extends Coop {
  constructor(o) {
    super({ ...o, foes: false }); this.duel = true; this.who = 'opponent'; this.arms = ['ir', 'rkt'];    // no AMRAAM: it would settle things before the two meet
    this.n = 0; this.phase = 'wait'; this.tight = true;              // round; wait, live, down (somebody is), over; hold fire
    this.dT = READY; this.tT = 0; this.lastD = 1e9; this.harm = 0; this.wingAway = false;
  }
  /** Nobody can be hurt before the two have passed each other, nor after the match. */
  shield() { return this.away || this.tight || this.phase === 'over'; }
  get holdFire() { return this.tight && !this.solo; }
  tally() { return `You ${this.mine}, opponent ${this.theirs}`; }
  _counts() { return [this.n, 0, 0, this.mine, this.theirs]; }
  _patience() { return this.solo || this.phase === 'wait' || this.phase === 'over' ? BREAK : STUCK; }     // in a round the next one brings the aircraft back
  waves() { } assign() { } killed() { }

  hit(p, amt) { if (p === this.wing && !this.wingSafe && !this.shield()) this.harm += amt; }
  down() {
    this.deadT = 0; const on = !this.solo && (this.phase === 'live' || this.phase === 'down'); if (on) this.theirs++;
    this.sim._emit('message', on ? 'You are down. ' + this.tally() : 'Back in the air in a moment');
  }
  _wingDown() { this.sim._emit('kill', this.wing, true); this.sim._emit('message', 'Opponent down. ' + this.tally()); }
  _accept(m) {
    const a = !!(m.p[16] & 16), w = this.wing;
    if (w && a !== this.wingAway) { w.name = a ? 'Paused' : 'Opponent'; this.sim._emit('message', a ? 'Your opponent has paused' : 'Your opponent is back'); } this.wingAway = a;
    if (m.k[0] !== this.n) return false; this.mine = Math.max(this.mine, m.k[4]); return true;             // their losses are my points
  }

  post(dt) {
    super.post(dt); if (this.solo) return; const s = this.sim, q = s.player, w = this.wing;
    if (this.harm > 0) { this.send({ t: 'dmg', a: Math.min(2, Math.round(this.harm * 1e4) / 1e4), n: this.n }); this.harm = 0; }
    if (this.tight && this.n && w && this.phase === 'live') {       // guns and missiles come alive as the two pass, or when one turns away early
      const d = q.pos.distanceTo(w.pos); this.tT += dt; if (this.tT > 3 && d > this.lastD || this.tT > 16) { this.tight = false; s._emit('message', "Fight's on"); } this.lastD = d;
    }
    if (!this.host || !w || this.phase === 'over') return;
    if (this.phase === 'live') { if (!q.alive || !w.alive) { this.phase = 'down'; this.dT = BREAK; } return; }
    if (this.phase === 'wait' && !(q.alive && w.alive)) return;
    if (this.dT > 0) { this.dT -= dt; return; }
    if (Math.max(this.mine, this.theirs) >= GOAL && this.mine !== this.theirs) { this.send({ t: 'end', a: this.mine, b: this.theirs }); this._end(); }
    else if (!this.away && !this.wingAway) this._next();
  }
  /** Host: both go back to a fair start, head-on at the same height, a little to one side so they pass and do not meet, along a new line each time. */
  _next() {
    const W = this.sim.world, c = this.home, h = Math.random() * 6.28, sx = Math.sin(h), sz = -Math.cos(h); let y = 2500;
    for (let i = -8; i <= 8; i++) y = Math.max(y, W.heightAt(c.x + sx * i * 450, c.z + sz * i * 450) + 900);
    const m = { t: 'merge', n: this.n + 1, x: c.x, y, z: c.z, h, a: this.mine, b: this.theirs }; this.send(m); this._merge(m);
  }
  _merge(m) {
    const s = this.sim, side = this.host ? -1 : 1, sx = Math.sin(m.h), sz = -Math.cos(m.h), at = (k) => ({ x: m.x + (sx * HALF + sz * LANE) * k, y: m.y, z: m.z + (sz * HALF - sx * LANE) * k, heading: k < 0 ? m.h : m.h + Math.PI, speed: SPEED });
    this.n = m.n; this.phase = 'live'; this.tight = true; this.tT = this.harm = this.deadT = 0; this.lastD = 1e9; this.ctr = null;
    // an empty sky: nothing fired in the last round may reach this one
    for (const x of s.missiles) { if (x.remote) { this._bury(x.nid); this.msl.delete(x.nid); } x.alive = false; x.target = x.decoy = null; s._mFree.push(x); } s.missiles.length = 0;
    for (const f of s.flares) { f.alive = false; s._fFree.push(f); } s.flares.length = 0; s.bullets.n = 0; this.pend.clear();
    const i = s.planes.indexOf(s.player); if (i >= 0) s._remove(i); const q = s.player = s._spawn('jet', 0, 'You', at(side)); q.throttle = q.spool = 0.8; s._arm(q); s.lock = 0; s.target = null;
    const w = this.wing; if (w) {
      const p = at(-side), v = new THREE.Vector3(Math.sin(p.heading) * SPEED, 0, -Math.cos(p.heading) * SPEED), o = new THREE.Quaternion(); setHPR(o, p.heading, 0, 0);
      w.alive = true; w.wreck = false; this.wingSafe = true; this._feed(w, pack({ pos: new THREE.Vector3(p.x, p.y, p.z), vel: v, quat: o, g: 1, throttle: 0.8, ab: 0, gear: 0, brake: 0, health: 1 }, 1), this.t + this.off, true);
    }
    s._emit('respawn'); s._emit('message', m.n === 1 ? 'Hold fire until you pass each other' : `Round ${m.n}. ${this.tally()}`);
  }
  _end() { this.phase = 'over'; if (!this.sim.player.alive) this.respawn(); this.sim._emit('duelEnd', this.mine > this.theirs); }

  receive(m) {
    const s = this.sim; if (!s || this.solo || m.r !== this.round) return;
    switch (m.t) {
      case 's': case 'ping': case 'pong': case 'fl': case 'bm': super.receive(m); break;
      case 'dmg': if (m.n === this.n && this.wing) { const q = s.player, w = this.wing, d = Math.max(1, q.pos.distanceTo(w.pos)) / 4; s._damage(q, m.a, q.pos.x + (w.pos.x - q.pos.x) / d, q.pos.y + (w.pos.y - q.pos.y) / d, q.pos.z + (w.pos.z - q.pos.z) / d, null); } break;
      case 'merge': if (!this.host && m.n > this.n && this.phase !== 'over') { this.mine = m.b; this.theirs = m.a; this._merge(m); } break;
      case 'end': if (!this.host && this.n && this.phase !== 'over') { this.mine = m.b; this.theirs = m.a; this._end(); } break;
    }
  }
  drop(text) { super.drop(text); this.wingAway = false; if (this.phase !== 'over') this.phase = 'wait'; }
  /** A new opponent starts a new match. */
  expect() { super.expect(); this.n = this.mine = this.theirs = 0; this.phase = 'wait'; this.tight = true; this.dT = READY; }
}

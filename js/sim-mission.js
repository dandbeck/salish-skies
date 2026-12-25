// "Scramble": intercept two Tu-95 Bears and their Su-35 escort coming in from the west coast.
import { Vector3 } from 'three';
import { clamp } from './sim-flight.js';
import { flyPath } from './sim-ai.js';
import { seconds } from './voice-lines.js';

const CITY = { x: -20700, z: -32080 };
const FAIL_R = 9000, START_R = 38000, ALT = 5500, CANOPY_T = 6;
const V1 = 'Viper 1', SC = 'Sidecar', TW = 'Vancouver Tower', BR = 'Bear lead';
// Per difficulty: range at which the intruders are identified (m), how hard the Bears weave once the shooting starts
// (rad), how many two-minute holding circles they fly before pressing on, and seconds before the first escort may fire, plus the step to the next one.
const LAP = 120;
const PACE = {
  easy:   { id: 11000, call: 17000, laps: 3, weave: 1.5, hold: 16, step: 12 },
  normal: { id: 11000, call: 17000, laps: 1, weave: 1.2, hold: 11, step: 8 },
  ace:    { id: 4000, call: 14000, laps: 0, weave: 1.75, hold: 7, step: 5 },
};
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const DIGIT = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'];
const spell = (n, w) => String(Math.round(n)).padStart(w, '0').split('').map((c) => DIGIT[+c]).join(' ');

export class Mission {
  constructor(sim) {
    this.sim = sim; this.phase = 'canopy'; this.t = 0; this.canopy = 0; this.objective = ''; this.waypoint = null;
    this.bombers = []; this.escorts = []; this.result = null; this.reason = '';
    this.stats = { time: 0, kills: 0, bombersDown: 0, escortsDown: 0, shots: 0, hits: 0, missilesFired: 0, takeoffTime: 0, mergeTime: 0, landed: false, home: false };
    this.locked = true; this._wp = { pos: new Vector3(), label: '' }; this._q = []; this._thr0 = null; this._fast = false; this._fire0 = null;
    this._bra = 0; this._warn = 0; this._airT = 0; this._warnT = 0; this._gun = 0; this._leg = 0; this._gap = 0;
  }

  begin() {
    const s = this.sim, q = s.player;
    this._home = { x: q.pos.x, y: q.pos.y, z: q.pos.z, h: q.heading };
    // Inbound track: from 38 km WSW of the field straight at downtown.
    const b = 256 * Math.PI / 180; this._ox = q.pos.x + Math.sin(b) * START_R; this._oz = q.pos.z - Math.cos(b) * START_R;
    q.throttle = 0; this._set('canopy', 'Canopy closing');
    this.say(0.4, SC, 'Viper 1, Sidecar. Scramble, scramble, scramble.');
    this.say(3.2, SC, (s.difficulty === 'ace' ? 'Six' : 'Four') + ' unknowns off Vancouver Island, inbound, not squawking.');
    this.say(6.6, V1, 'Viper 1, canopy down and locked. Engines good.');
  }
  /** parts: recorded fragments the line is joined from; by default the line is one recording. */
  say(delay, from, ...parts) { this._q.push({ t: delay, from, text: parts.join(' '), parts }); }
  _set(phase, objective) {
    this.phase = phase; this.t = 0; if (phase === 'engage') { this._gap = 0; this._cut = true; } this.objective = objective; this.sim._emit('phase', phase);
  }

  preStep(dt, c) {
    if (this.phase !== 'canopy') return;
    // A fresh press of fire, or a fresh push of the throttle, hurries things along.
    const th = c.boost ? 1 : c.throttle || 0;
    if (this._thr0 === null || th < this._thr0) this._thr0 = th;
    if (this._fire0 === null) this._fire0 = !!c.fire; else if (!c.fire) this._fire0 = false;
    if (this.t > 0.6 && (th > this._thr0 + 0.15 || (c.fire && !this._fire0))) this._fast = true;
  }

  _spawnRaid() {
    const s = this.sim, dx = CITY.x - this._ox, dz = CITY.z - this._oz, h = Math.atan2(dx, -dz), sx = Math.sin(h), cx = -Math.cos(h), d = s.difficulty;
    const at = (f, r, u) => ({ x: this._ox + sx * f - cx * r, z: this._oz + cx * f + sx * r, y: ALT + u, heading: h, speed: 165 });
    for (let i = 0; i < 2; i++) {
      const p = s._spawn('bear', 1, 'Tu-95 Bear', at(-i * 320, i * 380, i * 60)); p.hostile = false; p.role = 'bomber'; p.ai.slot = i; this.bombers.push(p);
    }
    const n = d === 'ace' ? 4 : 2;
    for (let i = 0; i < n; i++) {
      const side = i & 1 ? 1 : -1, f = 250 - (i >> 1) * 700, r = side * (650 + (i >> 1) * 250) + 190;
      const p = s._spawnFighter(1, 'Su-35 Flanker', at(f, r, 150), d === 'easy' ? 0 : 0.3);
      p.hostile = false; p.role = 'escort'; p.ai.slot = i; p.ai.slotX = r; p.ai.slotY = 150; p.ai.slotZ = f; this.escorts.push(p);
    }
    this.waypoint = this._wp; this._wp.label = 'BOGEYS';
  }
  _goal() { const n = this._count(this.escorts); return `Shoot down ${n === 1 ? 'the last escort' : n + ' escorts'}. The bombers will then turn back`; }
  /** Metres the closest bomber still has to fly before the mission is lost; -1 when that no longer matters. */
  get margin() {
    if (this.result || !/vector|identify|engage/.test(this.phase)) return -1; let d = 1e9;
    for (const b of this.bombers) if (b.alive) d = Math.min(d, Math.hypot(b.pos.x - CITY.x, b.pos.z - CITY.z) - FAIL_R); return d < 1e9 ? Math.max(0, d) : -1;
  }
  _hot() { return this.phase === 'engage' || this.phase === 'turnback' || this.phase === 'rtb'; }
  _count(list) { let n = 0; for (let i = 0; i < list.length; i++) if (list[i].alive && list[i].role) n++; return n; }
  _nearest(list) { let b = null, bd = 1e18; for (const p of list) if (p.alive) { const d = p.pos.distanceToSquared(this.sim.player.pos); if (d < bd) { bd = d; b = p; } } return b; }

  /** Scripted flying. Returns true when it handled the plane. */
  think(p, dt) {
    const s = this.sim, a = p.ai;
    if (p.role === 'bomber') {
      a.g = 1.7;
      const away = this.phase === 'turnback' || this.phase === 'rtb', lead = this.bombers[0];
      // under attack the Bears slow down and weave, which buys the player time
      const pc = PACE[s.difficulty], circ = pc.laps * LAP, hold = this.phase === 'engage' && this.t < circ;
      const weave = this.phase === 'engage' && !hold ? pc.weave * Math.sin((this.t - circ) * 0.11) : 0;
      if (away) flyPath(p, p.pos.x - 20000, 7000, p.pos.z + 3000 + a.slot * 3000, 190, false, 0.05);
      else {
        const cx = CITY.x - p.pos.x, cz = CITY.z - p.pos.z, cw = Math.cos(weave), sw = Math.sin(weave);
        let x = p.pos.x + cx * cw - cz * sw, z = p.pos.z + cx * sw + cz * cw;
        if (hold) { const h = this._holdH + this.t / LAP * 2 * Math.PI; x = p.pos.x + Math.sin(h) * 9000; z = p.pos.z - Math.cos(h) * 9000; }
        if (p !== lead && lead.alive) { x = lead.pos.x + lead.ax[0] * 380 + lead.ax[6] * 2500; z = lead.pos.z + lead.ax[2] * 380 + lead.ax[8] * 2500; }
        const back = p !== lead && lead.alive ? clamp((lead.pos.x - p.pos.x) * lead.ax[6] + (lead.pos.z - p.pos.z) * lead.ax[8] - 320, -400, 400) * 0.05 : 0;
        flyPath(p, x, ALT + a.slot * 60, z, (this.phase === 'engage' ? 118 : 165) + back, false, 0.05);
      }
      this._tailGun(p, dt); return true;
    }
    if (p.role === 'escort' && !p.hostile) {
      const l = this.bombers[0], f = l.ax, tx = l.pos.x + f[6] * a.slotZ + f[0] * a.slotX, tz = l.pos.z + f[8] * a.slotZ + f[2] * a.slotX;
      const e = (tx - p.pos.x) * f[6] + (tz - p.pos.z) * f[8];
      flyPath(p, tx + f[6] * 1500, l.pos.y + a.slotY, tz + f[8] * 1500, clamp(l.speed + e * 0.1, 125, 260), false, 0.15); a.g = 2.5; return true;
    }
    return false;
  }
  _tailGun(p, dt) {
    const s = this.sim, q = s.player; if (!p.hostile || !q.alive) return;
    p.ai.pauseT -= dt; if (p.ai.pauseT > 0) return;
    const x = q.pos.x - p.pos.x, y = q.pos.y - p.pos.y, z = q.pos.z - p.pos.z, R = Math.sqrt(x * x + y * y + z * z) + 1;
    if (R > 1000 || -(x * p.ax[6] + y * p.ax[7] + z * p.ax[8]) / R < 0.86) return;
    p.ai.pauseT = 1.4 + Math.random() * 1.6;
    // a short burst thrown at the player, rarely accurate
    const b = s.bullets, e = s.skill.err * 0.8, t = R / 900;
    const ex = (Math.random() - 0.5) * e * 2, ey = (Math.random() - 0.5) * e * 2;
    for (let i = 0; i < 5 && b.n < b.x.length; i++) {
      const n = b.n++, sp = 900 * (1 + i * 0.012), dx = (x + (q.vel.x - p.vel.x) * t) / R + p.ax[0] * ex, dy = (y + (q.vel.y - p.vel.y) * t) / R + ey, dz = (z + (q.vel.z - p.vel.z) * t) / R + p.ax[2] * ex;
      b.x[n] = p.pos.x - p.ax[6] * 24; b.y[n] = p.pos.y - p.ax[7] * 24; b.z[n] = p.pos.z - p.ax[8] * 24;
      b.vx[n] = p.vel.x + dx * sp; b.vy[n] = p.vel.y + dy * sp; b.vz[n] = p.vel.z + dz * sp; b.age[n] = 0; b.team[n] = 1; s._bOwner[n] = p;
    }
    s._emit('fire', p);
  }

  _engage(early) {
    if (this._hot() || this.result) return;
    const pc = PACE[this.sim.difficulty];
    const lead = this.bombers[0]; this._holdH = lead ? lead.heading : 0;
    for (const p of this.escorts) { p.hostile = true; p.ai.mode = 'attack'; p.ai.mslCd = pc.hold + p.ai.slot * pc.step; }
    for (const p of this.bombers) p.hostile = true;
    if (!this.stats.mergeTime) this.stats.mergeTime = this.stats.time;
    this._set('engage', this._goal()); this._q.length = 0;
    if (early) this.say(0.2, SC, 'Viper 1, shots fired! They are turning hot. Weapons free.');
    else { this.say(0.2, V1, 'Flankers breaking hot! Viper 1 is defending.'); this.say(2.8, SC, 'Viper 1, declared hostile. Weapons free, weapons free.'); }
    this.say(7, SC, 'Keep those Bears away from the city.');
  }
  onAttack(p) { if (p.role) this._engage(true); }
  onKill(p, byPlayer) {
    if (!p.role) return;
    if (byPlayer) this.stats.kills++;
    const bear = p.role === 'bomber'; if (bear) this.stats.bombersDown++; else this.stats.escortsDown++;
    if (this.result) return;
    if (bear) this.say(0.6, V1, 'Splash one Bear.');
    else { const n = this._count(this.escorts); this.say(0.6, V1, n ? 'Splash one Flanker!' : 'Splash! Last Flanker is down.'); if (n) this.say(2.6, SC, `Good kill, Viper 1. ${n === 1 ? 'One' : n === 2 ? 'Two' : 'Three'} still up.`); }
  }
  playerDown(cause) {
    if (this.phase === 'rtb' || this.result) return;
    this.say(1.2, SC, 'Viper 1, Sidecar. Viper 1, respond.');
    this._end('failure', cause === 'shot' ? 'Viper 1 was shot down' : cause === 'ditched' ? 'Viper 1 ditched. The pilot is safe' : cause === 'belly' ? 'Viper 1 made a crash landing. The pilot is safe' : 'Viper 1 crashed');
  }
  _end(result, reason) {
    if (this.result) return; this.result = result; this.reason = reason;
    if (result === 'success') { this.sim.score += 1000; }
    this.sim._emit('missionEnd', result);
  }

  update(dt) {
    const s = this.sim, q = s.player; this.t += dt; if (!this.result) this.stats.time += dt;
    this._gap -= dt; // one voice at a time: a line waits until the previous one could have been spoken
    for (let i = 0; i < this._q.length; i++) this._q[i].t -= dt;
    if (this._gap <= 0) for (let i = 0; i < this._q.length; i++) {
      const l = this._q[i]; if (l.t > 0) continue;
      this._q.splice(i, 1); const secs = seconds(l.parts); this._gap = secs + 0.45; s._emit('radio', { from: l.from, text: l.text, parts: l.parts, secs, cut: this._cut }); this._cut = false; break;
    }

    const n = this._nearest(this.phase === 'engage' && this._count(this.escorts) ? this.escorts : this.bombers);
    if (n && this.phase !== 'rtb') this._wp.pos.copy(n.pos);
    const R = n ? n.pos.distanceTo(q.pos) : 1e9;

    if (!this.result) for (const b of this.bombers) if (b.alive && this.phase !== 'turnback') {
      const d = Math.hypot(b.pos.x - CITY.x, b.pos.z - CITY.z);
      if (d < FAIL_R) { this.say(0.2, SC, 'Bombers are over the city. We were too late.'); this.objective = 'Mission failed'; this._end('failure', 'The bombers reached Vancouver'); break; }
      if (this._warn < 1 && d < 20000) { this._warn = 1; this.say(0, SC, 'Bears are ten miles from downtown. Hurry.'); }
      if (this._warn < 2 && d < 12500) { this._warn = 2; this.say(0, SC, 'Viper 1, Bears are almost feet dry. Stop them now!'); }
    }
    if (this.result === 'failure') return;

    switch (this.phase) {
      case 'canopy': {
        this.canopy = clamp(this.canopy + dt / (this._fast ? 0.9 : CANOPY_T - 1.2) * (this.t > 0.9 || this._fast ? 1 : 0), 0, 1);
        if (this.canopy >= 1) {
          this.locked = false; this._set('takeoff', 'Light the afterburners');
          this.say(1.4, TW, 'Viper 1, Vancouver Tower. Runway two six left, cleared for immediate takeoff.');
          this.say(5.4, V1, 'Cleared to go, two six left, Viper 1.');
        }
        break;
      }
      case 'takeoff':
        if (q.onGround) this.objective = q.speed > 72 ? 'Pull up' : q.ab > 0.3 ? 'Hold the runway' : 'Light the afterburners';
        else this.objective = 'Climb out';
        if (q.speed > 68 && !this._airT) { this._airT = 1; this._q.length = 0; this._gap = 0; this._cut = true; this.say(0, V1, 'Good burners. Rotating.'); }
        if (!q.onGround && q.agl > 60) {
          this.stats.takeoffTime = this.stats.time; this._spawnRaid(); this._set('vector', 'Intercept the bogeys');
          this.say(0.8, TW, 'Viper 1 airborne. Contact Sidecar. Good hunting.'); this._bra = 4;
        }
        break;
      case 'vector':
        this._bra -= dt;
        if (this._bra <= 0 && n) {
          this._bra = 19;
          let b = Math.atan2(n.pos.x - q.pos.x, -(n.pos.z - q.pos.z)) * 180 / Math.PI; if (b < 0) b += 360;
          const mi = clamp(Math.round(R / 1852), 1, 40), miles = `${mi} ${mi === 1 ? 'mile' : 'miles'},`;
          if (this.t < 6) this.say(0, SC, `Bogeys bearing ${spell(Math.round(b / 10) * 10 % 360 || 360, 3)},`, miles, 'angels eighteen. Stay in burner.');
          else this.say(0, SC, `Bogeys ${COMPASS[Math.round(b / 45) % 8]},`, miles, 'still hot.');
        }
        if (R < PACE[s.difficulty].call && !this._warnT) { this._warnT = 1; this.say(0, V1, 'Radar contact. Two big, with company.'); this.say(3, SC, 'Identify only, Viper 1. Weapons hold.'); }
        if (R < PACE[s.difficulty].id) {
          this.stats.mergeTime = this.stats.time; this._set('identify', 'Identify the aircraft'); this._q.length = 0;
          this.say(0.3, V1, 'Visual ID, Tu-95 Bear. Two of them, Flankers on the wing.');
          this.say(3.4, V1, 'Russian aircraft, you are in Canadian airspace. Turn west now.');
          this.say(6.6, BR, 'Negative, Canadian. We continue.');
        }
        break;
      case 'identify': if (this.t > 8.5 && (this.t > 17 || (!this._q.length && this._gap < 0.4))) this._engage(false); break;   // let the warning be heard out
      case 'engage':
        this.objective = this._count(this.escorts) ? this._goal() : this.objective;
        if (!this._count(this.escorts) && this.t > 1) {
          const left = this._count(this.bombers); this._set('turnback', left ? 'Bears are turning back' : 'Airspace clear');
          if (left) this.say(3.2, BR, 'Bear lead, turning west. We are leaving.');
          this.say(left ? 6.2 : 3.2, SC, left ? 'Bears are outbound. Outstanding work, Viper 1.' : 'Scope is clean. Outstanding work, Viper 1.');
        }
        break;
      case 'turnback':
        if (this.t > 9 || (!this._count(this.bombers) && this.t > 5)) {
          this._end('success', 'Canadian airspace is secure'); this._set('rtb', 'Land to finish. Vancouver, runway 26 left');
          this._wp.pos.set(this._home.x, this._home.y, this._home.z); this._wp.label = 'YVR 26L';
          this.say(2.5, SC, 'Viper 1, you are cleared home. Runway two six left.');
        }
        break;
      case 'rtb': {
        const d = Math.hypot(q.pos.x - this._home.x, q.pos.z - this._home.z);
        if (!this.stats.landed && q.alive && q.onGround && q.speed < 25) {   // down safely anywhere ends the sortie; home earns the bonus
          this.stats.landed = true; this.stats.home = d < 5000; this.objective = this.stats.home ? 'Welcome home' : 'Down safely';
          if (this.stats.home) s.score += 500; if (this.stats.home) this.say(0.5, TW, 'Welcome home, Viper 1. Beautiful landing.');
        }
        break;
      }
    }
  }
}

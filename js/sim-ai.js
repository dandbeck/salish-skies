// Computer pilots: steering, terrain avoidance and dogfight brain. Same flight model as the player.
import { G, clamp, wrapPi, stepAir, neutralG } from './sim-flight.js';

export const SKILL = {
  easy:   { g: 3.8, roll: 1.5, speed: 190, thrust: 0.6, err: 0.034, range: 550, burst: 0.45, pause: 3.2, missileCd: 38, missileG: 13, flareP: 0.3, breakP: 0.35, tokens: 1, attackT: 11, extendT: 9, hp: 9, dmg: 0.014, mDmg: 0.34, assist: 0.06, lockT: 0.9, playerFlare: 0.75, wingman: 0.8, maxAir: 1 },
  normal: { g: 5.8, roll: 2.4, speed: 225, thrust: 0.85, err: 0.02, range: 800, burst: 0.7, pause: 2.0, missileCd: 22, missileG: 19, flareP: 0.5, breakP: 0.7, tokens: 2, attackT: 22, extendT: 6, hp: 13, dmg: 0.022, mDmg: 0.5, assist: 0.04, lockT: 1.2, playerFlare: 0.55, wingman: 1, maxAir: 2 },
  ace:    { g: 7.1, roll: 3.4, speed: 245, thrust: 0.9, err: 0.009, range: 1000, burst: 1.0, pause: 1.1, missileCd: 13, missileG: 25, flareP: 0.55, breakP: 0.9, tokens: 3, attackT: 45, extendT: 4, hp: 15, dmg: 0.034, mDmg: 0.7, assist: 0.02, lockT: 1.4, playerFlare: 0.4, wingman: 1, maxAir: 3 },
};

export const makeAi = () => ({
  mode: 'attack', t: 0, think: 0, dx: 0, dy: 0, dz: -1, g: 3, thr: 0.8, brake: 0, minG: -1, avoid: false, avoidH: 0, pull: false,
  token: false, target: null, atkT: 0, defCd: 0, burstT: 0, pauseT: 1, ex: 0, ey: 0, mslCd: 8, flareCd: 0, jink: 0, side: 1, slot: 0,
  wx: 0, wy: 0, wz: 0, wT: 0, far: 0, skill: 0, lead: null, slotX: 0, slotY: 0, slotZ: 0,
});

/** Fly towards unit direction d with at most gMax. */
export function steer(p, h, dx, dy, dz, gMax, pMax, rud = 0) {
  const V = Math.max(p.speed, 30), iV = 1 / V, a = p.ax;
  const vx = p.vel.x * iV, vy = p.vel.y * iV, vz = p.vel.z * iV;
  const c = clamp(vx * dx + vy * dy + vz * dz, -1, 1), ang = Math.acos(c);
  let ex = dx - vx * c, ey = dy - vy * c, ez = dz - vz * c, el = Math.sqrt(ex * ex + ey * ey + ez * ez);
  if (el < 0.02 && c < 0) { ex = -vz; ey = 0; ez = vx; el = Math.sqrt(ex * ex + ez * ez) + 1e-6; }
  el = 1 / Math.max(el, 1e-6);
  const acc = Math.min(ang * 1.5 * V, gMax * G) * el;
  const Lx = ex * acc - vx * vy * G, Ly = ey * acc + G - vy * vy * G, Lz = ez * acc - vz * vy * G;
  const Lr = Lx * a[0] + Ly * a[1] + Lz * a[2], Lu = Lx * a[3] + Ly * a[4] + Lz * a[5];
  const n = Math.sqrt(Lr * Lr + Lu * Lu) / G;
  let phi = Math.atan2(Lr, Lu), nz;
  if (ang < 0.12 && Lu < 0 && a[4] > 0.5) { nz = Math.max(-1, Lu / G); phi = Math.atan2(-a[1], a[4]) * -1; }
  else nz = Math.min(n, gMax) * Math.max(0, Math.cos(phi));
  const roll = clamp(phi * Math.min(1, n * 1.5) * 3.2, -pMax, pMax);
  p.surf.ail = clamp(roll / 3, -1, 1); p.surf.rud = rud;
  stepAir(p, h, nz, roll, rud);
}

const TS = [0.7, 1.5, 2.4, 3.4, 4.6, 6, 7.6, 9.5, 12];
let fanMax = 0;
function climbNeed(world, p, hd, V, clr) {
  const sx = Math.sin(hd), sz = -Math.cos(hd); let g = -1.2; fanMax = 0;
  for (let i = 0; i < TS.length; i++) {
    const s = V * TS[i], th = world.heightAt(p.pos.x + sx * s, p.pos.z + sz * s);
    if (th > fanMax && i < 7) fanMax = th;
    const need = Math.atan((th + clr - p.pos.y) / s);
    if (need > g) g = need;
  }
  return g;
}
const FAN = [0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.4, -2.4];

/** Look ahead along the current track, the wanted heading, and between; sets a.minG / a.avoid / a.pull. */
export function lookAhead(world, p, clr) {
  const a = p.ai, V = Math.max(p.speed, 40);
  const hv = Math.atan2(p.vel.x, -p.vel.z), hd = Math.atan2(a.dx, -a.dz), dh = clamp(wrapPi(hd - hv), -1.3, 1.3);
  const gA = climbNeed(world, p, hv, V, clr); let top = fanMax;
  const gB = climbNeed(world, p, hv + dh * 0.5, V, clr); top = Math.max(top, fanMax);
  const gC = Math.abs(dh) > 0.15 ? climbNeed(world, p, hv + dh, V, clr) : gB; top = Math.max(top, fanMax);
  let need = Math.max(gA, gB, gC);
  a.minG = need; a.avoid = false;
  const steep = p.P.afterburner ? 0.42 : 0.1;
  if (need > steep) {
    let best = gA, bh = hv;
    for (let i = 0; i < FAN.length; i++) {
      const g = climbNeed(world, p, hv + FAN[i], V, clr) + Math.abs(FAN[i]) * 0.06;
      if (g < best - 0.04) { best = g; bh = hv + FAN[i]; if (g < steep * 0.6) break; }
    }
    a.avoid = true; a.avoidH = bh; a.minG = Math.max(best, Math.min(gA, 0.9));
  }
  // room to recover from the present dive
  const sg = clamp(p.vel.y / V, -1, 1);
  a.pull = false;
  if (sg < 0) {
    const n = Math.max(1.2, Math.min(p.gLimit * 0.75, (V / p.P.vStall) ** 2 * 0.8) - 1);
    const loss = V * V / (n * G) * (1 - Math.sqrt(1 - sg * sg)) - V * sg * (0.5 + (p.ax[4] < 0.3 ? 0.9 : 0.2));
    if (p.pos.y - loss < Math.max(top, p.groundY) + clr * 0.55) a.pull = true;
  }
}

/** Apply terrain limits to the wanted direction and fly it. */
export function flyAi(p, h, gMax, pMax) {
  const a = p.ai, V = Math.max(p.speed, 1);
  let dx = a.dx, dy = a.dy, dz = a.dz, g = gMax;
  const vs = p.P.vStall;
  if (a.avoid || a.pull) {
    const hd = a.avoid ? a.avoidH : Math.atan2(p.vel.x, -p.vel.z);
    const gm = clamp(Math.max(a.minG + 0.08, a.pull ? 0.3 : 0), -0.2, 1.1), c = Math.cos(gm);
    dx = Math.sin(hd) * c; dy = Math.sin(gm); dz = -Math.cos(hd) * c;
    g = p.gLimit; pMax = Math.max(pMax, p.P.afterburner ? 3 : pMax);
  } else {
    let gd = Math.asin(clamp(dy, -1, 1)); const g0 = gd;
    if (gd < a.minG) gd = a.minG;
    const top = V < vs * 2.2 ? Math.max(0, (V - vs * 1.3) / (vs * 0.9)) * 0.9 : 1.3; // do not hang on the prop
    if (gd > top && a.minG < top) gd = top;
    if (gd !== g0) {
      const hl = Math.sqrt(dx * dx + dz * dz);
      let ux, uz; if (hl > 0.02) { ux = dx / hl; uz = dz / hl; } else { const s = 1 / Math.max(1, Math.sqrt(p.vel.x ** 2 + p.vel.z ** 2)); ux = p.vel.x * s; uz = p.vel.z * s; }
      dx = ux * Math.cos(gd); dy = Math.sin(gd); dz = uz * Math.cos(gd);
    }
    if (V < vs * 2) g = Math.min(g, Math.max(1.3, (V / vs) ** 2 * 0.75));
  }
  p.throttle = a.thr; if (p.P.afterburner && (a.avoid || a.pull) && V < 330) p.throttle = a.pull && !a.avoid ? 0.6 : 1;
  p.brake += ((a.pull && !a.avoid && V > 200 ? 1 : a.brake) - p.brake) * Math.min(1, h * 4);
  if (!p.P.afterburner) p.brake = 0;
  steer(p, h, dx, dy, dz, g, pMax);
}

const setDir = (a, x, y, z) => { const l = 1 / Math.max(1e-6, Math.sqrt(x * x + y * y + z * z)); a.dx = x * l; a.dy = y * l; a.dz = z * l; };
/** Speed hold through throttle; ab allows the burner. */
export function holdSpeed(p, want, ab) {
  const e = (want - p.speed) / Math.max(12, want * 0.12), a = p.ai;
  a.thr = clamp((p.P.prop ? 0.7 : 0.68) + e * 0.45, 0, ab && e > 0.5 ? 1 : p.P.afterburner ? 0.89 : 1);
  a.brake = e < -1 ? 1 : 0;
}

/** ~10 Hz decision step for a fighter. */
export function thinkFighter(sim, p, dt) {
  const a = p.ai, S = p.team === 1 ? sim.skill : p.skillRef, sk = a.skill;
  a.t += dt; a.defCd -= dt; a.flareCd -= dt; a.wT -= dt;
  let t = a.target;
  const hard = Math.min(p.gLimit, S.g * (1 + sk * 0.12));
  a.g = hard;
  const cruise = S.speed * (1 + sk * 0.05);
  a.lead = null;

  // missile inbound: flares and a hard beam
  let threat = null;
  for (let i = 0; i < sim.missiles.length; i++) {
    const m = sim.missiles[i];
    if (m.target === p && m.pos.distanceToSquared(p.pos) < 2600 * 2600) { threat = m; break; }
  }
  if (threat) {
    if (a.flareCd <= 0 && p.flares > 0) {
      a.flareCd = 0.7;
      if (Math.random() < S.flareP) sim._dropFlare(p);
    }
    const x = threat.pos.x - p.pos.x, z = threat.pos.z - p.pos.z, s = (p.vel.x * z - p.vel.z * x) > 0 ? 1 : -1;
    setDir(a, z * s, -0.25 * Math.sqrt(x * x + z * z), -x * s); a.thr = 0.85; a.brake = 0;
    return;
  }
  if (!t || !t.alive) {
    // nobody to fight: loose orbit of the player
    const q = sim.player, ang = sim.time * 0.05 + a.slot * 2;
    setDir(a, q.pos.x + Math.sin(ang) * 1800 - p.pos.x, Math.max(q.pos.y + 200, 700) - p.pos.y, q.pos.z + Math.cos(ang) * 1800 - p.pos.z);
    holdSpeed(p, cruise, false); a.g = 3; return;
  }
  const dx = t.pos.x - p.pos.x, dy = t.pos.y - p.pos.y, dz = t.pos.z - p.pos.z, R = Math.max(1, Math.sqrt(dx * dx + dy * dy + dz * dz));
  const na = p.ax, ta = t.ax, off = (dx * na[6] + dy * na[7] + dz * na[8]) / R, tail = -(dx * ta[6] + dy * ta[7] + dz * ta[8]) / R;
  // off: cos of target off my nose. tail: cos of me off the target's nose.

  // defensive break
  if (a.mode !== 'defend' && off < 0.1 && tail > 0.86 && R < 2000 && a.defCd <= 0) {
    a.defCd = 2;
    if (Math.random() < S.breakP) { a.mode = 'defend'; a.t = 0; a.side = Math.random() < 0.5 ? -1 : 1; }
  }
  if (a.mode === 'defend') {
    if (a.t > 7 || off > 0.4 || (tail < 0.3 && a.t > 2) || R > 3000) { a.mode = off > 0.2 ? 'attack' : 'extend'; a.t = 0; a.defCd = 4; a.atkT = 0; }
    else {
      const k = Math.floor(a.t / 2.6) % 2 ? -0.6 : 1; // reverse now and then
      const hx = p.vel.x, hz = p.vel.z, hl = Math.sqrt(hx * hx + hz * hz) + 1, sd = a.side * k;
      setDir(a, -hz / hl * sd + dx / R * 0.5, p.agl > 900 ? -0.3 : 0.12, hx / hl * sd + dz / R * 0.5);
      a.thr = p.speed < 200 ? 1 : 0.8; a.brake = 0; return;
    }
  }
  if (a.mode === 'extend') {
    if (a.t > S.extendT || R > 6000) { a.mode = 'attack'; a.t = 0; a.atkT = 0; }
    else {
      a.jink += dt * 0.8;
      const w = Math.sin(a.jink + a.slot) * 0.5, hx = p.vel.x, hz = p.vel.z, hl = Math.sqrt(hx * hx + hz * hz) + 1;
      setDir(a, hx / hl - hz / hl * w, clamp((Math.max(900, t.pos.y) - p.pos.y) / 2500, -0.3, 0.3), hz / hl + hx / hl * w);
      holdSpeed(p, cruise * 1.03, sk > 0.8); a.g = Math.min(hard, 3.5); return;
    }
  }

  const shooter = p.team === 0 || a.token || t !== sim.player;
  if (!shooter) {
    // wait for a turn: hang off to one side behind the target
    const s = a.slot % 2 ? 1 : -1;
    setDir(a, dx - ta[6] * 1100 + ta[0] * s * 900, dy + 250, dz - ta[8] * 1100 + ta[2] * s * 900);
    holdSpeed(p, clamp(t.speed + (R - 1400) * 0.04, cruise * 0.8, R > 5000 ? 380 : cruise * 1.15), R > 3500);
    a.g = Math.min(hard, 4.5); return;
  }
  a.atkT += off > 0.5 && R < 2500 ? dt : dt * 0.3;
  if (a.atkT > S.attackT * (1 + sk * 0.3) && t === sim.player) { a.mode = 'extend'; a.t = 0; return; }
  if (R < 260 && off > 0.3) { // too close: slide off to the side
    setDir(a, dx + na[0] * R * a.side, dy + R * 0.9, dz + na[2] * R * a.side); holdSpeed(p, t.speed * 0.9, false); return;
  }
  if (R < 1600) {
    const tt = sim._lead(p, t, a);
    if (tt > 0) setDir(a, a.wx - p.pos.x, a.wy - p.pos.y, a.wz - p.pos.z); else setDir(a, dx, dy, dz);
    // nose lies above the velocity vector by alpha: aim the nose, not the path
    const V = Math.max(1, p.speed), k = R < 1100 && off > 0.8 ? 1 : 0;
    a.dx -= (na[6] - p.vel.x / V) * k; a.dy -= (na[7] - p.vel.y / V) * k; a.dz -= (na[8] - p.vel.z / V) * k;
    setDir(a, a.dx, a.dy, a.dz);
    if (tt > 0) a.lead = t;
  } else setDir(a, dx, dy + (R > 3000 ? 150 : 0), dz);
  const want = R > 3000 ? clamp(t.speed + 90, cruise, 390) : R > 900 ? Math.max(cruise * 0.9, t.speed + 25) : t.speed + (R - 450) * 0.08;
  holdSpeed(p, clamp(want, 120, p.team === 0 || R > 3000 ? 400 : cruise * 1.35), R > 1500 || p.speed < 170);

  // missile
  if (p.missiles > 0 && a.mslCd <= 0 && off > 0.96 && R > 1100 && R < 4500 && sim._mayMissile(p, t)) {
    a.mslCd = S.missileCd * (0.7 + Math.random() * 0.6); sim._launch(p, t);
  }
}

/** Per-step trigger control. */
export function gunAi(sim, p, h) {
  const a = p.ai, S = p.team === 1 ? sim.skill : p.skillRef; a.mslCd -= h;
  p.firing = false;
  const t = a.lead; if (!t || !t.alive || a.avoid || a.pull) { a.pauseT = Math.max(a.pauseT - h, 0.15); return; }
  if (a.burstT > 0) {
    a.burstT -= h; p.firing = true;
    if (a.burstT <= 0) a.pauseT = S.pause * (0.6 + Math.random() * 0.8) * (1 - a.skill * 0.2);
    sim._gun(p, h, t, a.ex, a.ey); return;
  }
  a.pauseT -= h; if (a.pauseT > 0) return;
  const lx = a.wx - p.pos.x, ly = a.wy - p.pos.y, lz = a.wz - p.pos.z, l = Math.sqrt(lx * lx + ly * ly + lz * lz), n = p.ax;
  if (l < S.range * 1.1 && l > 90 && (lx * n[6] + ly * n[7] + lz * n[8]) / l > 0.9965) {
    a.burstT = S.burst * (0.7 + Math.random() * 0.6);
    const e = S.err * (1 - a.skill * 0.3), r = e * Math.sqrt(Math.random()) + e * 0.15, b = Math.random() * 6.28;
    a.ex = Math.cos(b) * r; a.ey = Math.sin(b) * r;
  }
}

/** Waypoint wanderer for civil traffic. */
export function thinkCivil(sim, p) {
  const a = p.ai, q = sim.player;
  const d2 = (a.wx - p.pos.x) ** 2 + (a.wz - p.pos.z) ** 2;
  if (a.wT-- <= 0 || d2 < 600 * 600) {
    const b = Math.random() * 6.28, r = 1500 + Math.random() * 5000;
    a.wx = q.pos.x + Math.sin(b) * r; a.wz = q.pos.z + Math.cos(b) * r; a.wT = 400;
    a.wy = Math.max(sim.world.heightAt(a.wx, a.wz) + 450, clamp(q.pos.y + (Math.random() - 0.5) * 500, 500, 2600));
  }
  const dx = a.wx - p.pos.x, dz = a.wz - p.pos.z, l = Math.sqrt(dx * dx + dz * dz) + 1;
  setDir(a, dx / l, clamp((a.wy - p.pos.y) / 1200, -0.08, 0.08), dz / l);
  holdSpeed(p, p.drone ? 150 : 56, false); a.g = p.drone ? 2.2 : 1.5;
}

/** Fly towards a point / heading with speed hold (bombers, formation). */
export function flyPath(p, x, y, z, speed, ab, climb = 0.12) {
  const a = p.ai, dx = x - p.pos.x, dz = z - p.pos.z, l = Math.sqrt(dx * dx + dz * dz) + 1;
  setDir(a, dx / l, clamp((y - p.pos.y) / Math.max(1500, l * 0.4), -climb, climb), dz / l);
  holdSpeed(p, speed, ab);
}
export { neutralG };

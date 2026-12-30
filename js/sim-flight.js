// Flight dynamics: force based translation, fly-by-wire style rate command rotation.
// All scalar maths, no allocation. World frame: +X east, +Y up, +Z south. Body: nose -Z, up +Y, right +X.
import { RE, netWeight, rocket, airGrip, track } from './sim-space.js';

export const G = 9.81;
const DEG = Math.PI / 180;

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const wrapPi = (a) => { a = (a + Math.PI) % (2 * Math.PI); return a < 0 ? a + Math.PI : a - Math.PI; };

const JET = {
  mass: 15000, S: 38, CLa: 4.2, CL0: 0, aStall: 22.5 * DEG, aLim: 26 * DEG, aMin: -13 * DEG,
  CD0: 0.030, K: 0.115, flapCL: 0.42, flapCD: 0.03, gearCD: 0.022, brakeCD: 0.075,
  gMax: 9, gMin: -3, pMax: 220 * DEG, qMax: 1.25, betaMax: 9 * DEG,
  kA: 5, kB: 2.6, tauPQ: 0.06, tauRoll: 0.11, qRef: 5200, vStall: 61,
  mil: 82000, afterburner: 192000, prop: 0, gearH: 2.1, bellyH: 1.1, sinkMax: 8.5, vRot: 82, rotMax: 13 * DEG,
  brakeDecel: 5.2, turnR: 14, ammo: 578, missiles: 8, flares: 40, gunRate: 60, radius: 9,
};
const CESSNA = {
  mass: 1050, S: 16.2, CLa: 5.0, CL0: 0.3, aStall: 15.5 * DEG, aLim: 18.5 * DEG, aMin: -10 * DEG,
  CD0: 0.031, K: 0.056, flapCL: 0.55, flapCD: 0.035, gearCD: 0, brakeCD: 0,
  gMax: 3.8, gMin: -1.5, pMax: 85 * DEG, qMax: 0.8, betaMax: 13 * DEG,
  kA: 3.8, kB: 2.0, tauPQ: 0.08, tauRoll: 0.16, qRef: 700, vStall: 25,
  mil: 2700, afterburner: 0, prop: 98000, gearH: 1.3, bellyH: 1.0, sinkMax: 5.5, vRot: 27, rotMax: 11 * DEG,
  brakeDecel: 4, turnR: 9, ammo: 0, missiles: 0, flares: 0, gunRate: 0, radius: 6,
};
const BEAR = {
  ...CESSNA, mass: 120000, S: 310, CL0: 0.1, CD0: 0.022, K: 0.045, gMax: 2.2, gMin: 0, pMax: 22 * DEG, qMax: 0.25,
  qRef: 4000, vStall: 80, mil: 420000, prop: 3.4e7, gearH: 4, bellyH: 3, tauRoll: 0.5, tauPQ: 0.2, kA: 1.6, kB: 1, radius: 20,
};
/** CT-114 Tutor, the Snowbirds' aircraft: small, light, one modest engine, no burner and no weapons, but fully aerobatic. */
const TUTOR = {
  ...JET, mass: 3300, S: 20.4, CLa: 4.9, CL0: 0.08, aStall: 17 * DEG, aLim: 19 * DEG, aMin: -11 * DEG, CD0: 0.0235, K: 0.062, flapCL: 0.5, flapCD: 0.04, brakeCD: 0.06,
  gMax: 7, gMin: -3, pMax: 200 * DEG, qMax: 1.2, qRef: 3200, vStall: 40, mil: 12700, afterburner: 12700, noBurner: true, dive: 0.72, gearH: 1.25, bellyH: 0.75, vRot: 47, sinkMax: 7,
  turnR: 9, ammo: 0, missiles: 0, flares: 0, gunRate: 0, radius: 6,
};
/** CF-104X: a Starfighter with a rocket in the tail, after the real NF-104A. Zooms out of the atmosphere, cannot stay there. */
const ZOOM = {
  ...JET, mass: 9800, S: 19, CLa: 3.6, aStall: 17 * DEG, aLim: 20 * DEG, CD0: 0.019, K: 0.17, gMax: 7.3, pMax: 200 * DEG, vStall: 84, vRot: 96, mil: 52000, afterburner: 98000, flapCL: 0.55, rotMax: 11 * DEG,
  gearH: 1.9, bellyH: 1.0, sinkMax: 7.5, space: true, rocket: { above: 10000, time: 75, a0: 15, a1: 21 }, hyper: 1, radius: 8,
};
/** Raven: a made-up spaceplane. Jets near the ground, rocket above 10 km, enough fuel to reach orbit and come home. */
const RAVEN = {
  ...JET, mass: 16000, S: 46, CLa: 3.0, aStall: 31 * DEG, aLim: 32 * DEG, aMin: -12 * DEG, CD0: 0.022, K: 0.15, hyper: 2.6, gMax: 6, gMin: -2.5, pMax: 140 * DEG, vStall: 62, vRot: 86, mil: 105000, afterburner: 205000,
  gearH: 2.0, bellyH: 1.0, space: true, orbiter: true, laser: true, rocket: { above: 10000, time: 390, a0: 18, a1: 38 }, ammo: 0, missiles: 0, flares: 0, gunRate: 0,
};
/** Puffin: a made-up little jet that also swims. In the air a forgiving trainer; under water see sim-sea.js. */
const PUFFIN = { ...TUTOR, mass: 3200, S: 25, mil: 25000, afterburner: 25000, dive: 0.62, brakeCD: 0.17, flapCD: 0.07, gMax: 6.5, vStall: 34, vRot: 42, gearH: 1.35, bellyH: 0.8, diver: true, radius: 6 };
export const PARAMS = { puffin: PUFFIN, tutor: TUTOR, zoom: ZOOM, raven: RAVEN, jet: JET, bandit: { ...JET, flares: 12, missiles: 3 }, cessna: CESSNA, bear: BEAR };

export const airDensity = (y) => y < 20000 ? 1.225 * Math.exp(-Math.max(0, y) / 9500) : 0.149229 * Math.exp((20000 - y) / 7000);
export const soundSpeed = (y) => Math.max(295, 340.3 - 0.0041 * Math.max(0, y));

export function setHPR(q, heading, pitch, roll) {
  const cy = Math.cos(-heading / 2), sy = Math.sin(-heading / 2);
  const cx = Math.cos(pitch / 2), sx = Math.sin(pitch / 2);
  const cz = Math.cos(-roll / 2), sz = Math.sin(-roll / 2);
  const w1 = cy * cx, x1 = cy * sx, y1 = sy * cx, z1 = -sy * sx; // Ry * Rx, then * Rz
  q.set(x1 * cz + y1 * sz, y1 * cz - x1 * sz, z1 * cz + w1 * sz, w1 * cz - z1 * sz);
}

const SLIDE = 45;   // m/s sideways at full stick, thrusters only
/** Refresh body axes and the derived read-outs from quat / vel. */
export function derive(p) {
  const x = p.quat.x, y = p.quat.y, z = p.quat.z, w = p.quat.w, a = p.ax;
  a[0] = 1 - 2 * (y * y + z * z); a[1] = 2 * (x * y + z * w); a[2] = 2 * (x * z - y * w);      // right
  a[3] = 2 * (x * y - z * w); a[4] = 1 - 2 * (x * x + z * z); a[5] = 2 * (y * z + x * w);      // up
  a[6] = -2 * (x * z + y * w); a[7] = -2 * (y * z - x * w); a[8] = -(1 - 2 * (x * x + y * y)); // nose
  const v = p.vel, V = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  p.speed = V;
  p.mach = V / soundSpeed(p.pos.y);
  p.pitch = Math.asin(clamp(a[7], -1, 1));
  if (Math.abs(a[7]) < 0.9995) {
    const h = Math.atan2(a[6], -a[8]);
    p.heading = h < 0 ? h + 2 * Math.PI : h;
    p.roll = Math.atan2(-a[1], a[4]);
  }
}

export function liftCoef(P, al, flaps) {
  const aS = P.aStall, aa = Math.abs(al);
  let c;
  if (aa <= aS) c = P.CL0 + P.CLa * al;
  else {
    const s = al > 0 ? 1 : -1, t = smooth(aa, aS, aS + 0.2);
    c = s * (P.CLa * aS * (1 - t) + 0.95 * Math.sin(2 * aa) * t) + P.CL0 * (1 - t);
  }
  return c + P.flapCL * flaps * (aa < aS ? 1 : Math.max(0, 1 - (aa - aS) * 4));
}

function dragCoef(P, p, al, CL, mach) {
  let c0 = P.CD0;
  if (P.afterburner && !P.noBurner && mach > 0.8) c0 += mach < 1.02 ? 0.021 * smooth(mach, 0.8, 1.02) : 0.021 - 0.0135 * smooth(mach, 1.02, 1.35);
  const sep = Math.max(0, Math.abs(al) - P.aStall * 0.85), s = Math.sin(al);
  if (P.dive && mach > P.dive) c0 += 0.9 * (mach - P.dive) ** 2 + 0.05 * (mach - P.dive);   // straight wing: the drag rise comes early
  return c0 + P.K * (P.hyper > 1 ? 1 + (P.hyper - 1) * smooth(mach, 2.5, 6) : 1) * CL * CL + 1.1 * s * s * Math.min(1, sep * 6) + P.flapCD * p.flaps + P.gearCD * p.gear + P.brakeCD * p.brake;
}

/** Engine spool and thrust (N). */
function thrust(P, p, h, rho) {
  const cmd = p.throttle;
  const abT = P.afterburner && !P.noBurner && cmd > 0.9 ? Math.min(1, 0.4 + 6 * (cmd - 0.9)) : 0;
  p.ab += (abT - p.ab) * (1 - Math.exp(-h / 0.28));
  if (p.ab < 0.001) p.ab = 0;
  p.spool += (cmd - p.spool) * (1 - Math.exp(-h / (P.prop ? 0.35 : 0.55)));
  p.rpm = P.prop ? 0.28 + 0.72 * p.spool : 0.35 + 0.65 * p.spool;
  const lapse = Math.pow(rho / 1.225, 0.75) * p.thrustMul;
  if (P.prop) return Math.min(P.mil, P.prop / Math.max(20, p.speed)) * p.spool * lapse;
  const dry = Math.min(1, p.spool / 0.9), ram = 0.84 + 0.16 * Math.min(1, p.mach / 0.6);
  return (P.mil * (0.03 + 0.97 * Math.pow(dry, 2.7)) + (P.afterburner - P.mil) * p.ab) * lapse * ram;
}

/** One airborne step. nz = load factor command, roll = roll rate command (rad/s), rud -1..1. */
export function stepAir(p, h, nz, roll, rud) {
  const P = p.P, v = p.vel, a = p.ax;
  const V = Math.max(0.01, p.speed), iV = 1 / V;
  const rho = airDensity(p.pos.y), qd = 0.5 * rho * V * V, qS = qd * P.S;
  const hx = v.x * iV, hy = v.y * iV, hz = v.z * iV;
  const vr = hx * a[0] + hy * a[1] + hz * a[2], vu = hx * a[3] + hy * a[4] + hz * a[5], vf = hx * a[6] + hy * a[7] + hz * a[8];
  const al = V > 1 ? Math.atan2(-vu, vf) : 0, be = V > 1 ? Math.asin(clamp(vr, -1, 1)) : 0;
  p.aoa = al; p.slip = be;

  // forces
  const CL = liftCoef(P, al, p.flaps), CD = dragCoef(P, p, al, CL, p.mach);
  let lx = a[1] * hz - a[2] * hy, ly = a[2] * hx - a[0] * hz, lz = a[0] * hy - a[1] * hx; // right x velocity
  const ll = 1 / Math.max(1e-3, Math.sqrt(lx * lx + ly * ly + lz * lz));
  lx *= ll; ly *= ll; lz *= ll;
  const im = 1 / P.mass, T = thrust(P, p, h, rho) * im + (P.rocket ? rocket(P, p, h) : 0);
  const L = qS * CL * im, D = qS * CD * im, Y = -1.3 * be * qS * im;
  const ax = T * a[6] + L * lx - D * hx + Y * a[0];
  const ay = T * a[7] + L * ly - D * hy + Y * a[1] - (P.space ? netWeight(p) : G);
  const az = T * a[8] + L * lz - D * hz + Y * a[2];
  p.accX = ax; p.accY = ay; p.accZ = az;
  p.g += (L / G - p.g) * (1 - Math.exp(-h / 0.06));

  // rotation: follow the flight path, regulate alpha and beta, roll about the velocity vector
  const auth = clamp(qd / P.qRef, 0.18, 1), sa = Math.sqrt(auth);
  nz = clamp(nz, P.gMin, p.gLimit);
  // Full stick at fighting speed rides the best-lift edge without the post-stall drag; only slow flight can stall.
  const aMax = P.orbiter ? P.aLim : P.afterburner ? P.aLim + (0.335 - P.aLim) * smooth(V, 85, 115) : P.aLim;
  const aC = clamp((nz * P.mass * G / Math.max(qS, 1) - P.CL0 - P.flapCL * p.flaps) / P.CLa, P.aMin, aMax);
  const iv2 = 1 / Math.max(V * V, P.vStall * P.vStall * 0.2);
  const wx = (v.y * az - v.z * ay) * iv2, wy = (v.z * ax - v.x * az) * iv2, wz = (v.x * ay - v.y * ax) * iv2;
  const aErr = clamp(P.kA * (aC - al), -P.qMax, P.qMax) * sa;
  const cX = clamp(wx * a[0] + wy * a[1] + wz * a[2], -1, 1) + aErr;
  const bC = -rud * P.betaMax * (P.afterburner ? clamp(1.4 - p.mach, 0.3, 1) : 1);
  const cY = clamp(wx * a[3] + wy * a[4] + wz * a[5], -1, 1) + clamp(-P.kB * (be - bC), -0.9, 0.9) * sa;
  const kf = 1 - Math.exp(-h / P.tauPQ), kr = 1 - Math.exp(-h / P.tauRoll);
  let tx = cX, ty = cY, tr = roll * auth;
  if (P.space) {                                           // thin air: the thrusters take over and the stick sets a turning rate
    const k = airGrip(qd), s = p.stick, man = p.auto === 'off'; p.grip = k;
    if (P.orbiter) {                                       // a spaceship, not an aeroplane: stick across turns the nose that way and slides the ship along, rudder is pure roll
      const u = man ? 1 - k : 0, f = 1 - Math.exp(-h / 0.3), S = p.shift, go = (x) => x * (0.4 + 0.6 * Math.abs(x)), X = go(s.r) * SLIDE * u, Y = go(s.p) * SLIDE * u;
      S.x += (a[0] * X + a[3] * Y - S.x) * f; S.y += (a[1] * X + a[4] * Y - S.y) * f; S.z += (a[2] * X + a[5] * Y - S.z) * f;
      if (k < 1) { const u = 1 - k; tx = tx * k + (man ? go(s.p) * 1.0 : p.rcs[0]) * u; ty = ty * k + (man ? -go(s.r) * 1.1 : p.rcs[1]) * u; tr = tr * k + (man ? go(s.y) * 1.5 : p.rcs[2]) * u; }
    } else if (k < 1) { const u = 1 - k; tx = tx * k + (man ? s.p * 0.45 : p.rcs[0]) * u; ty = ty * k + (man ? -s.y * 0.35 : p.rcs[1]) * u; tr = tr * k + (man ? s.r * 0.9 : p.rcs[2]) * u; }
    const J = p.jets, u = 1 - k, n = man ? 0.45 : 0, S = p.shift, ship = P.orbiter; J[0] = ((tx - p.wx) * 1.4 + n * s.p) * u; J[1] = ((ty - p.wy) * 1.4 - n * (ship ? s.r : s.y)) * u; J[2] = ((tr - p.wr) * 1.0 + n * (ship ? s.y : s.r)) * u;      // what the thrusters are asked for, drawn by thrusters.js
    const e = ship && man ? 0.6 * u : 0; J[3] = e * s.r; J[4] = e * s.p; J[5] = 0; if (!man) for (let i = 0; i < 3; i++) if (Math.abs(J[i]) < 0.02) J[i] = 0;
  }
  p.wx += (tx - p.wx) * kf; p.wy += (ty - p.wy) * kf; p.wr += (tr - p.wr) * kr;
  let ox = p.wx, oy = p.wy, oz = -p.wr;
  if (vf > 0.6 && !(P.space && p.grip < 0.5)) { ox += p.wr * vr; oy += p.wr * vu; oz = -p.wr * vf; }
  p.surf.ele = clamp(aErr / P.qMax * 1.2 + (nz - 1) / P.gMax * 0.6, -1, 1);

  v.x += ax * h; v.y += ay * h; v.z += az * h;
  if (P.space) {                                           // round Earth: height changes trade against sideways speed, distance is measured on the ground
    const r0 = RE + p.pos.y; p.pos.y += v.y * h; const k = r0 / (RE + p.pos.y), g = h * RE / r0; v.x *= k; v.z *= k; p.pos.x += v.x * g; p.pos.z += v.z * g; let sx = 0, sz = 0; if (P.orbiter) { const S = p.shift; sx = S.x * g; sz = S.z * g; p.pos.x += sx; p.pos.z += sz; p.pos.y += S.y * h; }     // sliding moves the ship but leaves its orbit alone
    rotate(p.quat, ox * h, oy * h, oz * h); p.heat = 1.4e-10 * Math.sqrt(rho) * V * V * V; if (track(p, v.x * g + sx, v.z * g + sz)) p.jumped = true;
  } else { p.pos.x += v.x * h; p.pos.y += v.y * h; p.pos.z += v.z * h; rotate(p.quat, ox * h, oy * h, oz * h); }
  // The jet at high speed is alpha limited by g, so only flag a stall when it is also slow.
  const st = smooth(al, P.aStall * 0.82, P.aStall * 1.06) * (P.afterburner ? smooth(-V, -125, -85) : 1);
  p.stall += (st - p.stall) * (1 - Math.exp(-h / 0.12));
  derive(p);
}

export function rotate(q, rx, ry, rz) {
  const hx = rx * 0.5, hy = ry * 0.5, hz = rz * 0.5, x = q.x, y = q.y, z = q.z, w = q.w;
  const nx = x + w * hx + y * hz - z * hy, ny = y + w * hy + z * hx - x * hz;
  const nz = z + w * hz + x * hy - y * hx, nw = w - x * hx - y * hy - z * hz;
  const n = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
  q.set(nx * n, ny * n, nz * n, nw * n);
}

/** Load factor that holds the flight path (level turn) with the stick released. */
export function neutralG(p) {
  const V = Math.max(p.speed, 1), sg = p.vel.y / V, cg = Math.sqrt(Math.max(0.0001, 1 - sg * sg));
  const c = clamp(p.ax[4] / Math.max(cg, 0.15), -1, 1); // cos of bank about the velocity vector
  const t = smooth(c, 0.2, 0.45);
  return cg * (c * (1 - t) + t / Math.max(c, 0.2)) * (p.P.space ? netWeight(p) / G : 1);
}

const REL = 0.8; // <1 allows for the lag of the pitch loop itself
/** Convert stick input into load factor + roll rate and step. Used by the player. */
export function stepPilot(p, h, pitch, roll, yaw) {
  const P = p.P, s = p.stick, k = 1 - Math.exp(-h / 0.07);
  s.p += (pitch - s.p) * k; s.r += (roll - s.r) * k; s.y += (yaw - s.y) * (1 - Math.exp(-h / 0.12));
  const V = Math.max(p.speed, 1), gamma = Math.asin(clamp(p.vel.y / V, -1, 1));
  const n0 = neutralG(p);
  p.relR = Math.abs(roll) > 0.03 ? 0 : p.relR + h;
  const sp = s.p * (0.55 + 0.45 * Math.abs(s.p));
  // Easing off a pull: unload only as fast as the flight path swings up to meet the nose, so the nose stays where it was put
  // instead of dropping back by the angle of attack.
  const want = sp >= 0 ? sp * (P.gMax - Math.min(n0, P.gMax)) : sp * (n0 - P.gMin); let nx = s.nx || 0;
  if (nx * want < 0 || Math.abs(want) >= Math.abs(nx)) nx = want;
  else {
    const got = Math.max(0, (p.g - n0) * Math.sign(nx)); if (Math.abs(nx) > got) nx = Math.sign(nx) * Math.max(got, Math.abs(want));
    const tau = clamp(REL * V * P.mass / (0.5 * airDensity(p.pos.y) * V * V * P.S * P.CLa), 0.12, 1.6); nx += (want - nx) * (1 - Math.exp(-h / tau));
  }
  s.nx = nx; let nz = n0 + nx; p.relP = Math.abs(pitch) > 0.03 || Math.abs(nx) > 0.12 ? 0 : p.relP + h;
  if (p.relP < 0.4 || Math.abs(p.roll) > 1.15 || Math.abs(gamma) > 1.3) p.holdG = p.relP < 0.4 ? gamma : clamp(gamma, -0.5, 1.3);
  else {
    // Too slow with hands off: ease the nose down instead of mushing into a stall.
    if (Math.abs(p.holdG) < 0.035 && p.agl > 150) p.holdG *= 1 - 0.6 * h; // nearly level: settle level
    const slow = P.vStall * (1.18 - 0.15 * p.flaps);
    if (V < slow && p.agl > 25) p.holdG = Math.max(-0.35, p.holdG - h * 0.12 * (1 + (slow - V) / slow * 6));
    nz += clamp((p.holdG - gamma) * V / G * 1.1, -0.6, 0.6);
  }
  if (gamma < -1.05 && p.relP > 0.4 && p.ax[4] > 0) nz += 1.5; // hands off in a near-vertical dive: ease out of it
  let rate = s.r * (0.35 + 0.65 * Math.abs(s.r)) * P.pMax * (1 - 0.35 * smooth(p.g, 4, 9));
  rate += s.y * (P.afterburner ? 0.25 : 0.2);
  if (p.relR < 0.3 || Math.abs(p.pitch) > 1.1 || Math.abs(yaw) > 0.05) p.holdR = p.roll;
  else {
    if (Math.abs(p.holdR) < (P.prop ? 0.14 : 0.07)) p.holdR *= 1 - h;
    rate += clamp(wrapPi(p.holdR - p.roll) * 2, -0.4, 0.4);
  }
  p.surf.ail = s.r; p.surf.rud = s.y;
  if (P.space && p.auto !== 'off') { nz = p.cmd.nz; rate = p.cmd.roll; }
  stepAir(p, h, nz, rate, s.y);
  p.surf.ele = clamp(p.surf.ele * 0.4 + s.p * 0.8, -1, 1);
  if (P.space) { const k = p.grip; p.surf.ele *= k; p.surf.ail *= k; p.surf.rud *= k; }      // no air, nothing for flaps and rudders to push on: they stay still and the thrusters do the work
}

/** Rolling on the gear. Returns a crash cause or null. */
export function stepGround(p, h, world, pitch, roll, yaw, brake) {
  const P = p.P, s = p.stick, k = 1 - Math.exp(-h / 0.08);
  s.p += (pitch - s.p) * k; s.r += (roll - s.r) * k; s.y += (yaw - s.y) * k; s.nx = 0;
  p.surf.ail = s.r; p.surf.ele = s.p; p.surf.rud = s.y;
  const x = p.pos.x, z = p.pos.z, d = 6, g0 = world.heightAt(x, z);
  const fx = Math.sin(p.heading), fz = -Math.cos(p.heading), rx = -fz, rz = fx;
  const sF = (world.heightAt(x + fx * d, z + fz * d) - world.heightAt(x - fx * d, z - fz * d)) / (2 * d);
  const sR = (world.heightAt(x + rx * d, z + rz * d) - world.heightAt(x - rx * d, z - rz * d)) / (2 * d);
  if (g0 < 0.8 && world.isWater(x, z)) return 'water';
  const v = p.vel;
  let vF = v.x * fx + v.z * fz, vR = v.x * rx + v.z * rz;
  if ((Math.abs(sF) > 0.32 || Math.abs(sR) > 0.36) && Math.abs(vF) > 12) return 'terrain';

  const V = Math.abs(vF), rho = airDensity(p.pos.y), qS = 0.5 * rho * V * V * P.S;
  const rotT = s.p > 0.05 ? Math.min(1, s.p * 1.3) * P.rotMax * clamp((V - 0.62 * P.vRot) / (0.3 * P.vRot), 0, 1) : 0;
  p.gp += clamp(rotT - p.gp, -0.16 * h, 0.2 * h);
  let CL = liftCoef(P, p.gp, p.flaps);
  if (p.throttle < 0.4) CL *= 0.4; // lift dump, keeps landings planted
  p.speed = V; p.mach = V / 340;
  const T = thrust(P, p, h, rho) / P.mass, D = qS * dragCoef(P, p, p.gp, CL, p.mach) / P.mass, L = qS * CL / P.mass;
  const N = G - L - T * Math.sin(p.gp);
  const dec = (0.018 * G + (brake ? P.brakeDecel : p.throttle < 0.06 ? 1.3 : 0)) * clamp(N / G, 0, 1);
  vF += (T * Math.cos(p.gp) - G * sF) * h;
  const loss = (dec + D) * h;
  vF = Math.abs(vF) <= loss ? 0 : vF - Math.sign(vF) * loss;
  vR *= Math.exp(-h / 0.15);
  const steer = clamp(s.y + s.r * 0.7, -1, 1);
  const lim = clamp(0.32 * G / Math.max(1, V), 0, 0.7), rate = clamp(steer * Math.max(0, vF) / P.turnR, -lim, lim);
  p.wy = -rate; p.wx = 0; p.wr = 0;
  p.heading += rate * h;
  const nfx = Math.sin(p.heading), nfz = -Math.cos(p.heading);
  v.x = nfx * vF - nfz * vR; v.z = nfz * vF + nfx * vR; v.y = sF * vF;
  p.pos.x += v.x * h; p.pos.z += v.z * h;
  const yT = world.heightAt(p.pos.x, p.pos.z) + P.gearH;
  p.accX = p.accY = p.accZ = 0;
  p.g += ((L + Math.max(0, N)) / G - p.g) * k;
  p.aoa = p.gp; p.slip = 0; p.stall = 0; p.agl = 0;
  if ((N <= 0 && V > P.vStall * 0.75) || yT < p.pos.y - 0.7) {
    p.onGround = false; p.airT = 0; p.relP = p.relR = 0;
    v.y += 0.4; p.pos.y += 0.02;
  } else p.pos.y += (yT - p.pos.y) * (1 - Math.exp(-h / 0.04));
  p.gRoll += (Math.atan(-sR) - p.gRoll) * k;
  p.gSl += (Math.atan(sF) - p.gSl) * k;
  setHPR(p.quat, p.heading, p.gp + p.gSl, p.gRoll);
  derive(p);
  return null;
}

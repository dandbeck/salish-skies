// Round-Earth flight for the aircraft that leave the atmosphere: gravity that weakens with height, centrifugal relief,
// thruster attitude control, rocket, orbit read-outs and the autopilot. No DOM, no rendering.
//
// The rest of the game lives on a flat map around Vancouver (x east, y up, z south). That map is treated as an azimuthal
// projection of the globe. Space aircraft keep flying in local axes (y is always straight up from where they are), which makes
// the orbit exact in polar form. Beyond NEAR metres from the map centre the true place on Earth is carried by the matrix p.M
// and pos.x / pos.z are only a running tally; on the way back they are locked onto the map again.
import { clamp, smooth, wrapPi, rotate, derive, airDensity } from './sim-flight.js';

const G = 9.81;   // same as sim-flight.js, which imports this file
export const RE = 6371000, MU = G * RE * RE;
const NEAR_IN = 1.4e6, NEAR_OUT = 1.5e6, PARK = 3.2e6, D = Math.PI / 180;
export const LAT0 = 48.9988 * D, LON0 = -122.8368 * D;   // map centre
export const HOME = { x: -25000, z: -20500 };             // YVR on the map
export const SPACE = 100000;                              // the Karman line

// ---------------------------------------------------------------- frames. M = [E, U, S] columns, in the axes of the map centre
/** Slide the local frame along the great circle that starts out as (dx, dz). */
export function transport(M, dx, dz) {
  const d = Math.sqrt(dx * dx + dz * dz); if (d < 1e-9) return M;
  const a = dx / d, b = dz / d, c = Math.cos(d / RE), s = Math.sin(d / RE);
  for (let i = 0; i < 3; i++) {
    const E = M[i], U = M[3 + i], S = M[6 + i], f = E * a + S * b, g = f * c - U * s, k = g - f;
    M[i] = E + a * k; M[3 + i] = U * c + f * s; M[6 + i] = S + b * k;
  }
  return M;
}
export function mapFrame(M, x, z) { M[0] = 1; M[1] = 0; M[2] = 0; M[3] = 0; M[4] = 1; M[5] = 0; M[6] = 0; M[7] = 0; M[8] = 1; return transport(M, x, z); }
const T = new Float64Array(9), out = { x: 0, z: 0, psi: 0 };
/** Map position of frame M, and how far its axes are turned from the map's there. */
function toMap(M) {
  const r = Math.hypot(M[3], M[5]), d = Math.atan2(r, M[4]) * RE; out.x = r > 1e-12 ? M[3] / r * d : 0; out.z = r > 1e-12 ? M[5] / r * d : 0;
  mapFrame(T, out.x, out.z); out.psi = Math.atan2(M[0] * T[6] + M[1] * T[7] + M[2] * T[8], M[0] * T[0] + M[1] * T[1] + M[2] * T[2]); return out;
}
/** Frame of a plane, wherever it is. */
export function frameOf(p, M) { if (p.far && p.M) { for (let i = 0; i < 9; i++) M[i] = p.M[i]; return M; } return mapFrame(M, p.pos.x, p.pos.z); }
/** Latitude and longitude in degrees. */
export function latLon(M, o = {}) {
  const sf = Math.sin(LAT0), cf = Math.cos(LAT0), n = M[4] * sf - M[5] * cf, m = M[4] * cf + M[5] * sf;
  o.lat = Math.asin(clamp(n, -1, 1)) / D; o.lon = wrapPi(LON0 + Math.atan2(M[3], m)) / D; return o;
}
/** After moving (dx, dz) along the surface. Returns true when the map coordinates jumped (read p.jump). */
export function track(p, dx, dz) {
  const J = p.jump;
  if (!p.far) { if (p.pos.x * p.pos.x + p.pos.z * p.pos.z < NEAR_OUT * NEAR_OUT) return false; p.M = mapFrame(p.M || new Float64Array(9), p.pos.x, p.pos.z); p.far = true; return false; }
  transport(p.M, dx, dz);
  if (p.M[4] > Math.cos(NEAR_IN / RE)) {                  // home again: back onto the map, axes turned to match
    const o = toMap(p.M), c = Math.cos(o.psi), s = Math.sin(o.psi), v = p.vel, x = v.x, z = v.z;
    J.x = o.x - p.pos.x; J.z = o.z - p.pos.z; J.psi = -o.psi; p.pos.x = o.x; p.pos.z = o.z; v.x = x * c - z * s; v.z = x * s + z * c;
    const q = p.quat, h = -o.psi / 2, sy = Math.sin(h), cy = Math.cos(h); q.set(cy * q.x + sy * q.z, cy * q.y + sy * q.w, cy * q.z - sy * q.x, cy * q.w - sy * q.y); derive(p); p.far = false; return true;
  }
  const R = Math.hypot(p.pos.x, p.pos.z);
  if (R > PARK || R < 1.8e6) { const k = 2.4e6 / Math.max(R, 1), x = R > 1 ? p.pos.x * k : 2.4e6, z = p.pos.z * k; J.x = x - p.pos.x; J.z = z - p.pos.z; J.psi = 0; p.pos.x = x; p.pos.z = z; return true; }
  return false;
}

// ---------------------------------------------------------------- orbit
export const gravity = (y) => { const k = RE / (RE + y); return G * k * k; };
/** Weight left over after the curve of the Earth is taken off: 9.8 at rest, 0 in orbit. */
export const netWeight = (p) => gravity(p.pos.y) - (p.vel.x * p.vel.x + p.vel.z * p.vel.z) / (RE + p.pos.y);
export const orbitSpeed = (y) => Math.sqrt(MU / (RE + y));
/** Shape of the current path if the engine stays off. Heights in metres above sea level; ap is Infinity on an escape path. */
export function orbit(y, vh, vy, o = {}) {
  const r = RE + y, v2 = vh * vh + vy * vy, E = v2 / 2 - MU / r, h = r * vh, e = Math.sqrt(Math.max(0, 1 + 2 * E * h * h / (MU * MU))), p = h * h / MU;
  o.pe = p / (1 + e) - RE; o.e = e; o.circ = Math.sqrt(MU / r); o.need = o.circ - vh; o.escape = E >= 0;
  if (E >= 0) { o.ap = o.period = o.tAp = o.tPe = Infinity; return o; }
  const a = -MU / (2 * E), n = Math.sqrt(MU / (a * a * a)), ce = e > 1e-6 ? clamp((1 - r / a) / e, -1, 1) : 1;
  let ea = Math.acos(ce); if (vy < 0) ea = 2 * Math.PI - ea; const m = ea - e * Math.sin(ea);
  o.ap = a * (1 + e) - RE; o.period = 2 * Math.PI / n; o.tPe = (2 * Math.PI - m) / n; o.tAp = (m <= Math.PI ? Math.PI - m : 3 * Math.PI - m) / n; return o;
}

// ---------------------------------------------------------------- rocket
/** Rocket thrust per kilogram (m/s2). Burns fuel. */
export function rocket(P, p, h) {
  const R = P.rocket, on = p.fuel > 0 && p.throttle > 0.9 && (p.pos.y > R.above || p.auto === 'orbit' && p.pos.y > R.above) ? 1 : 0;
  p.burn += (on - p.burn) * (1 - Math.exp(-h / 0.25)); if (p.burn < 0.002) p.burn = 0;
  if (!p.burn) return 0; p.fuel = Math.max(0, p.fuel - h * p.burn / R.time); return p.burn * (R.a0 + (R.a1 - R.a0) * (1 - p.fuel));
}
/** Speed the remaining fuel can still add, m/s. */
export const deltaV = (p) => { const R = p.P.rocket; return R ? p.fuel * R.time * (R.a1 - (R.a1 - R.a0) * p.fuel / 2) : 0; };
/** 0 = thrusters only, 1 = wings and tail only. */
export const airGrip = (qd) => smooth(qd, 150, 2200);

/** Body rates that turn the aircraft until its nose points along unit vector f and its top as near as possible to (ux, uy, uz). Writes r: pitch up, yaw left, roll right. */
export function pointAt(p, fx, fy, fz, ux, uy, uz, r, lim = 0.3) {
  const a = p.ax, k = ux * fx + uy * fy + uz * fz; ux -= k * fx; uy -= k * fy; uz -= k * fz; const n = 1 / (Math.sqrt(ux * ux + uy * uy + uz * uz) || 1); ux *= n; uy *= n; uz *= n;
  const rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;                      // right = forward x up
  const RX = a[0], RY = a[1], RZ = a[2], UX = a[3], UY = a[4], UZ = a[5], FX = a[6], FY = a[7], FZ = a[8];
  let wx = RY * rz - RZ * ry + UY * uz - UZ * uy + FY * fz - FZ * fy, wy = RZ * rx - RX * rz + UZ * ux - UX * uz + FZ * fx - FX * fz, wz = RX * ry - RY * rx + UX * uy - UY * ux + FX * fy - FY * fx;
  const an = Math.acos(clamp((RX * rx + RY * ry + RZ * rz + UX * ux + UY * uy + UZ * uz + FX * fx + FY * fy + FZ * fz - 1) / 2, -1, 1)), w = Math.sqrt(wx * wx + wy * wy + wz * wz);
  if (an > 3.05 || w < 1e-9) {                                                                          // half a turn away: start round the shortest natural axis
    r[0] = r[1] = r[2] = 0; if (an > 1) r[FX * fx + FY * fy + FZ * fz > 0 ? 2 : UX * ux + UY * uy + UZ * uz > 0 ? 1 : 0] = lim; return r;
  }
  const g = Math.min(lim, an * 1.1) / w; wx *= g; wy *= g; wz *= g;
  r[0] = wx * RX + wy * RY + wz * RZ; r[1] = wx * UX + wy * UY + wz * UZ; r[2] = wx * FX + wy * FY + wz * FZ; return r;
}

// ---------------------------------------------------------------- autopilot
export const AUTO = ['off', 'orbit', 'pro', 'retro', 'home'];
export const AUTO_NAME = { off: 'Manual', orbit: 'Auto: fly to orbit', pro: 'Hold forwards', retro: 'Hold backwards', home: 'Auto: fly home' };
const TARGET = 220000, ENTRY_A = 30 * D;
const ab = new Float64Array(3);
/** Distance still to cover, going forwards round the world, to pass closest to home. */
export function toHome(p) {
  const V = Math.hypot(p.vel.x, p.vel.z) || 1; frameOf(p, T); const hx = T0(T, p.vel.x / V, p.vel.z / V); let a = Math.atan2(hx, T[4] * HU[1] + T[3] * HU[0] + T[5] * HU[2]); if (a < 0) a += 2 * Math.PI; return a * RE;
}
const HF = mapFrame(new Float64Array(9), HOME.x, HOME.z), HU = [HF[3], HF[4], HF[5]];
const T0 = (M, a, b) => (M[0] * a + M[6] * b) * HU[0] + (M[1] * a + M[7] * b) * HU[1] + (M[2] * a + M[8] * b) * HU[2];
/** Straight-line distance over the ground to home. */
export function homeDistance(p) { frameOf(p, T); return Math.acos(clamp(T[3] * HU[0] + T[4] * HU[1] + T[5] * HU[2], -1, 1)) * RE; }
/** Which way home lies in local axes: heading in radians. */
export function homeBearing(p) { frameOf(p, T); const e = T[0] * HU[0] + T[1] * HU[1] + T[2] * HU[2], s = T[6] * HU[0] + T[7] * HU[1] + T[8] * HU[2]; return Math.atan2(e, -s); }

const cEntry = (P, al) => { const CL = P.CL0 + P.CLa * Math.min(al, P.aStall); return [CL, cDrag(P, al, CL)]; };
const cDrag = (P, al, CL) => { const sep = Math.max(0, al - P.aStall * 0.85), s = Math.sin(al); return P.CD0 + 0.0075 + P.K * P.hyper * CL * CL + 1.1 * s * s * Math.min(1, sep * 6); };   // as sim-flight.js, fast and clean
const sink = (V, k) => -(30 + 75 * smooth(V, 1500, 7000)) * k;
/** Ground distance covered from a state until the glide home hands over to the pilot, flown the way the autopilot flies it. */
export function entryRange(P, y, vh, vy, sk = 1, vEnd = 1000) {
  const [CL0, CD0] = cEntry(P, ENTRY_A), cap = P.gMax * 0.7 * G, k = P.S / P.mass / 2; let x = 0, t = 0;
  while (t < 9000) {
    const V = Math.hypot(vh, vy), rho = airDensity(y), q = rho * V * V * k, dt = rho > 1e-7 ? 1 : 5, g = gravity(y) - vh * vh / (RE + y); if (V < vEnd || y < 15000) break;
    let CL = CL0, CDm = CD0; if (q * CL > cap) { CL = cap / q; CDm = cDrag(P, (CL - P.CL0) / P.CLa, CL); }
    const need = clamp((g + 0.12 * (sink(V, sk) - vy)) / Math.max(q * CL, 1e-6), -0.5, 1), r0 = RE + y;
    vy += (q * CL * need * (vh / V) - q * CDm * vy / V - g) * dt; vh -= (q * CDm * vh / V + q * CL * need * vy / V) * dt; y += vy * dt; vh *= r0 / (RE + y); x += vh * dt * RE / (RE + y); t += dt;
    if (y > 130000 && vy > 0 && t > 6000) break;
  }
  return x;
}

/** Runs before the flight step. Sets throttle and returns { nz, roll } for the wings; rates for the thrusters go to p.rcs. */
export function autopilot(p, h, say) {
  const P = p.P, v = p.vel, y = p.pos.y, vh = Math.hypot(v.x, v.z), V = Math.max(1, p.speed), fx = vh > 1 ? v.x / vh : Math.sin(p.heading), fz = vh > 1 ? v.z / vh : -Math.cos(p.heading);
  const qd = 0.5 * airDensity(y) * V * V, gam = Math.asin(clamp(v.y / V, -1, 1)), w = netWeight(p), R = p.cmd; let nz = Math.cos(gam) * w / G, bank = 0; const o = orbit(y, vh, v.y, p.orb);
  const path = (g, k = 0.9) => { nz += clamp((g - gam) * V / G * k, -1.8, 2.6); }, m = p.auto;
  R.nose = null; ab[0] = ab[1] = ab[2] = 0;
  if (m === 'orbit') {
    if (o.pe > 150000 || (vh >= o.circ - 1 && y > 120000)) { p.throttle = 0; p.auto = 'pro'; say('In orbit! Engine off', 'orbit'); }
    else {
      p.throttle = 1; const T_ = (P.rocket.a0 + (P.rocket.a1 - P.rocket.a0) * (1 - p.fuel)), j = (P.rocket.a1 - P.rocket.a0) / P.rocket.time, tgo = Math.max(6, (Math.sqrt(T_ * T_ + 2 * j * Math.max(0, o.circ - vh)) - T_) / j * 1.04);
      if (p.fuel <= 0) { p.auto = 'off'; say('Out of rocket fuel'); }
      const at = (6 * (TARGET - y) - 4 * v.y * tgo) / (tgo * tgo) + w, th = Math.asin(clamp(at / T_, -0.6, 0.85));
      const climb = y < P.rocket.above ? 0.40 : 0.40 + 0.22 * smooth(y, 11000, 30000) - 0.12 * smooth(y, 45000, 70000); path(V < 125 ? 0.08 : y < 600 ? 0.2 : climb);
      const e = Math.max(0, y - 30000) / 40000, pit = th * Math.min(1, e) + climb * (1 - Math.min(1, e)), c = Math.cos(pit); pointAt(p, fx * c, Math.sin(pit), fz * c, 0, 1, 0, ab);
    }
  } else if (m === 'pro' || m === 'retro' || m === 'home') {
    let s = m === 'pro' ? 1 : -1;
    if (m === 'home') {
      if (y < 125000 && v.y < 0 || o.ap < 125000) {
        if (p.homeT > 5) { p.homeT = 0; p.sk = 1; p.bank = 0; p.side = 0; }        // coming down: hold the belly to the wind, use bank to spill lift
        s = 0; p.throttle = 0; const [CL] = cEntry(P, ENTRY_A), Lm = qd * P.S * CL / P.mass, togo = homeDistance(p); p.homeT -= h;
        if (p.homeT <= 0) { p.homeT = 2; p.range = entryRange(P, y, vh, v.y, p.sk); p.sk = clamp(p.sk * (1 + clamp((p.range - Math.max(togo - 9e4, 4e4)) / Math.max(togo, 2e5), -0.3, 0.3)), 0.45, 2.2); }   // steeper when long, flatter when short
        const sk = p.sk, need = clamp((w + 0.12 * (sink(V, sk) - v.y)) / Math.max(Lm, 0.01), -0.5, 1), off = wrapPi(homeBearing(p) - Math.atan2(fx, -fz));
        if (!p.side || Math.abs(off) > 0.03 + 0.09 * smooth(V, 2000, 7000)) p.side = Math.sign(off) || 1;
        const goal = Lm > w * 0.25 ? Math.acos(need) * p.side : 0; p.bank += clamp(goal - p.bank, -0.2 * h, 0.2 * h); bank = p.bank; nz = Math.min(P.gMax * 0.7, Lm / G);
        const cg = Math.cos(gam), sg = Math.sin(gam), cb = Math.cos(bank), sb = Math.sin(bank), lx = -fx * sg * cb - fz * sb, ly = cg * cb, lz = -fz * sg * cb + fx * sb, ca = Math.cos(ENTRY_A), sa = Math.sin(ENTRY_A);   // lift direction, tilted by the bank
        pointAt(p, fx * cg * ca + lx * sa, sg * ca + ly * sa, fz * cg * ca + lz * sa, lx, ly, lz, ab);
        if (p.glide || V < 900 || y < 18000) {                                      // slow enough to fly like an aeroplane: turn for the airport and glide down
          p.glide = true; bank = clamp(off * 1.4, -1, 1) * Math.min(1, Lm / 12); const yT = 3000 + Math.max(0, togo - 12000) * 0.2, go = clamp((yT - y) / (V * 12), -0.42, 0.04);
          nz = clamp((Math.cos(gam) * w / G + clamp((go - gam) * V / G * 0.7, -1, 1.6)) / Math.max(0.5, Math.cos(p.roll)), -0.5, 3.5); p.throttle = y < 16000 ? clamp(0.4 + (250 - V) * 0.01, 0, 0.9) : 0.3; p.bank = bank;
          if (y < 6000 || togo < 20000 && y < 9000) { p.glide = false; p.auto = 'off'; p.throttle = 0.6; say('You have control. YVR ' + Math.round(togo / 1000) + ' km', 'handover'); }
        }
      } else {
        const go = toHome(p); if (p.done && p.homeT < 100) p.homeT = 1e9; p.homeT -= h;
        if (p.homeT <= 0) { p.homeT = p.burn > 0.1 ? 0.12 : 0.6; if (p.burning) p.range = o.pe > 90000 ? 1e9 : entryRange(P, y, vh, v.y); else { const ra = RE + y, rp = RE + 45000, vv = Math.sqrt(2 * MU * rp / (ra * (ra + rp))); p.range = y > 120000 ? entryRange(P, y, Math.min(vv, vh), 0) + 60000 : 1e9; } }
        p.wait = !p.burning && p.range < 1e8 ? (go - p.range) / vh : 0;
        const back = v.x * p.ax[6] + v.y * p.ax[7] + v.z * p.ax[8] < -0.985 * V;
        if (!p.burning && p.range < 1e8 && go < p.range && go > p.range - 900000 && back) { p.burning = true; p.homeT = 0; p.range = 1e9; say('Braking burn', 'deorbit'); }
        if (p.burning) { p.throttle = back ? 1 : 0; if (p.range < go || o.pe < 10000) { p.throttle = 0; p.burning = false; p.range = 1e9; p.homeT = 1e9; p.done = true; say('Burn complete. Falling home', 'deorbited'); } } else p.throttle = 0;
      }
    }
    if (s) { pointAt(p, s * v.x / V, s * v.y / V, s * v.z / V, 0, 1, 0, ab, 0.2); path(gam, 0); }
  }
  p.rcs[0] = ab[0]; p.rcs[1] = ab[1]; p.rcs[2] = ab[2]; R.nz = nz; R.roll = clamp(wrapPi(bank - p.roll) * 1.2, -0.7, 0.7); return R;
}
/** Set up the extra state a space aircraft needs. */
export function initSpace(p) {
  p.far = false; p.fuel = 1; p.burn = 0; p.auto = 'off'; p.heat = 0; p.grip = 1; p.wasSpace = false; p.jumped = false; p.side = 0; p.homeT = 0; p.range = 1e9; p.wait = 0; p.burning = false; p.done = p.glide = false; p.sk = 1; p.bank = 0;
  p.rcs ||= new Float64Array(3); p.jets ||= new Float64Array(6); p.jets.fill(0); p.tight = false; p.jump ||= { x: 0, z: 0, psi: 0 }; p.orb ||= {}; p.cmd ||= { nz: 1, roll: 0 }; p.shift.x = p.shift.y = p.shift.z = 0;
}

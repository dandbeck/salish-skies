// F/A-18 head-up display and helmet cueing, single-colour stroke symbology.
// Conformal symbols (ladder, velocity vector, target box) use the real camera projection; the fixed read-outs are laid out in
// degrees around the gun boresight and clipped to the combiner glass. Off the glass, a small helmet (JHMCS style) set takes over.
import { WEAPONS } from './sim-weapons.js';

const KT = 1.94384, FT = 3.28084, NM = 1852, D2R = Math.PI / 180, R2D = 180 / Math.PI, BULLET = 1050;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const wrap = (a) => { a %= 2 * Math.PI; return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; };

// Stroke font on a 4 x 6 grid: "xy" point pairs, polylines separated by spaces, y down.
const G = {
  0: '1030414536160501' + '10', 1: '122026 1636', 2: '011030414204064' + '6', 3: '0110304142334445361605 1333', 4: '3630044' + '4', 5: '4000022' + '2333445361605', 6: '41301001053616' + '', 7: '00404126',
  8: '10304142331302011' + '0 133344453616050413', 9: '4313020110304145361605', A: '0602204246 0444', B: '0030414233444536060' + '0 0333', C: '4130100105163645', D: '0020424426060' + '0', E: '40000646 0333', F: '400006 0333', G: '41301001051636454323', H: '0006 4046 0343', I: '1030 2026 1636', J: '4045361605', K: '0006 40034' + '6', L: '000646', M: '0600234046', N: '06004640', O: '103041453616050110', P: '06003041423303', Q: '103041453616050110 2446', R: '06003041423303 2346', S: '4130100102134445361605', T: '0040 2026', U: '000516364540', V: '002640', W: '0016233640', X: '0046 4006', Y: '002340 2326', Z: '00400646', '-': '0343', '+': '0343 2125', '.': '2526', ':': '2122 2425', '/': '4006', a: '42251604122346' };
G['6'] = '4130100105163645443303'; G['1'] = '112026 1636';
const GLYPH = {}; for (const k in G) GLYPH[k] = G[k].split(' ').map((s) => { const o = []; for (let i = 0; i + 1 < s.length; i += 2) o.push(+s[i] / 4, +s[i + 1] / 6); return o; });

export class HornetHud {
  constructor(hud) { this.h = hud; this.t = 0; this.peak = 1; this.seek = 0; }

  line(...a) { const c = this.c; c.moveTo(a[0], a[1]); for (let i = 2; i < a.length; i += 2) c.lineTo(a[i], a[i + 1]); }
  dash(x0, y0, x1, y1, n = 4) { const c = this.c; for (let i = 0; i < n; i++) { const a = i / n, b = (i + 0.6) / n; c.moveTo(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a); c.lineTo(x0 + (x1 - x0) * b, y0 + (y1 - y0) * b); } }
  circ(x, y, r, a0 = 0, a1 = 7) { this.c.moveTo(x + Math.cos(a0) * r, y + Math.sin(a0) * r); this.c.arc(x, y, r, a0, a1); }
  width(s, H) { return s.length * H * 0.88 - H * 0.26; }
  /** Text of cap height H, centred vertically on y. al: 0 left, .5 centre, 1 right. */
  text(s, x, y, H, al = 0) {
    s = String(s); const c = this.c, w = H * 0.6, adv = H * 0.88; x -= this.width(s, H) * al; y -= H / 2;
    for (let i = 0; i < s.length; i++, x += adv) { const g = GLYPH[s[i]]; if (g) for (const p of g) { c.moveTo(x + p[0] * w, y + p[1] * H); for (let k = 2; k < p.length; k += 2) c.lineTo(x + p[k] * w, y + p[k + 1] * H); } }
  }
  begin() { this.c.beginPath(); }
  ink(a = 1) {
    const c = this.c, w = this.lw; c.globalAlpha = a; c.lineWidth = w + 1.5; c.strokeStyle = 'rgba(0,30,12,.42)'; c.stroke();
    c.lineWidth = w; c.strokeStyle = '#3dff78'; c.stroke(); c.globalAlpha = 1;
  }

  /** glass: four combiner corners in body axes relative to the eye. */
  draw(sim, p, glass, dt, touch) {
    const h = this.h, c = (this.c = h.ctx), q = p.quat; this.t += dt; this.blink = (this.t * 4 % 1) < 0.6;
    const g = fin(p.g, 1); this.peak = p.onGround ? 1 : Math.max(this.peak - dt * 0.02, g);
    const rot = (x, y, z) => { const tx = 2 * (q.y * z - q.z * y), ty = 2 * (q.z * x - q.x * z), tz = 2 * (q.x * y - q.y * x); return h._dir(x + q.w * tx + q.y * tz - q.z * ty, y + q.w * ty + q.z * tx - q.x * tz, z + q.w * tz + q.x * ty - q.y * tx); };
    const deg = h.focal * D2R, U = Math.max(deg, touch ? 8.6 : 9.4), k = U / deg; this.U = U; this.lw = clamp(U * 0.125, 1.25, 2.6); c.lineCap = 'round'; c.lineJoin = 'round';
    const nose = rot(0, 0, -1), nx = h.sx, ny = h.sy; let on = nose; const P = [];
    if (nose && glass) for (const v of glass) { if (!rot(v[0], v[1], v[2])) { on = false; break; } P.push(nx + (h.sx - nx) * k, ny + (h.sy - ny) * k); }
    if (on && P.length) { let x0 = 1e9, x1 = -1e9; for (let i = 0; i < 8; i += 2) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); } if (x1 < 0 || x0 > h.w || ny < -13 * U || ny > h.h + 10 * U) on = false; }
    const off = Math.hypot(nx - h.w / 2, ny - h.h / 2) / deg, helmet = !on || off > 17;

    const T = sim.target && sim.target.alive !== false ? sim.target : null, m = sim.mission, aa = !!T || sim.mode === 'dogfight' || !!sim.coop || (m && /identify|engage/.test(m.phase));
    const tg = T ? this.solve(sim, p, T) : null;
    if (on) {
      c.save(); if (P.length) { c.beginPath(); this.line(...P); c.closePath(); c.clip(); }
      this.begin(); this.flight(sim, p, nx, ny, aa); this.ink(0.95);
      if (p.P && p.P.ammo) { this.begin(); this.weapons(sim, p, T, tg, nx, ny, aa); this.ink(1); }
      c.restore();
    }
    // Seen through the visor, so not clipped by the combiner
    this.begin(); this.cues(sim, p, T, tg, nx, ny, on, helmet); if (helmet) this.helmet(sim, p, T, tg); this.ink(helmet ? 0.92 : 1);
  }

  flight(sim, p, nx, ny, aa) {
    const h = this.h, U = this.U, spd = Math.hypot(p.vel.x, p.vel.y, p.vel.z), hdg = fin(p.heading), sh = Math.sin(hdg), ch = Math.cos(hdg);
    // velocity vector, limited to the field of view
    let vx = nx, vy = ny, vv = false;
    if (spd > 25 && h._dir(p.vel.x / spd, p.vel.y / spd, p.vel.z / spd)) { vv = true; vx = clamp(h.sx, nx - 6 * U, nx + 6 * U); vy = clamp(h.sy, ny - 6.5 * U, ny + 9 * U); if (vx !== h.sx || vy !== h.sy) vv = this.blink; }
    if (vv) { const r = 0.42 * U; this.circ(vx, vy, r); this.line(vx + r, vy, vx + 1.15 * U, vy); this.line(vx - r, vy, vx - 1.15 * U, vy); this.line(vx, vy - r, vx, vy - 0.95 * U); }
    if (spd <= 25 || p.gear > 0.5) this.line(nx - 1.1 * U, ny, nx - 0.6 * U, ny, nx - 0.3 * U, ny + 0.6 * U, nx, ny, nx + 0.3 * U, ny + 0.6 * U, nx + 0.6 * U, ny, nx + 1.1 * U, ny);      // waterline
    // pitch ladder: solid above, dashed below, rungs canted toward the horizon by half their angle
    const pd = fin(p.pitch) * R2D, mid = Math.asin(clamp(p.vel.y / (spd || 1), -1, 1)) * R2D, ref = spd > 25 ? mid : pd;
    for (let d = Math.ceil((ref - 13) / 5) * 5; d <= ref + 13; d += 5) {
      if (d > 90 || d < -90) continue; const a = d * D2R, ca = Math.cos(a), sa = Math.sin(a);
      if (!h._dir(sh * ca, sa, -ch * ca)) continue; const x = h.sx, y = h.sy; h._dir(sh * ca + ch * 0.05, sa, -ch * ca + sh * 0.05);
      let ux = h.sx - x, uy = h.sy - y; const n = Math.hypot(ux, uy); if (!(n > 1e-3)) continue; ux /= n; uy /= n;
      const k = (vx - x) * ux + (vy - y) * uy, mx = x + ux * k, my = y + uy * k; if (Math.hypot(mx - vx, my - vy) > 8.2 * U) continue;
      const t = d * 0.5 * D2R, L0 = 1.5 * U, L1 = d ? 4 * U : 7 * U, tick = (d > 0 ? 0.55 : -0.55) * U;
      for (const s of [-1, 1]) {
        const ex = Math.cos(t) * ux * s - Math.sin(t) * uy, ey = Math.cos(t) * uy * s + Math.sin(t) * ux, ax = mx + ux * s * L0, ay = my + uy * s * L0, bx = ax + ex * (L1 - L0), by = ay + ey * (L1 - L0);
        if (d < 0) this.dash(ax, ay, bx, by, 4); else this.line(ax, ay, bx, by);
        if (d) { this.line(bx, by, bx - uy * tick, by + ux * tick); this.text(Math.abs(d), bx + ux * s * 0.95 * U, by + uy * s * 0.95 * U, 0.8 * U, 0.5); }
      }
    }
    // heading scale, 30 degrees wide, numbers every ten
    const hd = ((hdg * R2D) % 360 + 360) % 360, hy = ny - 9 * U, K = 0.39 * U;
    for (let d = Math.ceil((hd - 15) / 5) * 5; d <= hd + 15; d += 5) { const X = nx + (d - hd) * K; if (d % 10) this.line(X, hy, X, hy + 0.28 * U); else { this.line(X, hy, X, hy + 0.5 * U); this.text(String(((d % 360) + 360) % 360).padStart(3, '0'), X, hy - 0.72 * U, U, 0.5); } }
    this.line(nx - 0.34 * U, hy + 1.25 * U, nx, hy + 0.7 * U, nx + 0.34 * U, hy + 1.25 * U);
    const wp = sim.mission && sim.mission.waypoint, bug = sim.target && sim.target.alive !== false ? sim.target.pos : wp && wp.pos;
    if (bug) { const b = clamp(wrap(Math.atan2(bug.x - p.pos.x, -(bug.z - p.pos.z)) - hdg) * R2D, -15, 15), X = nx + b * K; this.line(X - 0.16 * U, hy + 0.62 * U, X - 0.16 * U, hy + 1.2 * U); this.line(X + 0.16 * U, hy + 0.62 * U, X + 0.16 * U, hy + 1.2 * U); }
    // airspeed and altitude boxes
    const by = ny - 3.6 * U, kt = Math.max(0, Math.round(fin(p.speed) * KT)), ft = Math.round(fin(p.pos.y) * FT / 10) * 10, xl = nx - 7.3 * U, xr = nx + 6.3 * U;
    this.line(xl, by - U, xl, by + U, xl - 3.9 * U, by + U, xl - 3.9 * U, by - U, xl, by - U); if (p.speed > 1600) this.text('KM/S', xl, by - 1.7 * U, 0.7 * U, 1); this.text(p.speed > 1600 ? (p.speed / 1000).toFixed(2) : kt, xl - 0.35 * U, by, 1.3 * U, 1);
    this.line(xr, by - U, xr, by + U, xr + 5 * U, by + U, xr + 5 * U, by - U, xr, by - U);
    if (p.pos.y > 30000) this.text((p.pos.y / 1000).toFixed(p.pos.y > 1e5 ? 0 : 1) + ' KM', xr + 4.75 * U, by, 0.84 * U, 1); const th = p.pos.y > 30000 ? -1 : Math.floor(Math.abs(ft) / 1000), rest = String(Math.abs(ft) % 1000), e = xr + 4.7 * U; if (th >= 0) this.text(th ? rest.padStart(3, '0') : rest, e, by + 0.12 * U, 1.05 * U, 1); if (th > 0) this.text(th, e - 2.75 * U, by, 1.3 * U, 1);
    const agl = fin(p.agl, 9e9) * FT; if (agl < 5000 && !p.onGround) this.text(Math.round(agl / 10) * 10 + ' R', e, by + 2.05 * U, 0.95 * U, 1);
    const vs = Math.round(fin(p.vel.y) * 60 * FT / 50) * 50; if ((!aa || p.gear > 0.5) && p.pos.y < 30000) this.text(vs || 0, e, by - 1.6 * U, 0.95 * U, 1);
    // alpha, Mach, g, peak g
    const lx = xl - 3.9 * U, y0 = by + 3.1 * U, S = 0.84 * U, lh = 1.5 * U, vX = xl + 0.1 * U, row = (i, n, v) => { this.text(n, lx, y0 + i * lh, S); this.text(v, vX, y0 + i * lh, S, 1); };
    if (!(p.stall > 0.4 && !p.onGround) || this.blink) row(0, 'a', (spd > 25 ? fin(p.aoa) * R2D : 0).toFixed(1)); if (p.pos.y < 90000) row(1, 'M', fin(p.mach).toFixed(2)); row(2, 'G', fin(p.g, 1).toFixed(1)); if (this.peak > 4) this.text(this.peak.toFixed(1), vX, y0 + 3 * lh, S, 1);
    // approach: angle-of-attack bracket beside the velocity vector (8.1 deg on speed)
    if (p.gear > 0.5 && !p.onGround && vv) { const e = clamp((fin(p.aoa) * R2D - 8.1) * 0.7, -3, 3) * U, x = vx - 1.7 * U, y = vy + e; this.line(x + 0.4 * U, y - 0.95 * U, x, y - 0.95 * U, x, y + 0.95 * U, x + 0.4 * U, y + 0.95 * U); this.line(x, y, x + 0.4 * U, y); }
    // bank scale
    const R = 10.4 * U, oy = ny - 0.2 * U, roll = fin(p.roll); for (const b of [-45, -30, -15, -5, 0, 5, 15, 30, 45]) { const a = Math.PI / 2 + b * D2R, r2 = R + (b % 15 ? 0.3 : 0.55) * U, s = Math.sin(a), k = Math.cos(a); this.line(nx + k * R, oy + s * R, nx + k * r2, oy + s * r2); }
    if (Math.abs(roll) < 48 * D2R || this.blink) { const a = Math.PI / 2 + clamp(roll, -47 * D2R, 47 * D2R), s = Math.sin(a), k = Math.cos(a), X = nx + k * (R - 0.1 * U), Y = oy + s * (R - 0.1 * U), w = 0.32 * U; this.line(X, Y, X - k * 0.6 * U - s * w, Y - s * 0.6 * U + k * w, X - k * 0.6 * U + s * w, Y - s * 0.6 * U - k * w, X, Y); }
    // steering range, bottom right
    if (wp && wp.pos && !(sim.target && sim.target.hostile !== false)) this.text((Math.hypot(wp.pos.x - p.pos.x, wp.pos.z - p.pos.z) / NM).toFixed(1) + ' W1', e, ny + 5.6 * U, 0.95 * U, 1);
  }

  solve(sim, p, o) {                                    // range, closure and lead point
    const x = o.pos.x - p.pos.x, y = o.pos.y - p.pos.y, z = o.pos.z - p.pos.z, d = Math.hypot(x, y, z) || 1, vx = o.vel.x - p.vel.x, vy = o.vel.y - p.vel.y, vz = o.vel.z - p.vel.z;
    const r = { d, vc: -(vx * x + vy * y + vz * z) / d, lead: false, lx: 0, ly: 0 }, A = vx * vx + vy * vy + vz * vz - BULLET * BULLET, B = 2 * (x * vx + y * vy + z * vz), D = B * B - 4 * A * d * d;
    if (d < 2400 && D > 0) { const t = (-B - Math.sqrt(D)) / (2 * A); if (t > 0 && this.h._pt(o.pos.x + vx * t, o.pos.y + vy * t, o.pos.z + vz * t)) { r.lead = true; r.lx = this.h.sx; r.ly = this.h.sy; } }
    r.vis = this.h._pt(o.pos.x, o.pos.y, o.pos.z); r.x = this.h.sx; r.y = this.h.sy; r.dx = this.h.vx; r.dy = -this.h.vy; r.off = Math.acos(clamp(this.h.sw / d, -1, 1)) * R2D; r.on = r.vis && this.h._on(8); return r;
  }

  weapons(sim, p, T, tg, nx, ny, aa) {
    const U = this.U, e = nx + 11 * U, lx = nx - 11.1 * U;
    this.line(nx - 0.6 * U, ny - 1.2 * U, nx + 0.6 * U, ny - 1.2 * U); this.line(nx, ny - 1.8 * U, nx, ny - 0.6 * U);  // gun boresight cross
    this.text((WEAPONS[p.wpn] || WEAPONS.ir).hud + ' ' + fin(p.missiles), nx - 3 * U, ny + 7.9 * U, U, 0.5); this.text('GUN ' + Math.round(fin(p.ammo)), nx + 2.6 * U, ny + 7.9 * U, U, 0.5);
    this.text('F ' + fin(p.flares), lx, ny + 6.9 * U, 0.95 * U);
    if (p.aimOk && p.wpn !== 'ir' && p.wpn !== 'radar' && this.h._pt(p.aim.x, p.aim.y, p.aim.z)) {                                            // air-to-ground reticle on the spot under the nose, with slant range
      const x = this.h.sx, y = this.h.sy, r = p.wpn === 'agm' ? 0.7 * U : 1.5 * U, rg = p.pos.distanceTo(p.aim);
      if (p.wpn === 'agm') { this.line(x - r, y - r, x + r, y - r, x + r, y + r, x - r, y + r, x - r, y - r); this.line(x - 2 * r, y, x - r, y); this.line(x + r, y, x + 2 * r, y); } else { this.circ(x, y, r); for (let i = 0; i < 12; i++) { const t = i * Math.PI / 6; this.line(x + Math.cos(t) * r, y + Math.sin(t) * r, x + Math.cos(t) * r * 1.2, y + Math.sin(t) * r * 1.2); } }
      this.circ(x, y, 0.09 * U); this.text((rg / NM).toFixed(1), x + r * 1.5, y + r, 0.8 * U);
    }
    if (!T || !tg) { if (aa && p.missiles > 0) this.circ(nx, ny, 1.6 * U); return; }
    const hot = T.hostile !== false, m = sim.mission, id = !hot && (!m || /canopy|takeoff|vector/.test(m.phase)) ? 'UNK' : T.kind === 'bear' ? 'TU95' : T.drone ? 'DRONE' : T.kind === 'bandit' ? 'SU35' : T.wing ? 'FA18' : T.kind === 'barge' ? 'BARGE' : T.kind === 'truck' ? 'TRUCK' : 'UNK';
    this.text(id, lx, ny + 5.6 * U, 0.95 * U); this.text(Math.round(tg.vc * KT / 10) * 10 + ' VC', e, ny + 0.4 * U, 0.95 * U, 1); this.text((tg.d / NM).toFixed(1) + ' RNG', e, ny + 1.9 * U, 0.95 * U, 1);
    if (tg.d < 260 && tg.vc > 20 && this.blink) { const r = 4.5 * U; this.line(nx - r, ny - r, nx + r, ny + r); this.line(nx + r, ny - r, nx - r, ny + r); }   // break X
  }

  cues(sim, p, T, tg, nx, ny, on, helmet) {
    const h = this.h, U = this.U, lock = clamp(fin(sim.lock), 0, 1), cx = on ? nx : h.w / 2, cy = on ? ny : h.h / 2;
    if (T) {
      const hot = T.hostile !== false, x = tg.x, y = tg.y, s = 0.95 * U;
      if (tg.on) {
        if (hot) this.line(x, y - s * 1.3, x + s * 1.3, y, x, y + s * 1.3, x - s * 1.3, y, x, y - s * 1.3); else this.line(x - s, y - s, x + s, y - s, x + s, y + s, x - s, y + s, x - s, y - s);
        let shoot = false;
        if (hot && p.missiles > 0 && lock > 0 && tg.d > 1100) { this.circ(nx + (x - nx) * lock, ny + (y - ny) * lock, 1.6 * U); shoot = lock >= 1; }              // seeker circle slides on to the target
        else if (hot && lock >= 1 && p.missiles > 0) shoot = true;
        if (hot && p.ammo > 0 && tg.lead && tg.d < 1700 && on) {                                                                                                // director gunsight: fly the dot on to the target
          const X = x + nx - tg.lx, Y = y + ny - tg.ly, R = 1.43 * U, a = -Math.PI / 2 + 2 * Math.PI * clamp(tg.d / 3658, 0, 1); this.circ(X, Y, R, -Math.PI / 2, a); this.circ(X, Y, 0.1 * U);
          for (let i = 0; i < 12; i++) { const t = i * Math.PI / 6, r2 = R + 0.28 * U; this.line(X + Math.cos(t) * R, Y + Math.sin(t) * R, X + Math.cos(t) * r2, Y + Math.sin(t) * r2); } this.line(X + Math.cos(a) * R, Y + Math.sin(a) * R, X + Math.cos(a) * R * 0.72, Y + Math.sin(a) * R * 0.72);
          if (tg.d < 1100 && Math.hypot(X - x, Y - y) < 0.9 * U) shoot = true;
        }
        if (shoot && !sim.coop?.holdFire && (this.t * 5 % 1) < 0.7) this.text('SHOOT', x, y - 2.5 * U, 0.95 * U, 0.5);
      } else { // target locator line with degrees to go
        const n = Math.hypot(tg.dx, tg.dy) || 1, dx = tg.dx / n, dy = tg.dy / n, a = 2.2 * U, b = 5.6 * U, X = cx + dx * b, Y = cy + dy * b, w = 0.4 * U; this.line(cx + dx * a, cy + dy * a, X, Y); this.line(X - dx * 0.8 * U - dy * w, Y - dy * 0.8 * U + dx * w, X, Y, X - dx * 0.8 * U + dy * w, Y - dy * 0.8 * U - dx * w); this.text(Math.round(tg.off), X + dx * 1.3 * U, Y + dy * 1.1 * U, 0.8 * U, 0.5);
      }
    }
    for (const o of sim.planes) { if (o === p || o === T || o.alive === false || o.team === p.team || o.civil) continue; const d = o.pos.distanceTo ? o.pos.distanceTo(p.pos) : 1e9; if (d < 22000 && h._pt(o.pos.x, o.pos.y, o.pos.z) && h._on(8)) { const s = 0.4 * U, x = h.sx, y = h.sy; this.line(x - s, y - s, x + s, y + s); this.line(x + s, y - s, x - s, y + s); } }
    const wp = sim.mission && sim.mission.waypoint;
    if (wp && wp.pos && !(T && (T.hostile !== false || T.pos.distanceTo(wp.pos) < 2500))) {
      const vis = h._pt(wp.pos.x, wp.pos.y, wp.pos.z), x = h.sx, y = h.sy, s = 0.62 * U;
      if (vis && h._on(10)) { this.line(x, y - s, x + s, y, x, y + s, x - s, y, x, y - s); this.circ(x, y, 0.07 * U); }
      else { const n = Math.hypot(h.vx, h.vy) || 1, dx = h.vx / n, dy = -h.vy / n, X = cx + dx * 4.6 * U, Y = cy + dy * 4.6 * U; this.line(X - dx * U - dy * 0.35 * U, Y - dy * U + dx * 0.35 * U, X, Y, X - dx * U + dy * 0.35 * U, Y - dy * U - dx * 0.35 * U); }
    }
    // warning receiver: missile bearing, up = ahead
    for (const q of sim.incoming || []) { if (!q || q.alive === false || !this.blink) continue; const b = Math.atan2(q.pos.x - p.pos.x, -(q.pos.z - p.pos.z)) - fin(p.heading) - Math.PI / 2, c = Math.cos(b), s = Math.sin(b), d = q.pos.distanceTo(p.pos), r = 4.4 * U, r2 = r + clamp(2.6 - d / 2500, 0.8, 2.6) * U; this.line(cx + c * r, cy + s * r, cx + c * r2, cy + s * r2); this.text('M', cx + c * (r2 + 0.8 * U), cy + s * (r2 + 0.8 * U), 0.9 * U, 0.5); if (h._pt(q.pos.x, q.pos.y, q.pos.z) && h._on(8)) this.circ(h.sx, h.sy, 0.7 * U); }
    // ground collision: break X
    const vy = fin(p.vel.y), agl = fin(p.agl, 9e9), W = sim.world; let pull = false;
    if (!p.onGround && p.gear < 0.5) { if (vy < -3 && agl / -vy < 4.5) pull = true; else if (W && W.heightAt && p.speed > 60 && W.heightAt(p.pos.x + p.vel.x * 4, p.pos.z + p.vel.z * 4) > p.pos.y + vy * 4 + 5) pull = true; }
    h.pull = pull; if (pull && this.blink) { const r = 5 * U; this.line(cx - r, cy - r, cx + r, cy + r); this.line(cx + r, cy - r, cx - r, cy + r); }
  }

  helmet(sim, p, T, tg) {
    const h = this.h, U = this.U, x = h.w / 2, y = h.h / 2, S = 0.95 * U, ty = y - 5.6 * U, hd = ((Math.round(fin(p.heading) * R2D) % 360) + 360) % 360, kt = String(Math.round(fin(p.speed) * KT)), ft = String(Math.round(fin(p.pos.y) * FT / 10) * 10);
    const r = 0.9 * U, i = 0.3 * U; this.line(x - r, y, x - i, y); this.line(x + i, y, x + r, y); this.line(x, y - r, x, y - i); this.line(x, y + i, x, y + r);
    this.text(String(hd).padStart(3, '0'), x, ty - 1.2 * U, S, 0.5);
    const bx = (X, w) => this.line(X, ty + 0.2 * U, X + w, ty + 0.2 * U, X + w, ty + 1.8 * U, X, ty + 1.8 * U, X, ty + 0.2 * U); bx(x - 10 * U, 3.6 * U); bx(x + 5.6 * U, 4.6 * U); this.text(kt, x - 6.8 * U, ty + U, S, 1); this.text(ft, x + 9.8 * U, ty + U, S, 1);
    this.text('M ' + fin(p.mach).toFixed(2), x - 10 * U, ty + 3.1 * U, 0.75 * U); this.text('G ' + fin(p.g, 1).toFixed(1), x - 10 * U, ty + 4.4 * U, 0.75 * U); this.text((WEAPONS[p.wpn] || WEAPONS.ir).hud + ' ' + p.missiles, x, y + 6 * U, 0.8 * U, 0.5);
    if (T) this.text((tg.d / NM).toFixed(1) + ' RNG', x + 10.2 * U, ty + 3.1 * U, 0.75 * U, 1);
  }
}

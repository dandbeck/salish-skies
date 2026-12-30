// Orbit read-outs for the aircraft that leave the air: a panel in plain words, a to-scale-enough picture of the path round the
// Earth, markers for forwards and backwards, and one line of advice about what to do next.
import { RE, SPACE, orbit, deltaV, homeDistance, toHome, AUTO_NAME } from './sim-space.js';

const O = {}, clamp = (v, a, b) => (v < a ? a : v > b ? b : v), km = (m) => { const k = m / 1000, a = Math.abs(k); return (a < 10 ? k.toFixed(1) : String(Math.round(k)).replace(/\B(?=(\d{3})+$)/g, ' ')) + ' km'; };
const clock = (s) => { s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60); return m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : m + ':' + String(s % 60).padStart(2, '0'); };
const BLUE = '#8fd0ff', AMBER = '#ffc65c', RED = '#ff6a50', WHITE = '#eef8f3', GREEN = '#7dffa8';
const vh = (p) => Math.hypot(p.vel.x, p.vel.z);
/** True once the orbit numbers mean something. */
export const spacey = (p) => !!(p.P && p.P.space) && (p.pos.y > 25000 || p.speed > 1600);

/** What to do next, in one sentence. Kept free of numbers that change, so it does not flicker. */
export function advice(sim, p, keys) {
  const P = p.P; if (!P || !P.space || p.alive === false || sim.mode !== 'free') return '';
  const y = p.pos.y, a = p.auto, o = orbit(y, vh(p), p.vel.y, O), up = P.rocket.above;
  if (p.heat > 0.8) return 'Too hot! Raise the nose so the thin air slows you higher up, or let the autopilot fly you home';
  if (P.orbiter) {
    if (a === 'orbit') return p.onGround ? 'Take-off run' : y < up ? 'Climbing on the jets. The rocket lights at 10 km' : y < 45000 ? 'Rocket lit. First get above the thick air' : y < 130000 ? 'Now the hard part: orbit is about going sideways, not up. The nose drops to build speed' : 'Building sideways speed until the ground curves away as fast as you fall';
    if (a === 'home') return p.burning ? 'Braking. Slowing down only a little drops the far side of your path into the air' : y > 125000 && !p.done ? 'Waiting for the right spot to brake, about half a lap before home. Speed up time to get there' : y > 120000 ? 'Coasting down to the air. Nothing to do yet' : p.speed > 2500 ? 'Belly first into the air. Squeezed air glows; that is what slows you down' : 'Gliding to Vancouver. You get the controls back soon';
    if (p.onGround) return `${keys.auto} lets the autopilot take off and fly to orbit. Or fly it yourself: full throttle, then pull up`;
    if (y < up) return p.fuel < 0.7 ? 'Jets only now. Fly to the runway and land' : `Climb above 10 km with full throttle to light the rocket, or ${keys.auto} for the autopilot`;
    const T = sim.orbital; if (T && T.items.length && T.hits < 1 && o.pe > SPACE && !o.escape) return p.lasing ? '' : T.aim ? `On target. Hold ${keys.fire} to fire the lasers` : `Something to shoot at! Turn until the ring is on a target, then hold ${keys.fire}`;
    if (o.escape) return 'Too fast! You are leaving Earth for good unless you brake';
    if (o.pe > SPACE) return `In orbit: you fall round the Earth as fast as it curves away, so no engine is needed. ${keys.auto} for the autopilot home`;
    if (y > SPACE) return p.fuel > 0 ? 'In space, but this path comes back down. Burn forwards until LOWEST is above 100 km' : 'Out of rocket fuel and coming back down. Let the autopilot home hold the angle';
    return p.burn > 0.1 ? 'Keep the rocket burning and lower the nose slowly: you need sideways speed' : p.speed > 2500 ? 'Coming down. Keep the nose high so the belly takes the heat' : p.vel.y < 0 ? 'Gliding. Lower the nose a little and turn for Vancouver; the jets bite again in thicker air' : 'Full throttle keeps the rocket lit';
  }
  if (p.onGround) return 'Full throttle to take off. Climb past 10 km for the rocket';
  if (y < up) return p.fuel > 0.05 ? 'Get fast near 10 km, then full throttle lights the rocket' : p.fuel <= 0.05 && y > 3000 ? 'Rocket empty. Jet only: back to the runway' : '';
  if (p.burn > 0.1) return y < 40000 ? 'Rocket lit! Pull up steeply and hold it' : 'Hold the nose up until the fuel runs out, then coast over the top';
  if (y > 60000 && p.vel.y > 0) return 'Coasting up. No air out here, so the stick works small thrusters';
  if (y > 40000) return 'Over the top. You are going far too slowly to stay in space. Keep the nose up for the way down';
  return y > 20000 ? 'Air again. Ease the nose down and pull out gently' : '';
}

export class SpaceHud {
  constructor(hud) { this.h = hud; this.t = 0; }

  /** Panel, top right on desktop, under the radar on touch. */
  panel(sim, p, touch) {
    const h = this.h, c = h.ctx, L = h.L, f = Math.max(11, L.f1), lh = f * 1.55, w = touch ? 148 : 214 * L.u, S = h.safe, on = spacey(p);
    let x, y; if (!touch) { x = h.w - S.r - 22 - w; y = S.t + 22; } else { x = L.port ? L.rx - L.rr : L.rx - L.rr; y = L.ry + L.rr + (L.port ? 20 : 18); }
    const o = orbit(p.pos.y, vh(p), p.vel.y, p.orb), rows = [], hot = p.heat > 0.05, full = on && !(touch && !L.port && h.h < 400);
    if (on) {
      const v = vh(p);
      rows.push(['SIDEWAYS', (v / 1000).toFixed(2) + ' km/s', WHITE], ['FOR ORBIT', (o.circ / 1000).toFixed(2) + ' km/s', v >= o.circ * 0.995 ? GREEN : WHITE]);
      rows.push(['HIGHEST', o.escape ? 'escaping' : km(o.ap), o.escape ? RED : WHITE], ['LOWEST', o.pe < 0 ? 'hits Earth' : km(o.pe), o.pe > SPACE ? GREEN : AMBER]);
      if (full && o.pe > SPACE && !o.escape) rows.push(['ONE LAP', clock(o.period), WHITE]);
      if (full && p.pos.y > SPACE) rows.push(['WEIGHTLESS', p.burn > 0.02 || p.grip > 0.1 ? 'no' : 'yes', WHITE]);
    }
    if (p.auto === 'home' && p.wait > 0 && !p.burning) rows.push(['BRAKE IN', clock(p.wait), AMBER]);
    if (on || p.auto === 'home') rows.push(['VANCOUVER', km(homeDistance(p)), WHITE]);
    const due = sim.battle ? sim.battle.due : -1; if (due >= 0) rows.push(['NEXT SHIPS', due > 0 ? clock(due) : 'engine off', due > 0 ? WHITE : AMBER]);
    if (sim.orbital && sim.orbital.hits) rows.push(['TARGETS HIT', String(sim.orbital.hits), GREEN]);
    const bars = [['ROCKET FUEL', p.fuel, p.fuel < 0.15 ? AMBER : BLUE, on && !touch ? '+' + (deltaV(p) / 1000).toFixed(1) + ' km/s' : Math.round(p.fuel * 100) + '%']]; if (hot) bars.push(['HEAT', p.heat, p.heat > 0.8 ? RED : p.heat > 0.5 ? AMBER : GREEN, Math.round(p.heat * 100) + '%']);
    const title = p.P.orbiter ? AUTO_NAME[p.auto] || 'Manual' : p.burn > 0.05 ? 'Rocket lit' : p.pos.y > p.P.rocket.above ? 'Rocket ready' : 'Rocket: above 10 km', H = lh * (rows.length + 1.25) + bars.length * lh * 1.45 + 8;
    this.bottom = y - 6 + H; h._plate(x - 9, y - 6, w + 18, H, 7); let Y = y + lh * 0.5;
    h._text(title, x, Y, f * 1.08, p.auto && p.auto !== 'off' ? AMBER : WHITE, 'left', true); Y += lh * 1.15;
    for (const [n, k, col, t] of bars) { h._text(n, x, Y, f * 0.88, WHITE); h._text(t, x + w, Y, f * 0.95, col, 'right'); const by = Y + f * 0.95; c.fillStyle = 'rgba(255,255,255,.16)'; c.fillRect(x, by, w, 3); c.fillStyle = col; c.fillRect(x, by, w * clamp(k, 0, 1), 3); Y += lh * 1.45; }
    for (const [n, v, col] of rows) { h._text(n, x, Y, f * 0.88, 'rgba(238,248,243,.78)'); h._text(v, x + w, Y, f, col, 'right'); Y += lh; }
  }

  /** The path round the Earth, ship at the top, flying clockwise. Heights are drawn six times too big, or a 400 km orbit would hug the edge. */
  map(p) {
    const h = this.h, c = h.ctx, L = h.L, R = L.rr, x = L.rx, y = L.ry, o = orbit(p.pos.y, vh(p), p.vel.y, O), r = RE + p.pos.y, K = 6;
    const top = o.escape ? 3e6 : Math.max(o.ap, p.pos.y, 3e5), s = (R - 7) / (RE + top * K), re = RE * s, v = vh(p), sl = r * v, P = sl * sl / (RE * RE * 9.81), e = o.e, nu = Math.acos(clamp((P / r - 1) / Math.max(e, 1e-6), -1, 1)) * (p.vel.y < 0 ? -1 : 1);
    c.beginPath(); c.arc(x, y, R, 0, 7); c.fillStyle = L.cockpit ? 'rgba(4,10,18,.86)' : 'rgba(4,10,20,.62)'; c.fill(); h._ink('#7fb2dd', 1);
    c.beginPath(); c.arc(x, y, re + SPACE * K * s, 0, 7); c.fillStyle = 'rgba(110,180,255,.16)'; c.fill(); c.beginPath(); c.arc(x, y, re, 0, 7); c.fillStyle = '#1c4f86'; c.fill();
    c.beginPath(); let pen = false; for (let i = 0; i <= 96; i++) { const a = i / 96 * 2 * Math.PI, rr = P / (1 + e * Math.cos(nu + a)), H = rr - RE; if (!(rr > 0) || H < 0 || H > 2.2 * top) { if (a > 0.05 && H < 0) break; pen = false; continue; } const q = (RE + H * K) * s, t = a - Math.PI / 2, X = x + Math.cos(t) * q, Y = y + Math.sin(t) * q; if (pen) c.lineTo(X, Y); else c.moveTo(X, Y); pen = true; }
    h._ink(o.pe > SPACE ? GREEN : AMBER, 1.6);
    const ha = toHome(p) / RE - Math.PI / 2; c.beginPath(); c.arc(x + Math.cos(ha) * re, y + Math.sin(ha) * re, 3.4, 0, 7); c.fillStyle = '#ffe27a'; c.fill();
    c.beginPath(); h._tri(x, y - (RE + p.pos.y * K) * s, 0, 6); c.fillStyle = WHITE; c.fill();
    h._text('HOME', x + Math.cos(ha) * re * 0.62, y + Math.sin(ha) * re * 0.62, Math.max(10, L.f1 * 0.8), '#ffe27a', 'center'); h._text('ONE LAP', x, y + 0, Math.max(9, L.f1 * 0.72), 'rgba(255,255,255,.55)', 'center');
  }

  /** The laser sight, and a frame round everything there is to shoot at. */
  targets(sim, p) {
    const O = sim.orbital; if (!O || !O.up || sim.warp > 1 || p.alive === false) return; const h = this.h, c = h.ctx, L = h.L, u = L.u, a = p.ax, T = O.aim, R = T ? T.rel.length() : 1200, sight = h._pt(p.pos.x + a[6] * R, p.pos.y + a[7] * R, p.pos.z + a[8] * R), rx = h.sx, ry = h.sy; let seen = 0, near = null, ne = 9;
    for (const o of O.items) {
      const d = o.rel.length(), e = Math.acos(clamp((o.rel.x * a[6] + o.rel.y * a[7] + o.rel.z * a[8]) / d, -1, 1)); if (e < ne) { ne = e; near = o; }
      if (!h._pt(o.pos.x, o.pos.y, o.pos.z) || !h._on(10)) continue; seen++; const x = h.sx, y = h.sy, s = clamp(o.r * 1.15 / d * h.focal, 9 * u, 90), k = s * 0.4, on = o === T, col = on ? RED : AMBER;
      c.globalAlpha = on ? 1 : 0.75; c.beginPath(); for (let i = 0; i < 4; i++) { const X = i & 1 ? 1 : -1, Y = i & 2 ? 1 : -1; c.moveTo(x + X * s, y + Y * (s - k)); c.lineTo(x + X * s, y + Y * s); c.lineTo(x + X * (s - k), y + Y * s); } h._ink(col, on ? 2 : 1.4);
      if (on) { const t = Math.min(y - s, sight ? ry - 28 * u : 1e9) - L.f1; h._text(o.name.toUpperCase(), x, t - L.f1 * 1.2, L.f1, col, 'center', true); h._text(d < 1000 ? Math.round(d / 10) * 10 + ' m' : km(d), x, t, L.f1, col, 'center'); }
      if (o.hp < o.max) { c.beginPath(); c.moveTo(x - s, y + s + 7); c.lineTo(x + s, y + s + 7); h._ink('rgba(255,255,255,.25)', 2.5); c.beginPath(); c.moveTo(x - s, y + s + 7); c.lineTo(x - s + 2 * s * o.hp / o.max, y + s + 7); c.lineWidth = 2.5; c.strokeStyle = col; c.stroke(); } c.globalAlpha = 1;
    }
    if (!seen && near) { h._pt(near.pos.x, near.pos.y, near.pos.z); h._edgeArrow(AMBER, near.name.toUpperCase(), 1); }
    if (!sight) return; const x = rx, y = ry, r = 17 * u, col = T ? RED : GREEN;      // four cannon marks closing on a ring
    c.beginPath(); c.arc(x, y, r, 0, 7); for (const [X, Y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(x + X * r * 0.55, y + Y * r * 0.55); c.lineTo(x + X * r * 1.6, y + Y * r * 1.6); } c.moveTo(x + 1.4, y); c.arc(x, y, 1.4, 0, 7); h._ink(col, T ? 2.2 : 1.6);
  }

  /** Forwards and backwards along the path; the flight-path marker already sits on forwards. */
  marks(p) {
    if (p.grip > 0.4 || p.speed < 100) return; const h = this.h, c = h.ctx, L = h.L, v = p.vel, s = p.speed, r = 8 * L.u;
    const under = p.P.laser && p.pos.y > SPACE && (v.x * p.ax[6] + v.y * p.ax[7] + v.z * p.ax[8]) / s > 0.9985;   // the laser sight sits there already
    for (const k of under ? [-1] : [1, -1]) if (h._dir(k * v.x / s, k * v.y / s, k * v.z / s) && h._on(20)) { const x = h.sx, y = h.sy; c.beginPath(); c.arc(x, y, r, 0, 7); if (k > 0) { c.moveTo(x + 1.6, y); c.arc(x, y, 1.6, 0, 7); } else { const d = r * 0.7; c.moveTo(x - d, y - d); c.lineTo(x + d, y + d); c.moveTo(x + d, y - d); c.lineTo(x - d, y + d); } h._ink(k > 0 ? GREEN : AMBER, 1.7); h._text(k > 0 ? 'FORWARDS' : 'BACKWARDS', x, y + r + L.f1 * 0.9, L.f1 * 0.85, k > 0 ? GREEN : AMBER, 'center'); }
  }
}

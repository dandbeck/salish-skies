// What you see on the glass under water: depth, speed, a sonar with the animals on it, their names, and the log of what you have met.
import { SAFE, LIFTOFF } from './sim-sea.js';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), FOAM = '#d6fbff', GOLD = '#ffd97a', KEY = { orca: 'ORCAS', humpback: 'HUMPBACKS', blue: 'BLUE WHALE', dolphin: 'DOLPHINS', shark: 'SHARKS', turtle: 'TURTLE', ray: 'MANTA RAYS', octopus: 'OCTOPUS', jelly: 'JELLYFISH' };

/** One line of help for the Puffin, or ''. */
export function seaTip(sim, p, touch) {
  if (!sim.sea || p.onGround) return ''; const t = sim._seaTips || (sim._seaTips = { in: 0, up: 0, fl: 0 }), wasIn = t.in > 0;
  if (p.float) { t.last = sim.time; if (!t.on) { t.on = true; t.fl++; } return t.fl < 4 || p.speed < 1 ? (p.speed > LIFTOFF ? 'Pull up gently to fly' : 'Full throttle, then pull up at 82 kt to fly. Push down to dive') : ''; } t.on = false;
  if (!p.wet) {
    const W = sim.world, sea = W.isWater(p.pos.x + p.vel.x * 3, p.pos.z + p.vel.z * 3); if (!sea) return '';
    if (sim.real) { if (p.pos.y < 130 && !(p.vel.y > 1) && !(sim.time - t.last < 14)) return p.speed > SAFE.speed ? 'Too fast to touch down. Close the throttle and get below 108 kt (200 km/h)' : 'Good speed. Wings level, and let it settle onto the water'; return !wasIn && sim.time < 90 ? 'Land on the water below 108 kt (200 km/h), slow down, then push under' : ''; }
    return !wasIn && sim.time < 90 ? 'The Puffin can swim. Fly straight into the water' : '';
  }
  t.in ||= sim.time; const s = sim.time - t.in; return s < 9 ? (touch ? 'Tap the sonar button to call the whales' : 'Press SPACE to call the whales') : s > 14 && s < 23 && !t.fl ? 'To fly again, come up to the surface and take off' : '';
}

export class SeaHud {
  constructor(hud) { this.h = hud; this.card = null; this.sim = null; this.rr = 260; }
  attach(sim) { if (this.sim === sim) return; this.sim = sim; sim.on('spotted', (K) => { this.card = { K, t: 0 }; }); sim.on('ping', () => { this.ping = 0; }); }
  draw(sim, p, dt, touch) {
    const H = this.h, c = H.ctx, L = H.L, S = H.safe, u = L.u, sea = sim.sea; this.attach(sim);
    // depth and speed, big and plain
    const f = L.f3 * 1.35, x = touch ? L.rx + L.rr + 16 : L.rx + L.rr + 22, y0 = touch ? L.ry - f * 0.7 : L.ry - f * 0.2, pt = touch && L.port, X = pt ? L.rx - L.rr : x, Y = pt ? L.ry + L.rr + 34 : y0, d = Math.max(0, -p.pos.y);
    H._text(Math.round(d) + ' m', X, Y, f, FOAM, 'left', true); H._text('DEEP', X, Y - f * 0.85, L.f1, FOAM, 'left', true); H._text(Math.round(p.speed * 1.94) + ' kt', X, Y + f * 1.05, L.f3, FOAM, 'left', true);
    if (p.agl < 40) H._text(Math.max(0, Math.round(p.agl)) + ' m to the bottom', X, Y + f * 1.95, L.f1, p.agl < 6 ? GOLD : FOAM, 'left', true);
    this.sonar(sim, p, dt, touch); if (!sea) return;
    // names over the nearest few groups
    const seen = []; for (const g of sea.groups) { if (!g.placed) continue; let a = null, m = 1e9; for (const q of g.m) { const e = q.pos.distanceTo(p.pos); if (e < m) { m = e; a = q; } } if (m < 420) seen.push([m, a, g]); } seen.sort((a, b) => a[0] - b[0]);
    const used = []; for (const [m, a, g] of seen.slice(0, 6)) {
      if (m < 14 || !H._pt(a.pos.x, a.pos.y + a.K.len * a.size * 0.35, a.pos.z) || !H._on(26)) continue; const X = H.sx, Y = H.sy - 14 * u; if (Y < L.tapeY + 74 * u && Math.abs(X - H.w / 2) < 240 * u || touch && (Y > H.h * 0.62 || X > H.w - 90)) continue; if (used.some((q) => Math.abs(q[0] - X) < 110 * u && Math.abs(q[1] - Y) < 30 * u)) continue; used.push([X, Y]);
      c.globalAlpha = clamp(1.25 - m / 420, 0.35, 0.95); c.beginPath(); H._tri(X, Y + 7 * u, Math.PI / 2, 5 * u); H._ink(sea.found.has(g.kind) ? FOAM : GOLD, 1.4); H._text(KEY[g.kind], X, Y - L.f1 * 1.5, L.f1, sea.found.has(g.kind) ? FOAM : GOLD, 'center', true); H._text(Math.round(m / 5) * 5 + ' m', X, Y - L.f1 * 0.35, L.f1 * 0.92, FOAM, 'center', true); c.globalAlpha = 1;
    }
    // log
    const al = touch ? 'left' : 'right', rx = !touch ? H.w - S.r - 24 : pt ? L.rx + L.rr + 14 : L.rx - L.rr, ry = !touch ? S.t + 30 : pt ? L.ry - 8 : L.ry + L.rr + 20; H._text('Sea log', rx, ry, L.f1, FOAM, al, true); H._text(`${sea.found.size} of ${sea.total}`, rx, ry + L.f3 * 1.15, L.f3, sea.found.size === sea.total ? GOLD : FOAM, al, true);
    const k = this.card; if (k) { // a newly met animal
      k.t += dt; if (k.t > 7) { this.card = null; return; } const a = clamp(k.t / 0.3, 0, 1) * clamp((7 - k.t) / 0.6, 0, 1), px = Math.max(20, 26 * u), qx = Math.max(13, 16 * u), lines = [], maxW = Math.min(H.w * 0.8, 520), w = Math.max(H._wrap(k.K.fact + '.', maxW, qx, lines), (H._setFont(px, true), c.measureText(k.K.name).width)) + 40, h = px * 1.5 + lines.length * qx * 1.35 + 18, y = touch ? H.h * 0.30 : H.h - S.b - h - 18, mx = touch ? H.w / 2 : Math.min(Math.max(H.w / 2, X + 150 * u + w / 2), H.w - w / 2 - 8); c.globalAlpha = a; H._plate(mx - w / 2, y, w, h, 9);
      H._text(k.K.name, mx, y + 10 + px * 0.6, px, GOLD, 'center', true); lines.forEach((l, i) => H._text(l, mx, y + 12 + px * 1.35 + qx * (i * 1.35 + 0.6), qx, FOAM, 'center', true)); c.globalAlpha = 1;
    }
  }
  sonar(sim, p, dt, touch) {
    const H = this.h, c = H.ctx, L = H.L, R = L.rr, x = L.rx, y = L.ry, sh = Math.sin(p.heading), ch = Math.cos(p.heading), Rg = 480, sc = (R - 6) / Rg; this.ping = (this.ping ?? 9) + dt;
    c.beginPath(); c.arc(x, y, R, 0, 7); c.fillStyle = 'rgba(2,26,38,.55)'; c.fill(); H._ink(FOAM, 1.2); const sw = (H._time * 0.33) % 1; c.lineWidth = 1.2; c.strokeStyle = FOAM; for (const k of [1 / 3, 2 / 3]) { c.globalAlpha = 0.22; c.beginPath(); c.arc(x, y, R * k, 0, 7); c.stroke(); } c.globalAlpha = 0.5 * (1 - sw); c.beginPath(); c.arc(x, y, R * sw, 0, 7); c.stroke(); if (this.ping < 1.6) { c.globalAlpha = 1 - this.ping / 1.6; c.lineWidth = 3; c.strokeStyle = GOLD; c.beginPath(); c.arc(x, y, Math.min(R, R * this.ping / 1.1), 0, 7); c.stroke(); } c.globalAlpha = 1;
    if (sim.sea) for (const a of sim.sea.list) { if (!a.g.placed || (a.kind === 'jelly' && a.i % 5)) continue; const dx = a.pos.x - p.pos.x, dz = a.pos.z - p.pos.z; let X = (dx * ch + dz * sh) * sc, Y = (-dx * sh + dz * ch) * sc; const d = Math.hypot(X, Y); if (d > R - 5) { if (a.i || d > R * 1.9) continue; X *= (R - 5) / d; Y *= (R - 5) / d; } const s = clamp(1.6 + a.K.len * a.size * 0.17, 1.8, 6.5) * (touch ? 0.8 : 1), h = a.hd - p.heading; c.save(); c.translate(x + X, y + Y); c.rotate(h); c.beginPath(); c.ellipse(0, 0, s * 0.42, s, 0, 0, 7); c.moveTo(0, s * 0.8); c.lineTo(s * 0.6, s * 1.5); c.lineTo(-s * 0.6, s * 1.5); c.closePath(); c.fillStyle = sim.sea.found.has(a.kind) ? FOAM : GOLD; c.globalAlpha = d > R - 5 ? 0.55 : 0.95; c.fill(); c.restore(); } c.globalAlpha = 1;
    c.beginPath(); c.moveTo(x, y - 6); c.lineTo(x + 4, y + 4); c.lineTo(x, y + 2); c.lineTo(x - 4, y + 4); c.closePath(); c.fillStyle = '#ff9a3c'; c.fill();
  }
}

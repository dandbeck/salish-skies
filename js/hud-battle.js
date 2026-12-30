// The glass during a battle in space: aim, target, an all-round scope, the ship's own shield, power and weapons.
import { GUNS, MISSILES, SHIP, maxSpeed } from './sim-battle.js';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), MINT = '#8dffd9', WHITE = '#f1f8f6', AMBER = '#ffcf70', RED = '#ff7a66', SKY = '#8fd0ff', HUE = ['#ff8a78', '#7db8ff', '#ffb648'];

/** One line of help, fading out once the first fights are behind you. */
export function battleTip(B, K, touch) {
  if (B.wins > 1 || B.state !== 'fight') return ''; const t = B.time, big = B.target && B.target.K.big; if (B.foes.length && B.foes.every((o) => o.state === 'approach')) return B.wave > 1 ? '' : 'Protect the Earth. Follow the arrow and meet them';
  if (B.me.hitT < 3 && B.incoming.length) return `Missile coming! ${K.decoy} drops decoys, then turn hard`;
  if (t < 24) return touch ? 'Steer onto the small ring ahead of the target and hold fire' : 'Put the cross on the small ring ahead of the target and hold ' + (K.fire || 'Space');
  if (t < 32) return `Keep the target in front until the marks close, then ${K.missile} fires a missile`;
  if (t < 40) return `${K.boost} is boost. The throttle sets your speed${K.slide ? `, ${K.slide} slides sideways` : ''}`;
  if (big && t < 90) return 'Too big for small missiles. Riptide for its shield, then Splitter or an Orca'; return '';
}

export class BattleHud {
  constructor(hud) { this.h = hud; }
  draw(sim, p, dt, touch, keys) {
    const H = this.h, c = H.ctx, L = H.L, S = H.safe, u = L.u, B = sim.battle, m = B.me, T = B.target, a = p.ax, alive = p.alive !== false; if (!m) return;
    if (alive) {
      for (const o of B.foes) this.foe(sim, p, o, o === T);
      for (const r of B.incoming) { if (H._pt(r.pos.x, r.pos.y, r.pos.z) && H._on(16)) { const x = H.sx, y = H.sy, s = 9 * u; c.beginPath(); c.moveTo(x, y - s); c.lineTo(x + s, y); c.lineTo(x, y + s); c.lineTo(x - s, y); c.closePath(); H._ink(RED, 2); H._text(this.range(r.pos.distanceTo(p.pos)), x, y + s + L.f1 * 0.8, L.f1, RED, 'center'); } else { H._pt(r.pos.x, r.pos.y, r.pos.z); H._edgeArrow(RED, 'MISSILE', 0.8); } }
      if (T && B.aimed) this.lead(B, p, T); this.cross(B, p, T);
    }
    this.scope(sim, p, B); this.ship(B, m, p, touch); this.arms(B, m, touch, keys); if (T && alive) this.info(T, p, touch);
    const N = B.plan.length, top = touch ? S.t + 22 : S.t + 26; if (B.state === 'fight') { if (!(L.cockpit && H._tip)) H._text(`${B.foes.length ? B.foes.length + (B.foes.length > 1 ? ' SHIPS' : ' SHIP') + (B.foes.every((o) => o.state === 'approach') ? ' COMING, ' + this.range(Math.min(...B.foes.map((o) => o.pos.distanceTo(p.pos)))) : '') : 'CLEAR'}   WAVE ${Math.max(1, B.wave)} OF ${N}`, H.w / 2, top, L.f1 * 1.05, WHITE, 'center'); }
    else if (B.state === 'won') { H._text('SKY CLEAR', H.w / 2, H.h * 0.27, L.f3 * 1.7, MINT, 'center', true); H._text(`${B.down} down, ${B.shots ? Math.round(100 * B.hits / B.shots) : 0}% of shots on target`, H.w / 2, H.h * 0.27 + L.f3 * 1.7, L.f2, WHITE, 'center', true); }
    if (B.incoming.length && alive && (H._time * 3 % 1) < 0.7) H._text('MISSILE', H.w / 2, L.y0 + L.hy * 0.62, L.f3 * 1.1, RED, 'center');
  }
  range(d) { return d >= 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d / 10) * 10 + ' m'; }
  dark(x, y, w, h) { const c = this.h.ctx; c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, 7); else c.rect(x, y, w, h); c.fillStyle = 'rgba(5,14,22,.86)'; c.fill(); }
  bar(x, y, w, k, col, th = 4) { const c = this.h.ctx; c.fillStyle = 'rgba(255,255,255,.17)'; c.fillRect(x, y, w, th); c.fillStyle = col; c.fillRect(x, y, w * clamp(k, 0, 1), th); }

  /** Corner marks round a ship; for the target also its name, shield and hull. */
  foe(sim, p, o, on) {
    const H = this.h, c = H.ctx, L = H.L, u = L.u, d = o.pos.distanceTo(p.pos), col = on ? RED : AMBER; if (o.in < 0) return;
    if (!H._pt(o.pos.x, o.pos.y, o.pos.z) || !H._on(8)) { H._edgeArrow(col, on ? o.name.toUpperCase() : '', on ? 1 : 0.92); return; }
    const x = H.sx, y = H.sy, s = clamp(o.r * 1.1 / d * H.focal, 10 * u, Math.min(H.w, H.h) * 0.36), k = Math.min(s * 0.45, 22 * u); c.globalAlpha = on ? 1 : 0.6; c.beginPath();
    for (let i = 0; i < 4; i++) { const X = i & 1 ? 1 : -1, Y = i & 2 ? 1 : -1; c.moveTo(x + X * s, y + Y * (s - k)); c.lineTo(x + X * s, y + Y * s); c.lineTo(x + X * (s - k), y + Y * s); } H._ink(col, on ? 2 : 1.3); c.globalAlpha = 1; if (!on) return;
    const B = sim.battle, q = B.me.ammo[B.me.msl] > 0 ? B.lock : 0; H._text(this.range(d), x, y - s - (q >= 1 ? 19 * u : 0) - L.f1 * 0.8, L.f1, col, 'center'); const w = Math.max(2 * s, 34 * u); this.bar(x - w / 2, y + s + 6, w, o.sh / o.shMax, MINT, 3); this.bar(x - w / 2, y + s + 11, w, o.hull / o.hullMax, o.hull / o.hullMax < 0.35 ? RED : AMBER, 3);
    if (q > 0.02) {       // four marks fall inwards onto the target; closed and doubled means locked
      const lk = q >= 1, R = (s + 8 * u) + (1 - q) * 80 * u, t = 9 * u; c.beginPath(); for (let i = 0; i < 4; i++) { const an = i * Math.PI / 2 + (1 - q) * 1.2, X = Math.cos(an), Y = Math.sin(an), px = x + X * R, py = y + Y * R; c.moveTo(px, py); c.lineTo(px + X * t - Y * t * 0.6, py + Y * t + X * t * 0.6); c.lineTo(px + X * t + Y * t * 0.6, py + Y * t - X * t * 0.6); c.closePath(); } H._ink(lk ? RED : WHITE, lk ? 2.6 : 1.6); if (lk) H._text('LOCKED', x, y - s - 19 * u - L.f1 * 2.1, L.f1 * 1.05, RED, 'center'); }
  }
  /** Where to shoot: a ring on the spot the target will have reached. */
  lead(B, p, T) { const H = this.h, c = H.ctx, u = H.L.u, G = GUNS[B.loadout.guns[B.me.gun]], d = T.pos.distanceTo(p.pos), ok = d < G.speed * G.life; if (!H._pt(B.aim.x, B.aim.y, B.aim.z) || !H._on(6)) return; const x = H.sx, y = H.sy, r = 8 * u; c.globalAlpha = ok ? 1 : 0.4; c.beginPath(); c.arc(x, y, r, 0, 7); c.moveTo(x + 1.8, y); c.arc(x, y, 1.8, 0, 7); H._ink(HUE[G.hue], 2.2); c.globalAlpha = 1; }
  cross(B, p, T) {
    const H = this.h, c = H.ctx, u = H.L.u, a = p.ax, R = T ? clamp(T.pos.distanceTo(p.pos), 150, 1200) : 700; if (!H._pt(p.pos.x + a[6] * R, p.pos.y + a[7] * R, p.pos.z + a[8] * R)) return; const x = H.sx, y = H.sy, on = T && B.aimed && Math.acos(clamp(((B.aim.x - p.pos.x) * a[6] + (B.aim.y - p.pos.y) * a[7] + (B.aim.z - p.pos.z) * a[8]) / (B.aim.distanceTo(p.pos) || 1), -1, 1)) < SHIP.assist + Math.atan(T.r * 0.5 / R), col = on ? RED : MINT, r = 13 * u;
    c.beginPath(); for (const s of [-1, 1]) { c.moveTo(x + s * r, y - r * 0.8); c.lineTo(x + s * r * 1.6, y); c.lineTo(x + s * r, y + r * 0.8); } c.moveTo(x, y - r * 1.5); c.lineTo(x, y - r * 0.7); c.moveTo(x + 1.5, y); c.arc(x, y, 1.5, 0, 7); H._ink(col, on ? 2.4 : 1.8); const w = 2.6 * r; this.bar(x - w / 2, y + r * 1.75, w, B.me.guns / 100, B.me.guns < 20 ? RED : HUE[GUNS[B.loadout.guns[B.me.gun]].hue], 2.5);
    this.x = x; this.y = y;
  }
  /** Everything around the ship on one disc: the middle is dead ahead, the inner ring is abeam, the rim is right behind. */
  scope(sim, p, B) {
    const H = this.h, c = H.ctx, L = H.L, R = L.rr, x = L.rx, y = L.ry, a = p.ax; c.beginPath(); c.arc(x, y, R, 0, 7); c.fillStyle = L.cockpit ? 'rgba(5,14,22,.86)' : 'rgba(6,18,28,.55)'; c.fill(); H._ink(MINT, 1.1); c.beginPath(); c.arc(x, y, R / 2, 0, 7); c.moveTo(x - 4, y); c.lineTo(x + 4, y); c.moveTo(x, y - 4); c.lineTo(x, y + 4); c.globalAlpha = 0.4; c.lineWidth = 1; c.strokeStyle = MINT; c.stroke(); c.globalAlpha = 1;
    const put = (P) => { const X = P.x - p.pos.x, Y = P.y - p.pos.y, Z = P.z - p.pos.z, d = Math.hypot(X, Y, Z) || 1, f = (X * a[6] + Y * a[7] + Z * a[8]) / d, r = X * a[0] + Y * a[1] + Z * a[2], q = X * a[3] + Y * a[4] + Z * a[5], n = Math.hypot(r, q) || 1, e = Math.acos(clamp(f, -1, 1)) / Math.PI * (R - 5); this.px = x + r / n * e; this.py = y - q / n * e; return d; };
    for (const o of B.foes) { if (o.in < 0) continue; const d = put(o.pos), s = o.K.big ? 5 : 3.2, t = o === B.target; c.globalAlpha = d < 1500 ? 1 : 0.6; c.beginPath(); c.arc(this.px, this.py, s, 0, 7); c.fillStyle = t ? RED : AMBER; c.fill(); if (t) { c.beginPath(); c.arc(this.px, this.py, s + 3.5, 0, 7); c.lineWidth = 1.4; c.strokeStyle = RED; c.stroke(); } } c.globalAlpha = 1;
    if ((H._time * 5 % 1) < 0.6) for (const m of B.incoming) { put(m.pos); c.beginPath(); c.arc(this.px, this.py, 2.4, 0, 7); c.fillStyle = '#fff'; c.fill(); }
  }
  /** Own ship: shield on four sides round a little Raven, hull, speed, boost and where the power goes. */
  ship(B, m, p, touch) {
    const H = this.h, c = H.ctx, L = H.L, u = L.u, R = touch ? 25 : 37 * u, port = touch && L.port, x = port ? L.rx - L.rr + R + 4 : L.rx + L.rr + R + 22 * u, y = port ? L.ry + L.rr + R + 16 : touch ? L.ry : L.ry + L.rr - R - 6 - L.f1 * 1.2, hp = m.hull / SHIP.hull, hc = hp > 0.6 ? WHITE : hp > 0.3 ? AMBER : RED;
    if (L.cockpit && !touch) this.dark(x - R - 10, y - R - 12, R * 2 + 24 * u + 138 * u, R * 2 + 24 + L.f1 * 1.5);
    [-Math.PI / 2, Math.PI / 2, Math.PI, 0].forEach((an, i) => { const k = m.sh[i] / SHIP.sh, hit = m.hitT < 0.35 && m.hitSide === i; c.beginPath(); c.arc(x, y, R, an - 0.68, an + 0.68); c.lineWidth = 5 * Math.max(0.8, u); c.strokeStyle = 'rgba(255,255,255,.14)'; c.stroke(); if (k > 0.02) { c.beginPath(); c.arc(x, y, R, an - 0.68, an + 0.68); c.lineWidth = 1.5 + 4 * k * u; c.strokeStyle = hit ? '#fff' : k > 0.5 ? SKY : k > 0.2 ? AMBER : RED; c.stroke(); } });
    const s = R * 0.55; c.beginPath(); for (const [X, Y] of [[0, -1], [0.28, -0.1], [0.95, 0.55], [0.95, 0.8], [0.3, 0.72], [-0.3, 0.72], [-0.95, 0.8], [-0.95, 0.55], [-0.28, -0.1]]) c.lineTo(x + X * s, y + Y * s); c.closePath(); c.fillStyle = hc; c.globalAlpha = 0.85; c.fill(); c.globalAlpha = 1; H._text('HULL ' + Math.ceil(hp * 100) + '%', x, y + R + 6 + L.f1 * 0.8, L.f1, hc, 'center');
    if (touch && !port && H.h < 340) return; const bx = x + R + (touch ? 18 : 14 * u), w = (touch ? 64 : 118) * (touch ? 1 : u), f = touch ? 10.5 : L.f1, lh = f * 2.05; let Y = y - R + f * 0.4; const top = maxSpeed(m.pips[2]);
    H._text('SPEED', bx, Y, f * 0.9, WHITE); H._text(String(Math.round(p.speed)), bx + w, Y, f, WHITE, 'right'); this.bar(bx, Y + f * 0.75, w, p.speed / (top * 1.9 + 20), m.burning ? AMBER : MINT, 3); const tx = bx + w * p.throttle * top / (top * 1.9 + 20); c.fillStyle = '#fff'; c.fillRect(tx - 1, Y + f * 0.75 - 2, 2, 7); Y += lh;
    H._text('BOOST', bx, Y, f * 0.9, WHITE); this.bar(bx, Y + f * 0.75, w, m.boost / 100, m.boost < 20 ? RED : AMBER, 3); Y += lh * 1.05;
    const pw = w / 3; ['GUN', 'SHD', 'ENG'].forEach((n, i) => { const X = bx + pw * i, k = m.pips[i]; for (let j = 0; j < 8; j++) { c.fillStyle = j < k ? [HUE[0], SKY, AMBER][i] : 'rgba(255,255,255,.15)'; c.fillRect(X, Y + f * 1.1 - j * f * 0.24, pw - 7 * u, f * 0.16); } H._text(n, X, Y + f * 1.95, Math.max(10, f * 0.85), WHITE); });
  }
  arms(B, m, touch, keys) {
    const H = this.h, c = H.ctx, L = H.L, S = H.safe, u = L.u, G = B.loadout.guns, M = B.loadout.missiles;
    if (touch) { const k = m.linked ? 'BOTH GUNS' : GUNS[G[m.gun]].name.toUpperCase(); H._text(k + '  ' + MISSILES[M[m.msl]].name.toUpperCase(), L.port ? H.w / 2 : L.rx - L.rr, L.port ? S.t + 44 : L.ry + L.rr + 14, L.f1, HUE[GUNS[G[m.gun]].hue], L.port ? 'center' : 'left'); return; }
    const x = H.w - S.r - 24, W = 206 * u, sm = L.f1 * 1.65; let y = H.h - S.b - 28; if (L.cockpit) this.dark(x - W, y - sm * 7.4, W + 12, sm * 7.4 + 16);
    const row = (n, v, on, col) => { if (on) { c.beginPath(); c.rect(x - W + 8, y - sm / 2, W, sm); c.fillStyle = 'rgba(141,255,217,.13)'; c.fill(); H._ink(col, 1.2); } c.globalAlpha = on ? 1 : 0.66; H._text(n.toUpperCase(), x - W + 18, y, L.f1, col); H._text(v, x, y, L.f1 * 1.08, col, 'right'); c.globalAlpha = 1; y -= sm; };
    row('Decoys', String(m.decoys), false, m.decoys ? WHITE : AMBER); y -= 4; for (let i = M.length - 1; i >= 0; i--) row(MISSILES[M[i]].name, String(m.ammo[i]), i === m.msl, !m.ammo[i] ? AMBER : i === m.msl && B.lock >= 1 ? RED : WHITE);
    H._text(`${keys.missile} fire   ${keys.next} next`, x, y, L.f1 * 0.9, WHITE, 'right', true); y -= sm * 1.1; for (let i = G.length - 1; i >= 0; i--) row(GUNS[G[i]].name, '', m.linked || i === m.gun, HUE[GUNS[G[i]].hue]); H._text(m.linked ? `Both, half speed each   ${keys.gun} next` : `${keys.gun} next gun`, x, y, L.f1 * 0.9, WHITE, 'right', true);
  }
  info(T, p, touch) { const H = this.h, L = H.L, S = H.safe, u = L.u; if (touch) return; const w = 176 * u, x = H.w - S.r - 24 - w, y = S.t + 34, f = L.f1; H._plate(x - 12, y - f * 1.3, w + 24, f * 7.4, 7); H._text(T.name.toUpperCase(), x, y, L.f2 * 1.1, RED, 'left', true); H._text(this.range(T.pos.distanceTo(p.pos)), x + w, y, f, WHITE, 'right'); H._text('SHIELD', x, y + f * 1.9, f * 0.9, WHITE); this.bar(x, y + f * 2.7, w, T.sh / T.shMax, MINT); H._text('HULL', x, y + f * 4.1, f * 0.9, WHITE); this.bar(x, y + f * 4.9, w, T.hull / T.hullMax, AMBER); }
}

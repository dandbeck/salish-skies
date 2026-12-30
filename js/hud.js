// Canvas 2D head-up display. World points are projected with the real camera, so symbols sit on what they mark.

import { WEAPONS, ORDER } from './sim-weapons.js';
import { GOAL } from './duel.js';
import { HornetHud } from './hud-hornet.js';
import { SpaceHud, advice } from './hud-space.js';
import { BattleHud, battleTip } from './hud-battle.js';
import { SeaHud, seaTip } from './hud-sea.js';

const KT = 1.94384, FT = 3.28084, NM = 1852, D2R = Math.PI / 180, R2D = 180 / Math.PI;
const BULLET = 1050;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const wrap = (a) => { a %= 2 * Math.PI; return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; };

const GREEN = '#cdffdc', WHITE = '#f4faf7', AMBER = '#ffcf70', RED = '#ff7a66', BLUE = '#a9dcff', YELLOW = '#ffe45e';
const DARK = 'rgba(4,16,12,.50)', PLATE = 'rgba(8,18,24,.42)';
const FACE = '600 $px ui-monospace,"SF Mono",Menlo,Consolas,"Roboto Mono","DejaVu Sans Mono",monospace';
const SANS = '600 $px ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",sans-serif';
const CARD = ['N', '', '', '30', '', '', '60', '', '', 'E', '', '', '120', '', '', '150', '', '', 'S', '', '', '210', '', '', '240', '', '', 'W', '', '', '300', '', '', '330', '', ''];
for (let i = 0; i < 36; i++) if (!CARD[i]) CARD[i] = String(i * 10);
const PRE_ID = { canopy: 1, takeoff: 1, vector: 1 };
const RADAR_STEPS = [3000, 6000, 12000, 25000, 50000];
const MAXLAB = 6, BANK = [-60, -30, -20, -10, 0, 10, 20, 30, 60];

const p_ = (sim) => sim.player && sim.player.wet;

export class Hud {
  constructor(canvas) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.enabled = true; this.w = this.h = 1; this.dpr = 1;
    this.safe = { l: 0, r: 0, t: 0, b: 0 };
    this._fonts = [new Map(), new Map()]; this._font = '';
    this._sim = null; this._seen = new WeakSet();
    this._msg = { text: '', t: 0 }; this._hit = 0; this._killT = 0; this._ouch = 0; this._ouchA = 0;
    this._radio = [{ from: '', lines: [], t: 0, w: 0 }, { from: '', lines: [], t: 0, w: 0 }];
    this._obj = { text: '', t: 9, lines: [], w: 0 };
    this._rr = 6000; this._zoom = 0; this._time = 0;
    this._lab = []; for (let i = 0; i < MAXLAB; i++) this._lab.push({ i: -1, x: 0, y: 0, d: 0, w: 0 });
    this._vis = new Float32Array(0); this._visI = 0;
    this._m = new Float64Array(9); this._c = new Float64Array(3); this._pr = new Float64Array(4);
    this.sx = 0; this.sy = 0; this.sw = 0;              // last projection
    this.L = {};
    this.resize(canvas.clientWidth || 300, canvas.clientHeight || 150, globalThis.devicePixelRatio || 1);
  }

  resize(w, h, dpr = 1) {
    this.w = w; this.h = h; this.dpr = clamp(dpr, 1, 2);
    const W = Math.round(w * this.dpr), H = Math.round(h * this.dpr);
    if (this.canvas.width !== W) this.canvas.width = W;
    if (this.canvas.height !== H) this.canvas.height = H;
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this._font = ''; this._obj.text = '';
    try {                                               // notch / home-bar insets
      const p = document.createElement('div');
      p.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
      document.body.appendChild(p); const s = getComputedStyle(p), S = this.safe;
      S.t = parseFloat(s.paddingTop) || 0; S.r = parseFloat(s.paddingRight) || 0; S.b = parseFloat(s.paddingBottom) || 0; S.l = parseFloat(s.paddingLeft) || 0; p.remove();
    } catch (e) { /* no DOM */ }
  }

  clear() { this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); }
  /** Radar zoom: auto -> closer -> wider -> auto. */
  cycleRadar() { this._zoom = (this._zoom + 1) % 3; }
  message(text, secs = 3) { this._msg.text = String(text); this._msg.t = secs; }
  radio(from, text) {
    const r = this._radio, a = r[1]; r[1] = r[0]; r[0] = a;
    a.from = String(from || ''); a.text = String(text || ''); a.lines.length = 0; a.t = clamp(2.6 + a.text.length * 0.06, 3.2, 9);
    if (r[1].t > 2.5) r[1].t = 2.5;                      // the older line lingers briefly
  }

  _attach(sim) {
    this._sim = sim; this._msg.t = 0; this._radio[0].t = this._radio[1].t = 0; this._hit = this._killT = this._ouch = 0;
    if (this._seen.has(sim) || !sim.on) return;
    this._seen.add(sim);
    const on = (t, f) => sim.on(t, (a, b, c) => { if (this._sim === sim) f(a, b, c); });
    on('hit', (plane, pos, by) => {
      if (plane === sim.player) {
        this._ouch = 1;
        if (pos && plane && plane.pos) this._ouchA = Math.atan2(pos.x - plane.pos.x, -(pos.z - plane.pos.z)) - fin(plane.heading);
      } else if (by) this._hit = 0.22;
    });
    on('kill', (plane, by) => { if (by) this._killT = 1.1; });
    on('hurt', (at, deep) => { const a = sim.player.ax, p = sim.player.pos, x = at.x - p.x, y = at.y - p.y, z = at.z - p.z; this._ouch = Math.max(this._ouch, deep ? 1 : 0.18); this._ouchA = Math.atan2(x * a[0] + y * a[1] + z * a[2], x * a[6] + y * a[7] + z * a[8]); });
    on('hullHit', () => { this._hit = 0.16; }); on('shieldHit', () => { this._hit = 0.08; }); on('foeDown', (o) => { if (!o.mine) this._killT = 1.1; });
    on('message', (t) => this.message(t && t.text ? t.text : t));
    on('radio', (r) => { if (r) this.radio(r.from, r.text); });
  }

  // ---- drawing primitives ----------------------------------------------------------------------
  _setFont(px, sans) {
    px = Math.round(px); const m = this._fonts[sans ? 1 : 0]; let f = m.get(px);
    if (!f) { f = (sans ? SANS : FACE).replace('$', px); m.set(px, f); }
    if (this._font !== f) { this.ctx.font = f; this._font = f; }
  }
  _text(s, x, y, px, color, align = 'left', sans = false) {
    const c = this.ctx; this._setFont(px, sans);
    c.textAlign = align; c.lineWidth = px > 15 ? 3.2 : 2.6; c.strokeStyle = DARK; c.strokeText(s, x, y);
    c.fillStyle = color; c.fillText(s, x, y);
  }
  _ink(color, w = 1.4) {                               // stroke the current path: soft dark edge, then the line
    const c = this.ctx; c.lineWidth = w + 2; c.strokeStyle = 'rgba(4,16,12,.30)'; c.stroke(); c.lineWidth = w; c.strokeStyle = color; c.stroke();
  }
  _plate(x, y, w, h, r = 5) { const c = this.ctx; c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); c.fillStyle = PLATE; c.fill(); }
  _tri(x, y, a, s) {                                   // chevron pointing along screen angle a
    const c = this.ctx, X = Math.cos(a), Y = Math.sin(a);
    c.moveTo(x + X * s, y + Y * s); c.lineTo(x - X * s * 0.6 - Y * s * 0.7, y - Y * s * 0.6 + X * s * 0.7);
    c.lineTo(x - X * s * 0.2, y - Y * s * 0.2); c.lineTo(x - X * s * 0.6 + Y * s * 0.7, y - Y * s * 0.6 - X * s * 0.7); c.closePath();
  }

  // ---- projection ------------------------------------------------------------------------------
  _camera(cam) {
    const e = cam.matrixWorld.elements, p = cam.projectionMatrix.elements, m = this._m;
    for (let i = 0; i < 3; i++) { const k = i * 4, n = 1 / (Math.hypot(e[k], e[k + 1], e[k + 2]) || 1); m[i * 3] = e[k] * n; m[i * 3 + 1] = e[k + 1] * n; m[i * 3 + 2] = e[k + 2] * n; }
    this._c[0] = e[12]; this._c[1] = e[13]; this._c[2] = e[14];
    this._pr[0] = p[0]; this._pr[1] = p[5]; this._pr[2] = p[8]; this._pr[3] = p[9];
    this.focal = p[5] * this.h / 2;
  }
  _dir(x, y, z) {                                      // direction (point at infinity); true if in front
    const m = this._m, X = m[0] * x + m[1] * y + m[2] * z, Y = m[3] * x + m[4] * y + m[5] * z, Z = m[6] * x + m[7] * y + m[8] * z, w = -Z, P = this._pr;
    this.vx = X; this.vy = Y; this.sw = w;
    if (w < 1e-4 * (Math.abs(X) + Math.abs(Y) + 1e-6)) { this.sx = this.sy = NaN; return false; }
    this.sx = (P[0] * X / w - P[2] + 1) * this.w / 2; this.sy = (1 - (P[1] * Y / w - P[3])) * this.h / 2;
    return true;
  }
  _pt(x, y, z) { return this._dir(x - this._c[0], y - this._c[1], z - this._c[2]); }
  _on(pad) { return this.sx > pad && this.sx < this.w - pad && this.sy > pad && this.sy < this.h - pad; }

  // ---- units -----------------------------------------------------------------------------------
  _range(m) {
    if (this.metric) return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m / 10) * 10 + ' m';
    return m >= NM * 0.95 ? (m / NM).toFixed(m > 18520 ? 0 : 1) + ' nm' : Math.round(m * FT / 100) * 100 + ' ft';
  }

  // ---- layout ----------------------------------------------------------------------------------
  _layout(touch, cockpit) {
    const L = this.L, w = this.w, h = this.h, S = this.safe, port = h > w;
    const u = L.u = clamp(Math.min(w / 1.5, h) / 720, 0.74, 1.3);
    L.port = port; L.touch = touch; L.cockpit = cockpit;
    L.f1 = Math.max(11, 12.5 * u); L.f2 = Math.max(12, 14 * u); L.f3 = Math.max(16, 19 * u);
    L.cx = w / 2; L.cy = L.y0 = h * (port ? 0.46 : 0.49);
    L.hx = port ? w * 0.27 : Math.min(w * 0.2, h * 0.36); L.hy = port ? h * 0.15 : h * (touch ? 0.25 : 0.27);
    if (cockpit) { L.hx = port ? w * 0.25 : Math.min(w * 0.15, h * 0.27); L.hy = port ? h * 0.12 : h * 0.2; }
    L.rr = touch ? 42 : clamp(74 * u, 58, 96);
    L.rx = S.l + (touch ? 12 : 22) + L.rr; L.ry = touch ? S.t + 12 + L.rr : h - S.b - 22 - L.rr;
    L.tapeW = port ? w * 0.24 : Math.min(w * 0.17, 210 * u); L.tapeY = S.t + (touch ? 26 : 34);
  }

  // ---- main ------------------------------------------------------------------------------------
  draw({ sim, camera, dt = 0, landmarks, input, units, view, glass: combiner }) {
    const c = this.ctx;
    this.clear(); this.pull = false;
    if (!this.enabled || !sim || !sim.player || !camera) return;
    if (sim !== this._sim) this._attach(sim);
    this.metric = units === 'metric';
    dt = clamp(fin(dt), 0, 0.1); this._time += dt;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.lineJoin = 'round'; c.lineCap = 'round'; c.textBaseline = 'middle'; c.globalAlpha = 1; this._font = '';
    this._camera(camera);
    const p = sim.player, ga = p.kind === 'cessna', touch = !!(input && input.isTouch), ck = view === 'cockpit';
    this._layout(touch, ck);
    const L = this.L, col = ga ? WHITE : GREEN;
    const alive = p.alive !== false, soft = ga || !!p.P && !p.P.ammo, sp = alive && p.P && p.P.space ? (this._space ||= new SpaceHud(this)) : null, deep = sp && (p.far || p.pos.y > 60000);
    this._tip = sp ? advice(sim, p, { auto: touch ? 'AUTO' : input && input.weaponKeys ? input.weaponKeys[1] : 'Z', fire: input && input.fireKey || 'Space' }) : alive && p.P && p.P.diver ? seaTip(sim, p, touch) : '';
    if (p.wet) { (this._sea ||= new SeaHud(this)).draw(sim, p, dt, touch); if (!touch || !L.port) this._heading(p, sim, '#d6fbff', false, false); this._comms(sim, dt); const m = input && input.mouseStick; if (m && m.active) this._stick(m); return; }

    if (sim.battle && sim.battle.active) {               // a battle in space has its own instruments
      const K = input && input.battleKeys || {}, F = (this._fight ||= new BattleHud(this)); K.fire = input && input.fireKey; if (this._ouch > 0) this._damageFlash(dt); this._tip = battleTip(sim.battle, K, touch); F.draw(sim, p, dt, touch, K); this._comms(sim, dt); this._hitMarks(dt, F.x ?? L.cx, F.y ?? L.cy);
      const m = input && input.mouseStick; if (m && m.active && alive) this._stick(m); return;
    }

    // Nose direction in world space from the quaternion
    const q = p.quat, fx = -2 * (q.x * q.z + q.w * q.y), fy = -2 * (q.y * q.z - q.w * q.x), fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
    const td = sim.target && sim.target.alive !== false ? Math.hypot(sim.target.pos.x - p.pos.x, sim.target.pos.y - p.pos.y, sim.target.pos.z - p.pos.z) : 0;
    const conv = td > 0 ? clamp(td, 300, 2500) : 1000;   // gun cross is drawn at target range to cancel chase-camera parallax
    const nose = this._pt(p.pos.x + fx * conv, p.pos.y + fy * conv, p.pos.z + fz * conv), nx = this.sx, ny = this.sy;
    let glass = true;
    if (ck) {                                            // symbology lives on the combiner glass, so it swings away when looking around
      glass = nose && nx > -L.hx * 1.5 && nx < this.w + L.hx * 1.5 && ny > -L.hy * 1.5 && ny < this.h + L.hy * 1.5;
      if (glass) { L.cx = nx; L.cy = ny + L.hy * 0.12; }
    }

    if (this._ouch > 0) this._damageFlash(dt);
    if (ck && !ga && alive) {                            // inside the Hornet only what the pilot would see: HUD, helmet, displays
      (this._hornet ||= new HornetHud(this)).draw(sim, p, combiner, dt, touch);
      if (deep) sp.map(p); else this._radar(sim, p, landmarks, ga, col, touch, dt); if (!touch || sim.coop?.duel) this._status(sim, p, soft, touch, col, input);   // same radar and stores as the outside views
      if (sp) { sp.marks(p); sp.targets(sim, p); sp.panel(sim, p, touch); } this._warp(sim);
      if (sim.coop && !sim.coop.duel) this._wingman(p, sim.coop.wing);
      this._comms(sim, dt); this._hitMarks(dt, nose ? nx : L.cx, nose ? ny : L.cy);
      const ms = input && input.mouseStick; if (ms && ms.active) this._stick(ms);
      return;
    }
    if (sim.kids) { this._kids(sim, p, dt, touch); return; }
    if (!deep) this._landmarks(landmarks, p, sim, dt, ga);
    if (alive && glass) {
      if (!ga) { this._ladder(p, col); if (!sp || p.grip > 0.4) this._fpm(p, col); }
      if (!ck || touch) this._readouts(p, col, ga, touch, input);   // the Cessna has no head-up display, only its gauges
    }
    if (alive && (!ck || touch)) this._heading(p, sim, col, ck, glass);
    this._waypoint(sim, p);
    if (!soft && !deep && alive) { this._contacts(sim, p, nose && glass, nx, ny); this._threat(sim, p); }
    else this._traffic(sim, p);
    if (deep) sp.map(p); else this._radar(sim, p, landmarks, ga, col, touch, dt);
    this._status(sim, p, soft, touch, col, input); if (sp) { sp.marks(p); sp.targets(sim, p); sp.panel(sim, p, touch); } this._warp(sim);
    if (alive) this._cues(sim, p, ga);
    this._comms(sim, dt);
    this._hitMarks(dt, nose ? nx : L.cx, nose ? ny : L.cy);
    const ms = input && input.mouseStick;
    if (ms && ms.active && alive) this._stick(ms);
  }

  _damageFlash(dt) {
    const c = this.ctx, L = this.L, a = this._ouch; this._ouch = Math.max(0, a - dt * 1.8);
    if (!this._vig || this._vigW !== this.w || this._vigH !== this.h) {
      const R = Math.hypot(this.w, this.h) / 2; this._vigW = this.w; this._vigH = this.h;
      this._vig = c.createRadialGradient(this.w / 2, this.h / 2, R * 0.45, this.w / 2, this.h / 2, R);
      this._vig.addColorStop(0, 'rgba(255,40,20,0)'); this._vig.addColorStop(1, 'rgba(255,40,20,.55)');
    }
    c.globalAlpha = a; c.fillStyle = this._vig; c.fillRect(0, 0, this.w, this.h);
    const r = L.hy * 0.95, th = this._ouchA - Math.PI / 2;
    c.beginPath(); c.arc(this.w / 2, L.cy, r, th - 0.35, th + 0.35); this._ink(RED, 4); c.globalAlpha = 1;
  }

  /** Speeded-up time, beside the heading tape. */
  _warp(sim) {
    if (!(sim.warp > 1)) return; const L = this.L, s = 'TIME ×' + sim.warp, f = L.f3 * 1.05, y = L.port ? this.safe.t + 150 : L.tapeY - 4, x = L.port ? this.w / 2 : this.w / 2 - L.tapeW - f * 3.4;
    this._plate(x - f * 2.9, y - f * 0.85, f * 5.8, f * 1.7, 6); this._text(s, x, y + 1, f, this._time % 1 < 0.75 ? AMBER : WHITE, 'center', true);
  }

  // ---- flight symbology ------------------------------------------------------------------------
  _ladder(p, col) {
    const c = this.ctx, L = this.L, h = fin(p.heading), sh = Math.sin(h), ch = Math.cos(h), pd = fin(p.pitch) * R2D;
    const step = L.cockpit ? 5 : 10, from = Math.ceil((pd - 28) / step) * step, to = pd + 28;
    const lim = L.hy, limx = L.hx * 0.86;
    for (let d = Math.max(-90, from); d <= Math.min(90, to); d += step) {
      const a = d * D2R, ca = Math.cos(a), sa = Math.sin(a);
      if (!this._dir(sh * ca, sa, -ch * ca)) continue;
      const x = this.sx, y = this.sy;
      this._dir(sh * ca + ch * 0.05, sa, -ch * ca + sh * 0.05);
      let ux = this.sx - x, uy = this.sy - y; const n = Math.hypot(ux, uy); if (!(n > 1e-3)) continue; ux /= n; uy /= n;
      // rung centre slides along the rung so that it stays near the display axis
      const k = (L.cx - x) * ux + (L.cy - y) * uy, mx = x + ux * k, my = y + uy * k, off = Math.hypot(mx - L.cx, my - L.cy);
      const al = clamp((lim - off) / (lim * 0.3), 0, 1); if (al <= 0) continue;
      c.globalAlpha = al * (d === 0 ? 0.95 : 0.72);
      const len = d === 0 ? limx : limx * 0.52, gap = d === 0 ? limx * 0.26 : limx * 0.24, tk = d > 0 ? 6 * L.u : -6 * L.u;
      c.beginPath();
      if (d < 0) c.setLineDash([5, 4]);
      c.moveTo(mx + ux * gap, my + uy * gap); c.lineTo(mx + ux * len, my + uy * len);
      c.moveTo(mx - ux * gap, my - uy * gap); c.lineTo(mx - ux * len, my - uy * len);
      this._ink(col, d === 0 ? 1.6 : 1.2); c.setLineDash([]);
      if (d !== 0) {
        c.beginPath();
        c.moveTo(mx + ux * len, my + uy * len); c.lineTo(mx + ux * len - uy * tk, my + uy * len + ux * tk);
        c.moveTo(mx - ux * len, my - uy * len); c.lineTo(mx - ux * len - uy * tk, my - uy * len + ux * tk);
        this._ink(col, 1.2);
        const e = len + 11 * L.u; this._text(String(Math.abs(d)), mx + ux * e, my + uy * e, L.f1 * 0.92, col, 'center');
      }
    }
    c.globalAlpha = 1;
  }

  _fpm(p, col) {
    const v = p.vel, s = Math.hypot(v.x, v.y, v.z); if (s < 15) return;
    if (!this._dir(v.x / s, v.y / s, v.z / s)) return;
    const c = this.ctx, L = this.L, r = 6.5 * L.u; let x = this.sx, y = this.sy, caged = false;
    const dx = x - L.cx, dy = y - L.cy, m = Math.max(Math.abs(dx) / (L.hx * 0.95), Math.abs(dy) / (L.hy * 1.15)); if (m > 1) { x = L.cx + dx / m; y = L.cy + dy / m; caged = true; }
    if (caged) c.globalAlpha = 0.5;
    c.beginPath(); c.arc(x, y, r, 0, 7); c.moveTo(x + r, y); c.lineTo(x + r * 2.5, y); c.moveTo(x - r, y); c.lineTo(x - r * 2.5, y); c.moveTo(x, y - r); c.lineTo(x, y - r * 1.9);
    this._ink(col, 1.6); c.globalAlpha = 1;
  }

  _box(x, y, w, h, col, side) {                         // readout frame with a pointer on the inboard side
    const c = this.ctx, k = 5; c.beginPath();
    if (side > 0) { c.moveTo(x - w, y - h); c.lineTo(x, y - h); c.lineTo(x, y - k); c.lineTo(x + k, y); c.lineTo(x, y + k); c.lineTo(x, y + h); c.lineTo(x - w, y + h); }
    else { c.moveTo(x + w, y - h); c.lineTo(x, y - h); c.lineTo(x, y - k); c.lineTo(x - k, y); c.lineTo(x, y + k); c.lineTo(x, y + h); c.lineTo(x + w, y + h); }
    c.closePath(); c.fillStyle = 'rgba(6,18,16,.26)'; c.fill(); this._ink(col, 1.2);
  }

  _readouts(p, col, ga, touch) {
    const c = this.ctx, L = this.L, y = L.cy, xl = L.cx - L.hx, xr = L.cx + L.hx, bh = L.f3 * 0.75, bw = L.f3 * 3.5, lh = L.f1 * 1.45;
    const kt = fin(p.speed) * (this.metric ? 3.6 : KT), ft = fin(p.pos.y) * (this.metric ? 1 : FT), vs = fin(p.vel.y) * (this.metric ? 1 : 60 * FT);
    this._box(xl, y, bw, bh, col, 1); this._box(xr, y, bw, bh, col, -1);
    const hi = fin(p.pos.y) > 30000, qk = fin(p.speed) > 1600;             // too many digits for feet and knots up there
    this._text(qk ? (p.speed / 1000).toFixed(2) : String(Math.max(0, Math.round(kt))), xl - 7, y + 1, L.f3, col, 'right');
    this._text(hi ? (p.pos.y / 1000).toFixed(1) : String(Math.round(ft / 10) * 10), xr + bw - 6, y + 1, L.f3, col, 'right');
    this._text(qk ? 'KM/S' : ga ? (this.metric ? 'KM/H' : 'KIAS') : this.metric ? 'KM/H' : 'KT', xl - 1, y - bh - L.f1 * 0.85, L.f1 * 0.9, col, 'right');
    this._text(hi ? 'ALT KM' : this.metric ? 'ALT M' : 'ALT FT', xr + 1, y - bh - L.f1 * 0.85, L.f1 * 0.9, col, 'left');
    let yy = y + bh + lh * 0.85;
    const thr = Math.round(fin(p.throttle) * 100);
    if (ga) {
      this._text((p.flaps > 0.02 ? 'FLAPS ' + Math.round(p.flaps * 30) + '°' : 'FLAPS UP'), xl, yy, L.f1, p.flaps > 0.02 ? AMBER : col, 'right');
      this._text('PWR ' + thr, xl, yy + lh, L.f1, col, 'right');
      // slim bank arc with a sky pointer
      const R = L.hy * 0.9, roll = -fin(p.roll); c.globalAlpha = 0.8; c.beginPath();
      for (const a of BANK) { const t = a * D2R - Math.PI / 2, r2 = R + (a % 30 ? 5 : 9); c.moveTo(L.cx + Math.cos(t) * R, L.cy + Math.sin(t) * R); c.lineTo(L.cx + Math.cos(t) * r2, L.cy + Math.sin(t) * r2); }
      this._ink(col, 1.2); c.beginPath(); const rt = clamp(roll, -1.2, 1.2) - Math.PI / 2; this._tri(L.cx + Math.cos(rt) * (R - 8), L.cy + Math.sin(rt) * (R - 8), rt, 6); c.fillStyle = col; c.fill(); c.globalAlpha = 1;
    } else {
      const g = fin(p.g, 1);
      this._text(fin(p.pos.y) > 90000 ? 'NO AIR' : 'M ' + fin(p.mach).toFixed(2), xl, yy, L.f1, col, 'right');
      this._text('G ' + g.toFixed(1), xl, yy + lh, L.f1, Math.abs(g) > 7.5 ? AMBER : col, 'right');
      this._text('α ' + (fin(p.aoa) * R2D).toFixed(0) + '°', xl, yy + 2 * lh, L.f1, p.stall > 0.4 ? AMBER : col, 'right');
      if (!touch) this._text(p.ab > 0.05 ? 'AB ' + Math.round(clamp((fin(p.throttle) - 0.9) * 10, 0, 1) * 4 + 1).toFixed(0) : 'THR ' + thr, xl, yy + 3 * lh, L.f1, p.ab > 0.05 ? AMBER : col, 'right');
      else if (p.ab > 0.05) this._text('AB', xl, yy + 3 * lh, L.f1, AMBER, 'right');
    }
    // vertical speed
    const vt = this.metric ? vs.toFixed(0) : String(Math.round(vs / 50) * 50);
    this._text(hi ? 'UP ' + Math.round(p.vel.y) + ' M/S' : 'VS ' + (vs > 0 ? '+' : '') + (vt === '-0' ? '0' : vt), xr, yy, L.f1, col, 'left');
    if (ga) {
      const H = L.hy * 0.55, x = xr + bw + 9, k = clamp(vs / (this.metric ? 10 : 2000), -1, 1) * H; c.beginPath(); c.moveTo(x, y - H); c.lineTo(x, y + H);
      for (let i = -2; i <= 2; i++) { c.moveTo(x, y + i * H / 2); c.lineTo(x + 5, y + i * H / 2); } this._ink(col, 1);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - k); this._ink(col, 3.5);
    }
    const agl = fin(p.agl, 9e9) * FT;
    if (agl < 1500 && !p.onGround) { this._text('R ' + (this.metric ? Math.round(p.agl) : Math.round(agl / 10) * 10), xr, yy + lh, L.f2, agl < 300 && p.gear < 0.5 ? AMBER : col, 'left'); yy += lh; }
    let s = ''; if (p.gear > 0.02 && !ga) s = p.gear > 0.98 ? 'GEAR' : 'GEAR ···'; if (p.brake > 0.3) s += (s ? ' ' : '') + (p.onGround ? 'BRK' : 'SPD BRK');
    if (s) this._text(s, xr, yy + lh, L.f1, AMBER, 'left');
  }

  _heading(p, sim, col, ck, glass) {
    const c = this.ctx, L = this.L, onGlass = ck && !L.touch && glass, x = onGlass ? L.cx : this.w / 2, y = onGlass ? Math.max(this.safe.t + 34, L.cy - L.hy - L.f3 * 2.2) : L.tapeY;
    const W = L.tapeW, span = 30, hd = ((fin(p.heading) * R2D) % 360 + 360) % 360, k = W / span;
    c.globalAlpha = 0.9; c.beginPath();
    for (let d = Math.ceil((hd - span) / 5) * 5; d <= hd + span; d += 5) { const X = x + (d - hd) * k; c.moveTo(X, y); c.lineTo(X, y + (d % 10 ? 3 : 6)); }
    this._ink(col, 1.1);
    for (let d = Math.ceil((hd - span) / 10) * 10; d <= hd + span; d += 10) {
      const X = x + (d - hd) * k, off = Math.abs(d - hd); if (off * k < L.f2 * 2.3) continue;
      if (L.tapeW < 130 && (Math.round(d) % 30)) continue;
      c.globalAlpha = clamp((span - off) / 6, 0, 0.9); this._text(CARD[((Math.round(d / 10) % 36) + 36) % 36], X, y - L.f1 * 0.75, L.f1, col, 'center');
    }
    c.globalAlpha = 1;
    const hs = Math.round(hd) % 360, t = hs < 10 ? '00' + hs : hs < 100 ? '0' + hs : String(hs), bw = L.f2 * 1.35;
    c.beginPath(); c.rect(x - bw, y - L.f2 * 1.35, bw * 2, L.f2 * 1.3); c.fillStyle = 'rgba(6,18,16,.34)'; c.fill(); this._ink(col, 1.1);
    this._text(t, x, y - L.f2 * 0.65, L.f2, col, 'center');
    c.beginPath(); this._tri(x, y + 9, -Math.PI / 2, 5); c.fillStyle = col; c.fill();
    const mark = (pos, colr) => {                       // steering carets under the tape
      const b = wrap(Math.atan2(pos.x - p.pos.x, -(pos.z - p.pos.z)) - fin(p.heading)) * R2D, X = x + clamp(b, -span, span) * k;
      c.beginPath(); this._tri(X, y + 13, Math.abs(b) > span ? (b > 0 ? 0 : Math.PI) : -Math.PI / 2, 6); c.fillStyle = colr; c.fill(); this._ink(colr, 0.8);
    };
    const wp = sim.mission && sim.mission.waypoint; if (wp && wp.pos) mark(wp.pos, YELLOW);
    if (sim.target && sim.target.alive !== false && !(p.kind === 'cessna' || p.pos.y > 60000)) mark(sim.target.pos, sim.target.hostile === false ? YELLOW : RED);
  }

  // ---- targets ---------------------------------------------------------------------------------
  _edgeArrow(col, label, ring) {                        // arrow on an ellipse toward the last projected (off-screen) direction
    const c = this.ctx, L = this.L, x0 = this.w / 2, y0 = L.y0;
    let dx = this.vx, dy = -this.vy; const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
    const RX = Math.min(L.hx + L.f3 * 3.5 + 24, this.w * 0.45) * ring, RY = this.h * (L.port ? 0.2 : 0.33) * ring, x = x0 + dx * RX, y = y0 + dy * RY, a = Math.atan2(dy, dx);
    c.beginPath(); this._tri(x, y, a, 11 * L.u); c.fillStyle = col; c.fill(); this._ink(col, 1);
    if (label) this._text(label, clamp(x, 34, this.w - 34), y + (dy > 0.5 ? -1 : 1) * (11 * L.u + L.f1), L.f1, col, 'center');
  }

  /** Monster-truck mode: a big score, bouncing arrows over the trucks and nothing else to read. */
  _kids(sim, p, dt, touch) {
    const c = this.ctx, L = this.L, u = Math.max(0.8, L.u), t = this._time; let shown = 0, near = null, nd = 1e9;
    for (const o of sim.ground.items) {
      if (o.shot || !o.alive || o.state !== 'drive') continue; const d = o.pos.distanceTo(p.pos); if (d < nd) { nd = d; near = o; } if (d > 4200 || !this._pt(o.pos.x, o.pos.y + 14, o.pos.z) || !this._on(20)) continue; shown++;
      const x = this.sx, s = (d < 1600 ? 20 : 14) * u, y = this.sy - s * 1.5 - Math.abs(Math.sin(t * 5 + o.id)) * 12 * u; c.beginPath(); c.moveTo(x - s * 0.42, y - s); c.lineTo(x + s * 0.42, y - s); c.lineTo(x + s * 0.42, y - s * 0.1); c.lineTo(x + s, y - s * 0.1); c.lineTo(x, y + s); c.lineTo(x - s, y - s * 0.1); c.lineTo(x - s * 0.42, y - s * 0.1); c.closePath(); c.fillStyle = '#ffd21f'; c.fill(); c.lineWidth = 3; c.strokeStyle = '#7a2a00'; c.stroke();
    }
    if (!shown && near) { this._pt(near.pos.x, near.pos.y, near.pos.z); const a = this.vx >= 0 ? 1 : -1, x = this.w / 2 + a * this.w * 0.4, y = this.h * 0.42, s = (34 + Math.sin(t * 6) * 5) * u; c.beginPath(); c.moveTo(x + a * s, y); c.lineTo(x - a * s * 0.5, y - s); c.lineTo(x - a * s * 0.5, y + s); c.closePath(); c.fillStyle = '#ffd21f'; c.fill(); c.lineWidth = 4; c.strokeStyle = '#7a2a00'; c.stroke(); }
    const big = (s, x, y, f, al) => { this._font = ''; c.font = `800 ${f}px Saira, system-ui, sans-serif`; c.textAlign = al; c.lineJoin = 'round'; c.lineWidth = f * 0.16; c.strokeStyle = 'rgba(60,20,0,.85)'; c.strokeText(s, x, y); c.fillStyle = '#ffd21f'; c.fillText(s, x, y); };
    big(String(sim.ground.count), this.w / 2, (this.L.port ? 96 : 14) + 34 * u, 64 * u, 'center');
    const m = this._msg; if (m.t > 0) { m.t -= dt; const k = 1 + Math.max(0, m.t - 2.7) * 1.2; let f = 46 * u * k; const w = this.w * 0.9; c.font = `800 ${f}px Saira, system-ui, sans-serif`; f *= Math.min(1, w / Math.max(1, c.measureText(m.text).width)); c.globalAlpha = clamp(m.t * 2, 0, 1); big(m.text, this.w / 2, this.h * 0.27, f, 'center'); c.globalAlpha = 1; }
    if (!touch && sim.time < 12) big('Press SPACE to shoot a monster truck', this.w / 2, this.h - 46 * u, 26 * u, 'center');
  }

  _name(o, sim) { const m = sim.mission; if (o.ground || o.drone) return o.name.toUpperCase(); return o.hostile === false && (!m || PRE_ID[m.phase]) ? 'UNKNOWN' : o.name || (o.kind === 'bear' ? 'Tu-95' : 'BANDIT'); }

  _contacts(sim, p, nose, nx, ny) {
    const c = this.ctx, L = this.L, pl = sim.planes, T = sim.target; let tx = -999, ty = -999;
    if (T && T.alive !== false && this._pt(T.pos.x, T.pos.y, T.pos.z)) { tx = this.sx; ty = this.sy; }
    for (let i = 0; i < pl.length; i++) {
      const o = pl[i]; if (!o || o === p || o.alive === false) continue;
      const d = Math.hypot(o.pos.x - p.pos.x, o.pos.y - p.pos.y, o.pos.z - p.pos.z), foe = o.team !== p.team && !o.civil;
      const col = !foe || o.civil ? BLUE : o.hostile === false ? YELLOW : RED;
      const front = this._pt(o.pos.x, o.pos.y, o.pos.z), x = this.sx, y = this.sy, vis = front && this._on(14);
      if (o.wing && !foe) { this._wingman(p, o); continue; }
      if (o === sim.target) { this._target(sim, p, o, d, vis, x, y, col, nose, nx, ny); continue; }
      if (!vis) { if (foe && d < 6000 && o.hostile !== false) { c.globalAlpha = 0.55; this._edgeArrow(col, '', 1.06); c.globalAlpha = 1; } continue; }
      if (d > (foe ? 26000 : 9000)) continue;             // beyond that the waypoint cue stands for the group
      const s = clamp((o.kind === 'bear' ? 30 : 11) / d * this.focal, 6 * L.u, 34);
      c.globalAlpha = 0.85; c.beginPath(); c.moveTo(x - s, y - s * 0.55); c.lineTo(x, y - s - 5); c.lineTo(x + s, y - s * 0.55); this._ink(col, 1.4);
      if (Math.abs(x - tx) > 90 * L.u || Math.abs(y - ty) > 60 * L.u) this._text(this._range(d), x, y - s - 7 - L.f1 * 0.7, L.f1 * 0.92, col, 'center');
      c.globalAlpha = 1;
    }
    if (p.aimOk && WEAPONS[p.wpn] && this._pt(p.aim.x, p.aim.y, p.aim.z) && this._on(10)) { const r = 13 * L.u, x = this.sx, y = this.sy; c.beginPath(); c.arc(x, y, r, 0, 7); c.moveTo(x + 2, y); c.arc(x, y, 2, 0, 7); this._ink(GREEN, 1.8); this._text(this._range(p.pos.distanceTo(p.aim)), x + r + 5, y, L.f1, GREEN, 'left'); }
    // gun cross
    if (nose) {
      const r = 9 * L.u; c.beginPath(); c.moveTo(nx - r, ny); c.lineTo(nx - r * 0.35, ny); c.moveTo(nx + r * 0.35, ny); c.lineTo(nx + r, ny); c.moveTo(nx, ny - r); c.lineTo(nx, ny - r * 0.35); c.moveTo(nx, ny + r * 0.35); c.lineTo(nx, ny + r);
      this._ink(GREEN, 1.5);
    }
  }

  /** Co-op: the other player is always marked, on screen or off, at any distance. */
  _wingman(p, o) {
    if (!o || o.alive === false) return; const d = p.pos.distanceTo(o.pos), vis = this._pt(o.pos.x, o.pos.y, o.pos.z) && this._on(14), x = this.sx, y = this.sy;
    const c = this.ctx, L = this.L, nm = o.name.toUpperCase(); if (!vis) { this._edgeArrow(BLUE, nm + ' ' + this._range(d), 1.12); return; }
    const s = clamp(11 / d * this.focal, 9 * L.u, 60); c.beginPath(); c.moveTo(x - s * 0.5, y - s * 0.75); c.lineTo(x, y - s - 4); c.lineTo(x + s * 0.5, y - s * 0.75); this._ink(BLUE, 1.7);
    this._text(nm, x, y - s - 8 - L.f1 * 1.75, L.f1, BLUE, 'center', true); this._text(this._range(d), x, y - s - 7 - L.f1 * 0.65, L.f1 * 0.95, BLUE, 'center');
  }

  _target(sim, p, o, d, vis, x, y, col, nose, nx, ny) {
    const c = this.ctx, L = this.L, lock = clamp(fin(sim.lock), 0, 1), nm = this._name(o, sim);
    if (!vis) { this._edgeArrow(col, this._range(d), 1); return; }
    const s = clamp((o.kind === 'bear' ? 30 : 11) / d * this.focal, 13 * L.u, 58), k = s * 0.42;
    c.beginPath();                                      // corner box
    for (let i = 0; i < 4; i++) { const X = i & 1 ? 1 : -1, Y = i & 2 ? 1 : -1; c.moveTo(x + X * s, y + Y * (s - k)); c.lineTo(x + X * s, y + Y * s); c.lineTo(x + X * (s - k), y + Y * s); }
    this._ink(col, 1.7);
    const dx = (o.pos.x - p.pos.x) / d, dy = (o.pos.y - p.pos.y) / d, dz = (o.pos.z - p.pos.z) / d;
    const rvx = o.vel.x - p.vel.x, rvy = o.vel.y - p.vel.y, rvz = o.vel.z - p.vel.z, clo = -(rvx * dx + rvy * dy + rvz * dz) * (this.metric ? 3.6 : KT);
    const left = x > this.w * (L.port ? 0.54 : 0.62), gapT = s + 8 + (o.hostile !== false && p.missiles > 0 && lock > 0 ? 9 * L.u + (1 - lock) * 26 * L.u : 0), tx = left ? x - gapT : x + gapT, al = left ? 'right' : 'left';
    this._text(nm, tx, y - L.f1 * 1.3, L.f1, col, al); this._text(this._range(d), tx, y, L.f2, col, al);
    this._text((clo >= 0 ? '+' : '') + Math.round(clo / 5) * 5 + (this.metric ? ' km/h' : ' kt'), tx, y + L.f1 * 1.35, L.f1, col, al);
    if (o.health < 0.995) { const w = s * 2, yb = y + s + 7; c.beginPath(); c.moveTo(x - s, yb); c.lineTo(x - s + w, yb); c.lineWidth = 4; c.strokeStyle = DARK; c.stroke(); c.beginPath(); c.moveTo(x - s, yb); c.lineTo(x - s + w * clamp(o.health, 0, 1), yb); c.lineWidth = 2; c.strokeStyle = col; c.stroke(); }

    // missile seeker: a ring closes round the target with lock, then a solid diamond
    if (o.hostile !== false && p.missiles > 0 && lock > 0) {
      const R = s + 9 * L.u + (1 - lock) * 26 * L.u;
      if (lock < 1) { c.beginPath(); c.arc(x, y, R, -Math.PI / 2, -Math.PI / 2 + lock * 2 * Math.PI); this._ink(GREEN, 2); }
      else {
        const r = Math.max(8 * L.u, Math.min(s * 0.5, 14)); c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath();
        c.fillStyle = 'rgba(255,122,102,.85)'; c.fill(); this._ink('#fff1ea', 1.4);
        c.beginPath(); c.arc(x, y, s + 9 * L.u, 0, 7); this._ink(RED, 2);
        this._text('LOCK', x, y - s - 9 * L.u - L.f2 * 0.9, L.f2, RED, 'center');
      }
    }
    // gun lead: where to put the cross so that rounds fired now meet the target
    if (o.hostile !== false && p.ammo > 0 && d < 2400) {
      const rx = o.pos.x - p.pos.x, ry = o.pos.y - p.pos.y, rz = o.pos.z - p.pos.z, A = rvx * rvx + rvy * rvy + rvz * rvz - BULLET * BULLET, B = 2 * (rx * rvx + ry * rvy + rz * rvz), C = d * d, D = B * B - 4 * A * C;
      if (D > 0) {
        const t = (-B - Math.sqrt(D)) / (2 * A);         // A < 0, so this is the positive root
        if (t > 0 && this._pt(o.pos.x + rvx * t, o.pos.y + rvy * t, o.pos.z + rvz * t)) {
          const X = this.sx, Y = this.sy, r = 15 * L.u, hot = nose && d < 1100 && Math.hypot(X - nx, Y - ny) < 13 * L.u, pc = hot ? AMBER : GREEN;
          c.setLineDash([3, 4]); c.beginPath(); c.moveTo(x, y); c.lineTo(X, Y); c.lineWidth = 1; c.strokeStyle = pc; c.globalAlpha = 0.6; c.stroke(); c.setLineDash([]); c.globalAlpha = d > 1500 ? 0.55 : 1;
          c.beginPath(); c.arc(X, Y, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * clamp(d / 2400, 0.02, 1)); this._ink(pc, 2);
          c.beginPath(); c.arc(X, Y, 1.8, 0, 7); c.fillStyle = pc; c.fill(); this._ink(pc, 0.6); c.globalAlpha = 1;
          if (hot && !sim.coop?.holdFire) this._text('SHOOT', X, Y + r + L.f2, L.f2, AMBER, 'center');
        }
      }
    }
  }

  _traffic(sim, p) {
    const pl = sim.planes; if (!pl) return; const L = this.L;
    for (let i = 0; i < pl.length; i++) {
      const o = pl[i]; if (!o || o === p || o.alive === false) continue; const d = Math.hypot(o.pos.x - p.pos.x, o.pos.y - p.pos.y, o.pos.z - p.pos.z);
      if (d < 4000 && this._pt(o.pos.x, o.pos.y, o.pos.z) && this._on(10)) { const x = this.sx, y = this.sy; this.ctx.beginPath(); this._tri(x, y - 14, Math.PI / 2, 5); this._ink(BLUE, 1.2); this._text(this._range(d), x, y - 26, L.f1, BLUE, 'center'); }
    }
  }

  _threat(sim, p) {
    const inc = sim.incoming; if (!inc || !inc.length) return;
    const c = this.ctx, L = this.L, blink = (this._time * 6 % 1) < 0.62; let near = 1e9;
    for (let i = 0; i < inc.length; i++) {
      const m = inc[i]; if (!m || m.alive === false) continue;
      const d = Math.hypot(m.pos.x - p.pos.x, m.pos.y - p.pos.y, m.pos.z - p.pos.z); near = Math.min(near, d);
      const f = this._pt(m.pos.x, m.pos.y, m.pos.z);
      if (f && this._on(14)) { c.beginPath(); c.arc(this.sx, this.sy, 10 * L.u, 0, 7); this._ink(RED, 2); }
      // plan-view bearing arc round the centre: up = ahead, down = behind
      const b = Math.atan2(m.pos.x - p.pos.x, -(m.pos.z - p.pos.z)) - fin(p.heading) - Math.PI / 2, r = L.hy * 0.98, w = clamp(0.5 - d / 12000, 0.14, 0.5);
      c.beginPath(); c.arc(this.w / 2, L.y0, r, b - w, b + w); this._ink(RED, blink ? 5 : 2.5);
      c.beginPath(); this._tri(this.w / 2 + Math.cos(b) * (r + 11), L.y0 + Math.sin(b) * (r + 11), b + Math.PI, 7); c.fillStyle = RED; c.fill();
    }
    if (near < 1e8 && blink) this._text('MISSILE', this.w / 2, L.y0 - L.hy * 1.08, L.f3, RED, 'center');
  }

  // ---- navigation ------------------------------------------------------------------------------
  _waypoint(sim, p) {
    const wp = sim.mission && sim.mission.waypoint; if (!wp || !wp.pos || (sim.target && sim.target.hostile !== false && sim.mission.phase === 'engage')) return;
    const T = sim.target; if (T && T.alive !== false && Math.hypot(T.pos.x - wp.pos.x, T.pos.y - wp.pos.y, T.pos.z - wp.pos.z) < 2500) return;
    const c = this.ctx, L = this.L, d = Math.hypot(wp.pos.x - p.pos.x, wp.pos.y - p.pos.y, wp.pos.z - p.pos.z), f = this._pt(wp.pos.x, wp.pos.y, wp.pos.z);
    if (!f || !this._on(24)) { this._edgeArrow(YELLOW, this._range(d), 0.92); return; }
    const x = this.sx, y = this.sy, r = 7 * L.u;
    c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); this._ink(YELLOW, 1.7);
    this._text((wp.label ? String(wp.label).toUpperCase() + '  ' : '') + this._range(d), x, y + r + L.f1, L.f1, YELLOW, 'center');
  }

  _landmarks(list, p, sim, dt, ga) {
    if (!list || !list.length) return;
    const c = this.ctx, L = this.L, lab = this._lab, n = list.length, far = ga ? 45000 : 60000;
    if (this._vis.length !== n) this._vis = new Float32Array(n).fill(1);
    // occlusion: march one landmark per frame against the terrain
    const i0 = this._visI = (this._visI + 1) % n, g = list[i0], W = sim.world;
    if (W && W.heightAt) {
      const C = this._c; let clear = 1;
      for (let k = 1; k < 14; k++) { const t = k / 14, x = C[0] + (g.x - C[0]) * t, z = C[2] + (g.z - C[2]) * t; if (W.heightAt(x, z) > C[1] + (fin(g.y) + 40 - C[1]) * t + 25) { clear = 0; break; } }
      this._vis[i0] = clear;
    }
    let cnt = 0; for (let k = 0; k < MAXLAB; k++) lab[k].i = -1;
    for (let i = 0; i < n; i++) {
      if (!this._vis[i]) continue; const m = list[i], d = Math.hypot(m.x - p.pos.x, m.z - p.pos.z); if (d > far || d < 250) continue;
      if (cnt === MAXLAB && d >= lab[MAXLAB - 1].d) continue;
      if (!this._pt(m.x, fin(m.y), m.z) || !this._on(20)) continue;
      let k = cnt < MAXLAB ? cnt++ : MAXLAB - 1; const slot = lab[k];
      while (k > 0 && lab[k - 1].d > d) { lab[k] = lab[k - 1]; k--; }
      lab[k] = slot; slot.i = i; slot.d = d; slot.x = this.sx; slot.y = this.sy;
    }
    const px = Math.max(11, 11.5 * L.u);
    for (let k = 0; k < cnt; k++) {
      const s = lab[k], m = list[s.i]; this._setFont(px, true); s.w = c.measureText(m.name).width / 2 + 5;
      let y = s.y - 20 * L.u;
      for (let pass = 0; pass < 3; pass++) for (let j = 0; j < k; j++) { const o = lab[j]; if (Math.abs(o.x - s.x) < o.w + s.w && Math.abs(o.ty - y) < px * 2.2) y = o.ty - px * 2.3; }
      s.ty = y;
      s.x = clamp(s.x, s.w + 4, this.w - s.w - 4);
      if (y < L.tapeY + 22 || (L.touch && (y > this.h * (L.port ? 0.58 : 0.55) || s.x + s.w > this.w - (L.port ? 0 : 82)))) continue;    // not under the controls
      const side = Math.abs(s.x - L.cx); if (Math.abs(y - L.cy) < L.hy * 0.6 && side + s.w > L.hx - 8 && side - s.w < L.hx + L.f3 * 4) continue;       // nor over the readouts
      const core = Math.abs(s.x - L.cx) < L.hx * 1.25 && Math.abs(y - L.cy) < L.hy; if (core && !ga && (L.cockpit || (sim.target && sim.target.alive !== false))) continue; c.globalAlpha = clamp(1.05 - s.d / far, 0.25, 0.9) * (core ? 0.7 : 1);
      c.beginPath(); c.moveTo(s.x, s.y - 2); c.lineTo(s.x, y + px * 0.75); c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,.6)'; c.stroke();
      this._text(m.name, s.x, y - px * 0.55, px, WHITE, 'center', true); this._text(this._range(s.d), s.x, y + px * 0.45, px * 0.88, WHITE, 'center', true);
    }
    c.globalAlpha = 1;
  }

  _radar(sim, p, marks, ga, col, touch, dt) {
    const c = this.ctx, L = this.L, R = L.rr, x = L.rx, y = L.ry, h = fin(p.heading), sh = Math.sin(h), ch = Math.cos(h), pl = sim.planes || [];
    let near = ga ? 11000 : 5000; const wp = sim.mission && sim.mission.waypoint;
    if (!ga) { near = 1e9; for (let i = 0; i < pl.length; i++) { const o = pl[i]; if (o !== p && o.alive !== false && o.team !== p.team && !o.civil) near = Math.min(near, Math.hypot(o.pos.x - p.pos.x, o.pos.z - p.pos.z)); } if (near > 1e8) near = wp && wp.pos ? Math.hypot(wp.pos.x - p.pos.x, wp.pos.z - p.pos.z) : 11000; }
    let k = 0; while (k < 4 && RADAR_STEPS[k] < near * 1.12) k++;
    if (this._zoom === 1) k = Math.max(0, k - 1); else if (this._zoom === 2) k = Math.min(4, k + 1);
    this._rr += (RADAR_STEPS[k] - this._rr) * (1 - Math.exp(-dt * 4)); const sc = (R - 5) / this._rr;
    c.beginPath(); c.arc(x, y, R, 0, 7); c.fillStyle = L.cockpit ? 'rgba(4,14,16,.80)' : 'rgba(6,20,22,.40)'; c.fill(); this._ink(col, 1);
    c.globalAlpha = 0.3; c.beginPath(); c.arc(x, y, R / 2, 0, 7); c.moveTo(x, y); c.lineTo(x - R * 0.64, y - R * 0.77); c.moveTo(x, y); c.lineTo(x + R * 0.64, y - R * 0.77); c.lineWidth = 1; c.strokeStyle = col; c.stroke(); c.globalAlpha = 1;
    const put = (P) => { const dx = P.x - p.pos.x, dz = P.z - p.pos.z; let rx = (dx * ch + dz * sh) * sc, ry = (-dx * sh + dz * ch) * sc; const d = Math.hypot(rx, ry), o = d > R - 5; if (o) { rx *= (R - 5) / d; ry *= (R - 5) / d; } this.rx = x + rx; this.ry = y + ry; return !o; };
    if (marks) { c.fillStyle = 'rgba(244,250,247,.62)'; for (let i = 0; i < marks.length; i++) if (put(marks[i])) c.fillRect(this.rx - 1, this.ry - 1, 2, 2); }
    if (wp && wp.pos) { const o = put(wp.pos), X = this.rx, Y = this.ry; c.beginPath(); c.moveTo(X, Y - 4.5); c.lineTo(X + 4.5, Y); c.lineTo(X, Y + 4.5); c.lineTo(X - 4.5, Y); c.closePath(); c.lineWidth = 1.4; c.strokeStyle = YELLOW; c.globalAlpha = o ? 1 : 0.7; c.stroke(); c.globalAlpha = 1; }
    for (let i = 0; i < pl.length; i++) {
      const o = pl[i]; if (!o || o === p || o.alive === false) continue; const inn = put(o.pos), a = fin(o.heading) - h - Math.PI / 2, cl = o.team === p.team || o.civil ? BLUE : o.hostile === false ? YELLOW : RED;
      c.globalAlpha = inn ? 1 : 0.55; c.beginPath(); this._tri(this.rx, this.ry, a, o.kind === 'bear' ? 6.5 : 5); c.fillStyle = cl; c.fill();
      if (o === sim.target) { c.beginPath(); c.arc(this.rx, this.ry, 7.5, 0, 7); c.lineWidth = 1.2; c.strokeStyle = cl; c.stroke(); }
    }
    c.globalAlpha = 1;
    if (sim.incoming) for (let i = 0; i < sim.incoming.length; i++) { const m = sim.incoming[i]; if (!m || m.alive === false) continue; put(m.pos); c.beginPath(); c.arc(this.rx, this.ry, 2.6, 0, 7); c.fillStyle = (this._time * 6 % 1) < 0.6 ? '#fff' : RED; c.fill(); }
    c.beginPath(); c.moveTo(x, y - 6); c.lineTo(x + 4, y + 4); c.lineTo(x, y + 2); c.lineTo(x - 4, y + 4); c.closePath(); c.fillStyle = col; c.fill();
    put({ x: p.pos.x, z: p.pos.z - 1e7 }); this._text('N', this.rx, this.ry, Math.max(11, L.f1 * 0.9), col, 'center');
    const lb = this.metric ? Math.round(RADAR_STEPS[k] / 1000) + ' km' : Math.round(RADAR_STEPS[k] / NM * 2) / 2 + ' nm';
    this._text(lb, touch ? x : x + R * 0.98, touch ? y + R + 9 : y + R * 0.94, Math.max(11, L.f1 * 0.85), col, touch ? 'center' : 'left');
  }

  /** 1 v 1: score, own first, and what goes under it. */
  _duel(d) { return [d.mine + ' : ' + d.theirs, d.holdFire ? 'HOLD FIRE' : 'FIRST TO ' + GOAL, d.holdFire ? AMBER : null]; }

  _status(sim, p, ga, touch, col, input) {
    const c = this.ctx, L = this.L, S = this.safe, hp = clamp(fin(p.health, 1), 0, 1), hc = hp > 0.6 ? col : hp > 0.3 ? AMBER : RED;
    if (!touch) {                                        // desktop: stores bottom right, score top right
      const x = this.w - S.r - 24; let y = this.h - S.b - 28; const lh = L.f2 * 1.55, bw = 96 * L.u;
      if (!ga) {
        const row = (n, v, cl) => { this._text(n, x - 62 * L.u, y, L.f1, cl, 'right'); this._text(v, x, y, L.f3, cl, 'right'); y -= lh; };
        const sm = L.f1 * 1.55, W = 218 * L.u, H = lh * 2 + (p.stores ? sm * (sim.coop ? sim.coop.arms.length : ORDER.length) + L.f1 * 4 : lh) + L.f1 * 3.4;
        if (L.cockpit) this._plate(x - W + 12, y - H + lh * 0.8, W, H, 7);
        row('FLARES', String(fin(p.flares)), p.flares > 0 ? col : AMBER); row('GUN', String(Math.round(fin(p.ammo))), p.ammo > 60 ? col : AMBER);
        if (p.stores) {                                  // every weapon carried, the selected one boxed, and which buttons work them
          y -= L.f1 * 0.2; for (let i = ORDER.length - 1; i >= 0; i--) {
            const k = ORDER[i]; if (sim.coop && !sim.coop.arms.includes(k)) continue; const on = k === p.wpn, n = fin(p.stores[k]), cl = !n ? AMBER : on ? (sim.lock >= 1 ? RED : col) : WHITE;
            if (on) { c.beginPath(); c.rect(x - W + 24, y - sm / 2, W - 18, sm); c.fillStyle = 'rgba(61,255,120,.16)'; c.fill(); this._ink(cl, 1.2); }
            c.globalAlpha = on ? 1 : 0.72; this._text(WEAPONS[k].name.toUpperCase(), x - 38 * L.u, y, L.f1, cl, 'right'); this._text(String(n), x, y, on ? L.f2 * 1.1 : L.f1, cl, 'right'); c.globalAlpha = 1; y -= sm;
          }
          const [f, s] = input && input.weaponKeys || ['M', 'Z']; y -= L.f1 * 0.25; this._text(`${f} fire   ${s} next`, x, y, L.f1 * 0.95, WHITE, 'right', true); y -= L.f1 * 1.9;
        } else row('MISSILES', String(fin(p.missiles)), p.missiles > 0 ? (sim.lock >= 1 ? RED : col) : AMBER);
      }
      if (!ga || hp < 0.995) {
        c.beginPath(); c.moveTo(x - bw, y + 2); c.lineTo(x, y + 2); c.lineWidth = 6; c.strokeStyle = DARK; c.stroke();
        if (hp > 0) { c.beginPath(); c.moveTo(x - bw, y + 2); c.lineTo(x - bw + bw * hp, y + 2); c.lineWidth = 3; c.strokeStyle = hc; c.stroke(); }
        this._text(hp > 0.995 ? 'HULL' : 'HULL ' + Math.ceil(hp * 100) + '%', x, y - L.f1, L.f1, hc, 'right');
      }
      if (sim.mode === 'dogfight' || sim.coop && sim.coop.foes) { this._text(String(fin(sim.score)), x, S.t + 30, L.f3 * 1.15, col, 'right'); this._text('WAVE ' + fin(sim.wave), x, S.t + 30 + L.f3 * 1.2, L.f1, col, 'right'); }
      if (sim.coop?.duel) { const d = this._duel(sim.coop); this._text(d[0], x, S.t + 30, L.f3 * 1.15, col, 'right'); this._text(d[1], x, S.t + 30 + L.f3 * 1.2, L.f1, d[2] || col, 'right'); }
      return;
    }
    const x = L.rx + L.rr + 10; let y = S.t + 22;       // touch: beside the radar (portrait: below it)
    let X = x; if (L.port) { X = L.rx - L.rr; y = L.ry + L.rr + 28; }
    if (sim.mode === 'dogfight' || sim.coop && sim.coop.foes) { this._text('WAVE ' + fin(sim.wave), X, y, L.f1, col); y += L.f1 * 1.5; this._text(String(fin(sim.score)), X, y, L.f3, col); y += L.f3 * 1.3; }
    if (sim.coop?.duel) { const d = this._duel(sim.coop); this._text(d[1], X, y, L.f1, d[2] || col); y += L.f1 * 1.5; this._text(d[0], X, y, L.f3, col); y += L.f3 * 1.3; }
    if (hp < 0.995) this._text('HULL ' + Math.ceil(hp * 100) + '%', X, y, L.f1, hc);
  }

  _cues(sim, p, ga) {
    const L = this.L, cx = this.w / 2, y0 = L.y0 + L.hy * 0.5, fast = (this._time * 4 % 1) < 0.65; let y = y0;
    const vy = fin(p.vel.y), agl = fin(p.agl, 9e9), W = sim.world; let pull = false;
    if (!p.onGround && p.gear < 0.5 || ga && !p.onGround) {
      if (vy < -3 && agl / -vy < (ga ? 3 : 4.5) && (!ga || vy < -6)) pull = true;
      else if (W && W.heightAt && p.speed > 60) { const t = 4, X = p.pos.x + p.vel.x * t, Z = p.pos.z + p.vel.z * t; if (W.heightAt(X, Z) > p.pos.y + vy * t + 5) pull = true; }
      if (p.float) pull = false; if (pull && p.P && p.P.diver && !(sim.real && p.speed > 56) && W.isWater && W.isWater(p.pos.x + p.vel.x * 2.5, p.pos.z + p.vel.z * 2.5)) pull = false;   // the Puffin is allowed to
    }
    this.pull = pull; if (pull && fast) this._text('PULL UP', cx, y, L.f3 * 1.2, RED, 'center'); if (pull) y += L.f3 * 1.4;
    if (p.stall > 0.5 && !p.onGround) { if (fast) this._text('STALL', cx, y, L.f3 * 1.1, AMBER, 'center'); y += L.f3 * 1.3; }
    if (!ga && (p.g > 8.6 || p.g < -3.2)) this._text('OVER-G', cx, y, L.f3, AMBER, 'center');
  }

  _wrap(text, maxW, px, out) {
    this._setFont(px, true); out.length = 0; let line = '', W = 0; const c = this.ctx;
    for (const w of text.split(/\s+/)) { const t = line ? line + ' ' + w : w; if (line && c.measureText(t).width > maxW) { out.push(line); line = w; } else line = t; }
    if (line) out.push(line); for (let i = 0; i < out.length; i++) W = Math.max(W, c.measureText(out[i]).width); return W;
  }

  _comms(sim, dt) {
    const c = this.ctx, L = this.L, S = this.safe, touch = L.touch, pit = L.cockpit && !L.port, aside = pit && touch, cx = this.w * (aside ? 0.27 : 0.5), px = Math.max(13, 15 * L.u), lh = px * 1.35;
    const m = this._msg; let y = pit ? S.t + 24 : L.tapeY + 34 * Math.max(0.85, L.u);
    if (touch && L.port) y = Math.max(y, L.ry + L.rr + 34, this._tip && this._space ? this._space.bottom + L.f2 + 8 : 0, p_(sim) ? L.ry + L.rr + 118 : 0);
    // objective
    const ob = (sim.mission && !sim.mission.result && sim.mission.objective) || this._tip || '', O = this._obj;
    if (O.text !== ob) { O.text = ob; O.t = 0; O.w = ob ? this._wrap(ob, touch ? (L.port ? this.w * 0.6 : this.w * (aside ? 0.24 : 0.36)) : this._tip ? Math.min(560, this.w - 2 * (214 * L.u + 50)) : 560, L.f2, O.lines) : 0; }
    O.t += dt;
    if (ob) {
      const k = clamp(O.t / 0.35, 0, 1), hot = O.t < 5; c.globalAlpha = k * (hot ? 1 : 0.82);
      const mg = sim.mission ? sim.mission.margin : undefined, far = mg >= 0 ? 'Bombers ' + this._range(mg) + ' from the city limit' : ''; let W = O.w; if (far) { this._setFont(L.f1, true); W = Math.max(W, c.measureText(far).width); }
      this._plate(cx - W / 2 - 11, y - L.f2, W + 22, (O.lines.length + (far ? 1 : 0)) * L.f2 * 1.3 + L.f2 * 0.7, 6);
      for (let i = 0; i < O.lines.length; i++) { this._text(O.lines[i], cx, y, L.f2, hot ? AMBER : WHITE, 'center', true); y += L.f2 * 1.3; }
      if (far) { this._text(far, cx, y, L.f1, mg < 6000 ? RED : WHITE, 'center', true); y += L.f2 * 1.3; }
      c.globalAlpha = 1; y += 4;
    }
    // radio subtitles: bottom centre on desktop, under the objective on touch where thumbs own the bottom
    const maxW = touch ? (L.port ? this.w * 0.84 : this.w * (aside ? 0.24 : 0.42)) : Math.min(this.w * 0.46, 620); let by = this.h - S.b - 30;
    if (touch && L.port) y = Math.max(y, S.t + 178);     // clear of the button column
    for (let i = 0; i < 2; i++) {
      const r = this._radio[i]; if (r.t <= 0) continue; r.t -= dt; if ((touch && !L.port || pit) && i === 1) continue;
      if (!r.lines.length) r.w = Math.max(this._wrap(r.text, maxW, px, r.lines), 60);
      const n = r.lines.length, H = n * lh + px * 1.15 + 10, a = clamp(r.t / 0.4, 0, 1) * (i ? 0.6 : 1), W = r.w + 24, top = touch || pit ? y : by - H;
      c.globalAlpha = a; this._plate(cx - W / 2, top, W, H, 7);
      this._text(r.from.toUpperCase(), cx, top + 5 + px * 0.55, Math.max(11, px * 0.78), /viper/i.test(r.from) ? BLUE : GREEN, 'center', true);
      for (let j = 0; j < n; j++) this._text(r.lines[j], cx, top + px * 1.15 + 5 + lh * (j + 0.5), px, WHITE, 'center', true);
      c.globalAlpha = 1; if (touch || pit) y = top + H + 5; else by = top - 6;
    }
    // transient message
    if (m.t > 0) {
      m.t -= dt; c.globalAlpha = clamp(m.t / 0.5, 0, 1); const my = L.y0 + L.hy * (L.cockpit ? 1.3 : 1.08);
      this._text(m.text, cx, my, L.f2 * 1.15, WHITE, 'center', true); c.globalAlpha = 1;
    }
  }

  _hitMarks(dt, x, y) {
    if (this._hit > 0) this._hit -= dt; if (this._killT > 0) this._killT -= dt;
    const k = this._killT > 0; if (!k && !(this._hit > 0)) return;
    const c = this.ctx, a = (k ? 11 : 8) * this.L.u, b = (k ? 24 : 15) * this.L.u; c.globalAlpha = k ? clamp(this._killT * 2, 0, 1) : 1; c.beginPath();
    for (let i = 0; i < 4; i++) { const X = i & 1 ? 1 : -1, Y = i & 2 ? 1 : -1; c.moveTo(x + X * a, y + Y * a); c.lineTo(x + X * b, y + Y * b); }
    this._ink(k ? RED : '#fff', 2.4); c.globalAlpha = 1;
  }

  _stick(ms) {
    const c = this.ctx, x0 = this.w / 2, y0 = this.h / 2, R = ms.radius || Math.min(this.w, this.h) * 0.36, x = x0 + ms.x * R, y = y0 + ms.y * R;
    c.globalAlpha = 0.6; c.beginPath(); c.arc(x, y, 7, 0, 7); c.moveTo(x + 2, y); c.arc(x, y, 2, 0, 7); this._ink(WHITE, 1.3);
    c.globalAlpha = 0.22; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x, y); c.lineWidth = 1; c.strokeStyle = WHITE; c.stroke(); c.globalAlpha = 1;
  }
}

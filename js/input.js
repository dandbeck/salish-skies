// Unified flight input: keyboard, mouse, multi-touch and gamepad -> one `controls` object.
// Hold flags: fire, brake, boost. Edge flags (sim sets back to false): missile, flare, cycleTarget, gear, flaps.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const AB_DETENT = 0.9;

const KEYMAP = {
  KeyW: 'down', ArrowUp: 'down', KeyS: 'up', ArrowDown: 'up',       // stick forward / stick back
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyQ: 'yawL', KeyE: 'yawR',
  ShiftLeft: 'thrUp', ShiftRight: 'thrUp', KeyR: 'thrUp', Equal: 'thrUp',
  ControlLeft: 'thrDn', ControlRight: 'thrDn', KeyF: 'thrDn', Minus: 'thrDn',
  Space: 'fire', KeyB: 'brake',
};
const EDGEMAP = {
  KeyM: 'missile', Enter: 'missile', NumpadEnter: 'missile', KeyX: 'flare',
  KeyT: 'cycleTarget', Tab: 'cycleTarget', KeyG: 'gear', KeyV: 'flaps', KeyZ: 'weapon', Period: 'faster', Comma: 'slower',
  Digit1: 1, Digit2: 2, Digit3: 3, Digit4: 4, Digit5: 5,
};
// In a space battle some keys change hands: no gear or flaps to work out there, but a boost, sideways thrusters and power to share out.
const BATTLE_ACT = { Tab: 'burn', KeyB: 'slide', KeyR: null }, BATTLE_EDGE = { Backspace: 'stop', KeyR: 'match', KeyJ: 'leave' };
const UIMAP = { KeyC: 'camera', KeyH: 'hud', KeyN: 'mute', KeyP: 'pause', Escape: 'pause', KeyL: 'map' };
const WEAPONS = { missile: 1, flare: 1, cycleTarget: 1, weapon: 1 };

const svg = (d, extra = '') => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/>${extra}</svg>`;
const TRUCK = svg('M2 11l2-4h7l2.500 4H21l1 2v2H2zM11 7v4', '<circle cx="7" cy="17" r="3.4"/><circle cx="17" cy="17" r="3.4"/>');
const SONAR = svg('M7 12a5 5 0 0 1 5-5M3.500 12A8.500 8.500 0 0 1 12 3.500M17 12a5 5 0 0 1-5 5M20.500 12a8.500 8.500 0 0 1-8.500 8.500', '<circle cx="12" cy="12" r="1.8" fill="currentColor"/>');
const SMOKE = svg('M3 17c2-3 4 1 6-1s-1-5 2-6 3 2 5 0 0-5 4-5M8 20c3-2 5 0 7-2s1-4 5-5');
const BOOST = svg('M12 2c4 4 5 8 5 12l-2.500 3h-5L7 14c0-4 1-8 5-12zM10 20l2 2 2-2');
const ICON = {
  weapon: svg('M4 9h13l-3-3M20 15H7l3 3'),
  fire: svg('M12 2v6M12 16v6M2 12h6M16 12h6', '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'),
  missile: svg('M20 4c-4 0-6.5 1.5-8.5 3.5L6 13l5 5 5.5-5.5C18.5 10.500 20 8 20 4zM8 11l-4 1 2 2M13 16l-1 4-2-2M7 17l-3 3'),
  flare: svg('M12 3v17M12 9l-5 9M12 9l5 9M12 9l-9 4M12 9l9 4'),
  cycleTarget: svg('M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 9v6M9 12h6'),
  brake: svg('M4 6h16M4 10h16M12 13v7M8.5 16.5L12 20l3.5-3.5'),
  flaps: svg('M3 9c5-2.5 9-2 12 0l1 2c-4 1-9 1-13-2zM16.5 12l4 5'),
  gear: svg('M12 3v9M8 3h8', '<circle cx="12" cy="16.500" r="4"/>'),
  camera: svg('M3 8h4l2-3h6l2 3h4v11H3z', '<circle cx="12" cy="13" r="3.5"/>'),
  pause: svg('M8.500 5v14M15.500 5v14'),
  time: svg('M4 6l8 6-8 6zM12 6l8 6-8 6z'),
};

const CSS = `
.fi{position:absolute;inset:0;z-index:10;display:none;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;
 color:#effaf3;font:600 10px/1 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;letter-spacing:.04em;
 --r:calc(12px + env(safe-area-inset-right,0px));--b:calc(14px + env(safe-area-inset-bottom,0px));--t:calc(10px + env(safe-area-inset-top,0px))}
.fi.on{display:block}
.fi *{touch-action:none;box-sizing:border-box}
.fi-b{position:absolute;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:2px;width:52px;height:52px;border-radius:50%;
 background:rgba(12,22,30,.30);border:1px solid rgba(236,250,242,.38);box-shadow:0 1px 6px rgba(0,0,0,.18);text-shadow:0 1px 2px rgba(0,0,0,.5);
 right:calc(var(--r) + var(--x));bottom:calc(var(--b) + var(--y))}
.fi-b svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;pointer-events:none;filter:drop-shadow(0 1px 1px rgba(0,0,0,.4))}
.fi-b span{pointer-events:none;font-variant-numeric:tabular-nums}
.fi-b.dn{background:rgba(210,255,225,.34);border-color:#eafff1}
.fi-b.off{opacity:.4}
.fi-b.lk{border-color:#ffd27a;color:#ffe2a6;box-shadow:0 0 0 2px rgba(255,200,96,.45)}
.fi-fire{--x:64px;--y:0px;width:86px;height:86px;background:rgba(60,20,14,.28);border-color:rgba(255,214,200,.55)}
.fi-fire svg{width:34px;height:34px}
.fi-missile{--x:76px;--y:96px;width:62px;height:62px}
.fi-missile svg{width:25px;height:25px}
.fi-flare{--x:160px;--y:0px}
.fi-cycleTarget{--x:150px;--y:62px}
.fi-brake{--x:222px;--y:0px}
.fi-weapon{--x:146px;--y:122px;width:60px;height:48px;border-radius:14px}.fi-weapon svg{width:16px;height:16px}.fi-weapon span{font-size:13px;font-weight:700}
.fi.kids .fi-w:not(.fi-fire),.fi.kids .fi-brake,.fi.kids .fi-gear,.fi.kids .fi-thr{display:none}
.fi.kids .fi-fire{--x:0px;width:128px;height:128px;background:rgba(232,68,42,.55);border-color:#ffe2a6}.fi.kids .fi-fire svg{width:72px;height:72px}.fi.kids .fi-fire span{display:none}
.fi-flaps{--x:64px;--y:0px;width:64px;height:64px}
.fi.ga .fi-w{display:none}
.fi:not(.ga) .fi-flaps{display:none}
.fi.ga .fi-brake{--x:140px;--y:0px;width:58px;height:58px}
.fi-top{top:var(--t);bottom:auto;width:48px;height:48px;border-radius:14px}
.fi-pause{--x:0px}.fi-camera{--x:56px}.fi-gear{--x:112px}.fi-time{--x:168px}.fi-time svg{width:17px;height:17px}.fi-time span{font-size:12px}
.fi.kids .fi-time{display:none}
.fi.ga.smk .fi-fire{display:flex;--x:140px;--y:66px;width:64px;height:64px;background:rgba(12,22,30,.30);border-color:rgba(236,250,242,.38)}
.fi.rv .fi-w:not(.fi-weapon):not(.fi-fire){display:none}.fi.rv .fi-weapon{--x:68px;--y:98px;width:78px;height:58px}.fi.rv .fi-brake{--x:162px;--y:0px}
.fi.bt .fi-w,.fi.bt .fi-brake{display:flex}.fi.bt .fi-flaps,.fi.bt .fi-thr u,.fi.bt .fi-thr em{display:none}.fi.bt .fi-weapon span{font-size:12px}
.fi-thr{position:absolute;right:calc(var(--r) - 6px);bottom:var(--b);width:58px;height:min(52vh,236px)}
.fi-thr i{position:absolute;left:18px;right:18px;top:0;bottom:0;border-radius:11px;background:rgba(12,22,30,.32);border:1px solid rgba(236,250,242,.38);overflow:hidden;pointer-events:none}
.fi-thr i b{position:absolute;left:0;right:0;bottom:0;height:100%;transform-origin:50% 100%;background:linear-gradient(0deg,rgba(200,255,218,.30),rgba(200,255,218,.55))}
.fi-thr.ab i b{background:linear-gradient(0deg,rgba(255,190,110,.35),rgba(255,150,70,.8))}
.fi-thr u{position:absolute;left:12px;right:12px;height:1px;bottom:90%;background:#ffd08a;pointer-events:none}
.fi-thr em{position:absolute;left:-6px;bottom:calc(90% + 3px);font-style:normal;font-size:11px;color:#ffd9a0;text-shadow:0 1px 2px rgba(0,0,0,.7);pointer-events:none}
.fi.ga .fi-thr u,.fi.ga .fi-thr em{display:none}
.fi-thr s{position:absolute;left:6px;right:6px;height:22px;top:-11px;border-radius:8px;background:rgba(232,250,239,.9);box-shadow:0 1px 5px rgba(0,0,0,.4);pointer-events:none;text-decoration:none;color:#13231b;font-size:11px;line-height:22px;text-align:center;letter-spacing:0;font-variant-numeric:tabular-nums}
.fi-st{position:absolute;left:0;top:0;width:132px;height:132px;margin:-66px 0 0 -66px;border-radius:50%;border:1px solid rgba(236,250,242,.4);background:radial-gradient(circle,rgba(12,22,30,.10) 30%,rgba(12,22,30,.30));pointer-events:none;opacity:.42}
.fi-st.on{opacity:1}
.fi-st:before,.fi-st:after{content:"";position:absolute;background:rgba(236,250,242,.2)}
.fi-st:before{left:50%;top:12px;bottom:12px;width:1px}.fi-st:after{top:50%;left:12px;right:12px;height:1px}
.fi-st b{position:absolute;z-index:1;left:50%;top:50%;width:54px;height:54px;margin:-27px 0 0 -27px;border-radius:50%;background:rgba(228,248,236,.34);border:1px solid rgba(240,255,246,.75);box-shadow:0 2px 8px rgba(0,0,0,.25)}
@media (orientation:portrait){
 .fi-fire{--x:62px}
 .fi-missile{--x:72px;--y:98px}
 .fi-flare{--x:78px;--y:172px}
 .fi-cycleTarget{--x:78px;--y:234px}
 .fi-weapon{--x:78px;--y:296px}
 .fi-brake{--x:-3px;--y:256px}
 .fi.ga .fi-brake{--x:67px;--y:78px}
 .fi-thr{height:236px}
 .fi-camera{--x:0px;top:calc(var(--t) + 56px)}.fi-gear{--x:0px;top:calc(var(--t) + 112px)}.fi-time{--x:0px;top:calc(var(--t) + 168px)}
 .fi.ga.smk .fi-fire{--x:62px;--y:146px}.fi.rv .fi-brake{--x:78px;--y:168px}
}
@media (orientation:landscape) and (max-height:350px){
 .fi-fire{width:74px;height:74px}.fi-missile{--y:82px;--x:72px;width:54px;height:54px}.fi-flare{--x:146px}.fi-cycleTarget{--x:136px;--y:60px}.fi-brake{--x:206px}.fi-weapon{--x:136px;--y:114px;height:42px}.fi.rv .fi-weapon{--y:84px;height:52px}
}`;

const STICK_R = 60;
const LOOK_RATE = 0.0045;                 // rad per pixel
const LOOK_YAW = 2.4, LOOK_UP = 1.25, LOOK_DN = -0.75;

function curve(v, dead = 0.06, expo = 0.45) {
  const s = v < 0 ? -1 : 1, a = clamp((Math.abs(v) - dead) / (1 - dead), 0, 1);
  return s * (a * (1 - expo) + a * a * a * expo);
}

export class Input {
  /** @param rootEl positioned element containing the game canvas. @param opts {settings, aircraft, visible} */
  constructor(rootEl, opts = {}) {
    this.root = rootEl;
    this.settings = Object.assign({ invertPitch: false, mouse: false, sensitivity: 1 }, opts.settings);
    this.controls = {
      pitch: 0, roll: 0, yaw: 0, throttle: 0, boost: false, fire: false, brake: false,
      missile: false, flare: false, cycleTarget: false, gear: false, flaps: false, time: 0, weapon: 0,   // weapon: 1..5 or 'next'
      burn: false, sx: 0, sy: 0, stop: false, match: false, leave: false, power: 0, answer: 0,   // space battle: boost, sideways and up thrusters (-1..1), edges, and yes (1) or no (-1) to a contact
    };
    /** Smoothed head look, radians: yaw + = right, pitch + = up. Follows drags, springs to 0 on release. */
    this.look = { yaw: 0, pitch: 0, active: false };
    this._lookT = { yaw: 0, pitch: 0 };
    /** Mouse-stick reticle for the HUD; x,y in -1..1 of `radius` px */
    this.mouseStick = { active: false, x: 0, y: 0, radius: 0 };
    this.kind = 'jet';
    this.visible = opts.visible !== false;
    this._cbs = {};
    this._keys = Object.create(null);         // code -> action
    this._act = { up: 0, down: 0, left: 0, right: 0, yawL: 0, yawR: 0, thrUp: 0, thrDn: 0, fire: 0, brake: 0, burn: 0, slide: 0 }; this.battle = false; this.ask = false;
    this._kb = { p: 0, r: 0, y: 0 };
    this._ptr = new Map();                    // pointerId -> {type,...}
    this._stick = { on: false, bx: 0, by: 0, x: 0, y: 0, sx: 0, sy: 0 };
    this._tFire = 0; this._tBrake = 0;
    this._mFire = false; this._mx = 0; this._my = 0; this._mMoved = false; this._drag = null;
    this._padPrev = []; this._padSeen = false; this._padTimer = 0; this._padLook = false;
    this._pad = { p: 0, r: 0, y: 0, thr: 0, fire: false, brake: false, sx: 0, sy: 0 };
    this._detent = 0; this._player = null; this._shown = {};
    let coarse = false;
    try { coarse = matchMedia('(pointer: coarse)').matches; } catch (e) { /* ignore */ }
    this.isTouch = coarse;
    this._buildDom();
    this._listen();
    this.setAircraft(opts.aircraft || 'jet');
    this._syncShown();
  }

  on(type, cb) { (this._cbs[type] || (this._cbs[type] = [])).push(cb); return this; }
  _emit(type, a, b) { const l = this._cbs[type]; if (l) for (let i = 0; i < l.length; i++) l[i](a, b); }

  /** Kids' mode: one big truck button and the stick. */
  setKids(b) { this.kids = !!b; this.layer.classList.toggle('kids', this.kids); this._fireIcon(); }
  _fireIcon() { this._btn.fire.querySelector('svg').outerHTML = this.kids ? TRUCK : this.sonar ? SONAR : this.smoke ? SMOKE : ICON.fire; }

  /** In and out of a space battle. Other buttons on a phone, other meanings for a few keys. */
  setBattle(b) {
    b = !!b; if (b === this.battle) return; const t = this.controls.throttle; this.releaseAll(); this.controls.throttle = t; this.battle = b;
    this.layer.classList.toggle('rv', this.auto && !b); this.layer.classList.toggle('bt', b); this._btn.brake.querySelector('svg').outerHTML = b ? BOOST : ICON.brake; this._btn.fire.lastChild.textContent = b ? '' : this.laser ? 'LASER' : '';
    this._btn.weapon.lastChild.textContent = this.auto ? 'AUTO' : ''; this._btn.time.lastChild.textContent = b ? 'PWR' : '×1'; for (const e of ['missile', 'flare', 'fire', 'weapon', 'time']) this._btn[e].classList.remove('off', 'lk'); this._shown = {}; if (this._rect) this._measure();
    for (const [e, on, off] of [['brake', 'Boost', 'Brake'], ['gear', 'Next gun', 'Landing gear'], ['time', 'Reactor power', 'Speed up time'], ['flare', 'Decoys', 'Flares']]) this._btn[e].setAttribute('aria-label', b ? on : off);
  }
  setAircraft(kind) {
    this.setBattle(false);
    this.kind = kind || 'jet';
    this.armed = !['cessna', 'tutor', 'raven', 'puffin'].includes(this.kind);
    this.burner = !['cessna', 'tutor', 'puffin'].includes(this.kind); this.auto = this.laser = this.kind === 'raven'; this.sonar = this.kind === 'puffin'; this.smoke = this.kind === 'tutor' || this.sonar;
    for (const [c, on] of [['ga', !this.burner], ['smk', this.smoke], ['rv', this.auto]]) this.layer.classList.toggle(c, on);
    this._fireIcon(); this._shown.wpn = ''; this._shown.las = this._shown.fire = undefined; this._btn.fire.classList.remove('off'); this._btn.weapon.lastChild.textContent = this.auto ? 'AUTO' : ''; this._btn.fire.lastChild.textContent = this.sonar ? 'SONAR' : this.smoke ? 'SMOKE' : this.laser ? 'LASER' : '';
    this.releaseAll();
  }

  /** Call with true while flying, false for menus and pause. Touch controls appear only on touch devices. */
  setVisible(b) {
    b = !!b;
    if (b !== this.visible) { this.visible = b; this.releaseAll(); }
    this._syncShown();
  }

  setThrottle(v) { this.controls.throttle = clamp(+v || 0, 0, 1); }

  releaseAll() {
    for (const k in this._keys) delete this._keys[k];
    for (const k in this._act) this._act[k] = 0;
    const ids = [...this._ptr.keys()];
    for (const p of this._ptr.values()) if (p.el) p.el.classList.remove('dn');
    this._ptr.clear();
    for (const id of ids) this._uncapture(id);
    this._tFire = this._tBrake = 0; this._mFire = false;
    if (this._drag) { this._drag = null; this._emit('lookend'); }
    this.look.active = false; this._lookT.yaw = this._lookT.pitch = 0;
    this._kb.p = this._kb.r = this._kb.y = 0;
    const s = this._stick; s.on = false; s.x = s.y = s.sx = s.sy = 0;
    this._mMoved = false; this.mouseStick.x = this.mouseStick.y = 0;
    const c = this.controls;
    c.pitch = c.roll = c.yaw = 0;
    c.fire = c.brake = c.missile = c.flare = c.cycleTarget = c.gear = c.flaps = false; c.weapon = c.time = 0; c.burn = c.stop = c.match = c.leave = false; c.sx = c.sy = c.power = c.answer = 0;
    this._placeStick();
  }

  dispose() {
    this.releaseAll();
    this._abort.abort();
    this.layer.remove();
  }

  // ---- DOM -------------------------------------------------------------------------------------
  _buildDom() {
    if (!document.getElementById('fi-style')) {
      const st = document.createElement('style'); st.id = 'fi-style'; st.textContent = CSS; document.head.appendChild(st);
    }
    const L = this.layer = document.createElement('div');
    L.className = 'fi';
    const btn = (id, label, cls = '') => {
      const e = document.createElement('div');
      e.className = `fi-b fi-${id} ${cls}`; e.dataset.b = id;
      e.setAttribute('role', 'button'); e.setAttribute('aria-label', label);
      e.innerHTML = ICON[id] + (cls.includes('cnt') ? '<span></span>' : '');
      L.appendChild(e); return e;
    };
    this._st = document.createElement('div'); this._st.className = 'fi-st'; this._st.innerHTML = '<b></b>'; L.appendChild(this._st);
    this._knob = this._st.firstChild;
    this._btn = {
      flare: btn('flare', 'Flares', 'fi-w cnt'), cycleTarget: btn('cycleTarget', 'Next target', 'fi-w'),
      brake: btn('brake', 'Brake'), missile: btn('missile', 'Fire missile', 'fi-w cnt'), fire: btn('fire', 'Guns', 'fi-w cnt'),
      weapon: btn('weapon', 'Switch weapon', 'fi-w cnt'),
      flaps: btn('flaps', 'Flaps', 'cnt'), gear: btn('gear', 'Landing gear', 'fi-top'), time: btn('time', 'Speed up time', 'fi-top cnt'),
      camera: btn('camera', 'Change camera', 'fi-top'), pause: btn('pause', 'Pause', 'fi-top'),
    };
    const t = this._thr = document.createElement('div'); t.className = 'fi-thr'; t.dataset.b = 'thr';
    t.setAttribute('role', 'slider'); t.setAttribute('aria-label', 'Throttle');
    t.innerHTML = '<i><b></b></i><u></u><em>AB</em><s></s>';
    this._thrFill = t.querySelector('b'); this._thrKnob = t.querySelector('s');
    L.appendChild(t);
    this.root.appendChild(L);
  }

  _syncShown() {
    const on = this.visible && this.isTouch;
    if (this.layer.classList.contains('on') !== on) this.layer.classList.toggle('on', on);
    if (on) { this._measure(); this._placeStick(); }
  }

  _measure() {
    const r = this.layer.getBoundingClientRect();
    this._rect = { l: r.left, t: r.top, w: r.width || 1, h: r.height || 1 };
    this._thrH = this._thr.offsetHeight || 200;
    this._shown.thr = -1;
  }

  _placeStick() {
    if (!this._rect) return;
    const s = this._stick, R = this._rect;
    if (!s.on) { s.bx = Math.max(92, Math.min(R.w * 0.16, 130)); s.by = R.h - Math.max(96, Math.min(R.h * 0.2, 120)); }
    this._st.style.transform = `translate(${s.bx.toFixed(1)}px,${s.by.toFixed(1)}px)`;
    this._knob.style.transform = `translate(${(s.x * STICK_R).toFixed(1)}px,${(s.y * STICK_R).toFixed(1)}px)`;
    this._st.classList.toggle('on', s.on);
  }

  _uncapture(id) { try { if (this.layer.hasPointerCapture(id)) this.layer.releasePointerCapture(id); } catch (e) { /* gone */ } }

  // ---- listeners -------------------------------------------------------------------------------
  _listen() {
    this._abort = new AbortController();
    const signal = this._abort.signal, o = { signal }, np = { signal, passive: false };
    const isUi = (t) => !!(t && t.closest && t.closest('button,input,select,textarea,a,[contenteditable],[data-ui]'));

    // --- keyboard
    addEventListener('keydown', (e) => {
      if (e.metaKey || isUi(e.target)) {
        if (e.code === 'Escape' && !e.repeat) this._emit('pause');
        return;
      }
      if (this.visible && (this.ask && e.code === 'KeyN' || (this.ask || this.lure) && e.code === 'KeyY')) { e.preventDefault(); if (!e.repeat) this.controls.answer = e.code === 'KeyY' ? 1 : -1; return; }
      const B = this.battle, act = B && e.code in BATTLE_ACT ? BATTLE_ACT[e.code] : KEYMAP[e.code], edge = act ? 0 : B && BATTLE_EDGE[e.code] || EDGEMAP[e.code], ui = UIMAP[e.code];
      if (!act && !edge && !ui) return;
      if ((e.ctrlKey || e.altKey) && !act) return;          // leave browser shortcuts alone
      if (this.visible) e.preventDefault();
      if (e.repeat) return;
      if (ui) { this._emit(ui); return; }
      if (!this.visible) return;
      if (act) {
        if (!this._keys[e.code]) { this._keys[e.code] = act; this._act[act]++; }
      } else this._edge(edge);
    }, np);
    addEventListener('keyup', (e) => {
      const act = this._keys[e.code];
      if (act) { delete this._keys[e.code]; this._act[act] = Math.max(0, this._act[act] - 1); }
    }, o);
    const drop = () => this.releaseAll();
    addEventListener('blur', drop, o);
    addEventListener('pagehide', drop, o);
    document.addEventListener('visibilitychange', () => { if (document.hidden) drop(); }, o);
    addEventListener('gamepadconnected', () => { this._padSeen = true; }, o);
    addEventListener('resize', () => { if (this.layer.classList.contains('on')) { this._measure(); this._placeStick(); } }, o);

    // --- touch device detection (hybrids switch with whatever was used last)
    addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && !this.isTouch) { this.isTouch = true; this._syncShown(); }
      else if (e.pointerType === 'mouse' && this.isTouch && !this._ptr.size) {
        let fine = false; try { fine = matchMedia('(pointer: fine)').matches; } catch (x) { /* ignore */ }
        if (fine) { this.isTouch = false; this._syncShown(); }
      }
    }, { signal, capture: true });

    // --- touch layer
    const L = this.layer, up = (e) => this._up(e);
    L.addEventListener('pointerdown', (e) => this._down(e), o);
    L.addEventListener('pointermove', (e) => this._move(e), o);
    L.addEventListener('lostpointercapture', up, o);
    addEventListener('pointerup', up, o); addEventListener('pointercancel', up, o);
    for (const t of ['touchstart', 'touchmove', 'touchend', 'gesturestart', 'dblclick', 'selectstart'])
      L.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, np);
    const R = this.root;
    R.addEventListener('contextmenu', (e) => { if (!isUi(e.target)) e.preventDefault(); }, np);

    // --- mouse. Default: any drag looks around. Mouse-stick: left = guns, right click = missile, right/middle drag = look.
    R.addEventListener('mousedown', (e) => {
      if (this.isTouch || !this.visible || isUi(e.target)) return;
      if (this.settings.mouse && e.button === 0) { this._mFire = true; return; }
      if (e.button === 1) e.preventDefault();
      if (!this._drag) this._drag = { b: e.button, x: e.clientX, y: e.clientY, moved: 0, t: performance.now() };
    }, np);
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this._mFire = false;
      const d = this._drag;
      if (d && d.b === e.button) {
        this._drag = null;
        if (this.settings.mouse && d.b === 2 && d.moved < 6 && performance.now() - d.t < 350) this._edge('missile');
        this._endLook();
      }
    }, o);
    addEventListener('mousemove', (e) => {
      const d = this._drag;
      if (d) {
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        d.x = e.clientX; d.y = e.clientY; d.moved += Math.abs(dx) + Math.abs(dy);
        if (d.moved >= 6 && (dx || dy)) this._lookBy(dx, dy);
      } else { this._mx = e.clientX; this._my = e.clientY; this._mMoved = true; }     // stick holds still while looking
    }, o);
    R.addEventListener('wheel', (e) => {
      if (!this.visible || isUi(e.target)) return;
      e.preventDefault();
      this.setThrottle(this.controls.throttle - clamp(e.deltaY * (e.deltaMode ? 30 : 1), -120, 120) * 0.0005);
    }, np);
  }

  _lookBy(dx, dy) {
    const L = this._lookT;
    this.look.active = true;
    L.yaw = clamp(L.yaw + dx * LOOK_RATE, -LOOK_YAW, LOOK_YAW);
    L.pitch = clamp(L.pitch - dy * LOOK_RATE, LOOK_DN, LOOK_UP);
    this._emit('look', dx, dy);
  }
  _endLook() {
    if (!this.look.active) return;
    this.look.active = false; this._lookT.yaw = this._lookT.pitch = 0;
    this._emit('lookend');
  }

  _edge(name) {
    if (this.battle) { if (typeof name === 'number') { if (name < 5) this.controls.weapon = name; return; } if (name === 'time') { this.controls.power = 1; return; } if (name === 'weapon') { this.controls.weapon = 'next'; return; } this.controls[name] = true; return; }
    if (typeof name === 'number') { if (this.armed) this.controls.weapon = name; return; }
    if (name === 'faster' || name === 'slower' || name === 'time') { this.controls.time = name === 'slower' ? -1 : 1; return; }
    if (WEAPONS[name] && !this.armed && !(this.auto && name === 'weapon')) return;
    if (name === 'weapon') { this.controls.weapon = 'next'; return; }
    this.controls[name] = true;
  }

  // ---- touch -----------------------------------------------------------------------------------
  _down(e) {
    if (!this.visible || this._ptr.has(e.pointerId) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const el = e.target.closest ? e.target.closest('[data-b]') : null;
    const id = el ? el.dataset.b : '';
    let p;
    if (id === 'thr') {
      for (const q of this._ptr.values()) if (q.type === 'thr') return;
      p = { type: 'thr', el: null, y0: e.clientY, t0: this.controls.throttle };
      const r = this._thr.getBoundingClientRect(), v = clamp((r.bottom - e.clientY) / r.height, 0, 1);
      if (Math.abs(v - p.t0) > 0.14) {                      // tapped away from the handle: jump there
        this.setThrottle(this.burner && v > AB_DETENT && v < 0.94 ? AB_DETENT : v); p.t0 = this.controls.throttle;
      }
    } else if (id) {
      p = { type: id, el };
      el.classList.add('dn');
      if (id === 'fire') this._tFire++;
      else if (id === 'brake') this._tBrake++;
      else if (id !== 'camera' && id !== 'pause') this._edge(id);
    } else {
      if (!this._rect) this._measure();
      const R = this._rect, x = e.clientX - R.l, y = e.clientY - R.t;
      if (x < R.w * 0.45 && !this._stick.on) {
        const s = this._stick, m = STICK_R + 6;
        s.on = true; s.x = s.y = 0;
        s.bx = clamp(x, m, R.w - m); s.by = clamp(y, m, R.h - m);
        p = { type: 'stick', el: null };
        this._stickTo(x, y);
      } else p = { type: 'look', el: null, x: e.clientX, y: e.clientY };
    }
    this._ptr.set(e.pointerId, p);
    try { this.layer.setPointerCapture(e.pointerId); } catch (x) { /* synthetic pointer */ }
    if (id === 'camera' || id === 'pause') this._emit(id);  // last: the handler may hide us and release everything
  }

  _stickTo(x, y) {
    const s = this._stick;
    let dx = x - s.bx, dy = y - s.by;
    const d = Math.hypot(dx, dy), lim = STICK_R * 1.35;
    if (d > lim) { const k = (d - lim) / d; s.bx += dx * k; s.by += dy * k; dx -= dx * k; dy -= dy * k; }   // base trails the thumb
    const n = Math.max(1, Math.hypot(dx, dy) / STICK_R);
    s.x = dx / STICK_R / n; s.y = dy / STICK_R / n;
    this._placeStick();
  }

  _move(e) {
    const p = this._ptr.get(e.pointerId);
    if (!p) return;
    if (p.type === 'stick') this._stickTo(e.clientX - this._rect.l, e.clientY - this._rect.t);
    else if (p.type === 'thr') {
      let v = p.t0 + (p.y0 - e.clientY) / this._thrH;
      if (this.burner) {                             // detent: 14 px of extra travel to push through into afterburner
        const g = 14 / this._thrH;
        if (p.t0 <= AB_DETENT) v = v <= AB_DETENT ? v : v < AB_DETENT + g ? AB_DETENT : v - g;
        else v = v >= AB_DETENT ? v : v > AB_DETENT - g ? AB_DETENT : v + g;
      }
      if (v > 1.05) { p.y0 = e.clientY; p.t0 = 1; } else if (v < -0.05) { p.y0 = e.clientY; p.t0 = 0; }
      this.setThrottle(v);
    } else if (p.type === 'look') {
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (dx || dy) this._lookBy(dx * 1.5, dy * 1.5);
    }
  }

  _up(e) {
    const p = this._ptr.get(e.pointerId);
    if (!p) return;
    this._ptr.delete(e.pointerId);
    if (p.el) p.el.classList.remove('dn');
    if (p.type === 'stick') { const s = this._stick; s.on = false; s.x = s.y = 0; this._placeStick(); }
    else if (p.type === 'fire') this._tFire = Math.max(0, this._tFire - 1);
    else if (p.type === 'brake') this._tBrake = Math.max(0, this._tBrake - 1);
    else if (p.type === 'look') this._endLook();
    this._uncapture(e.pointerId);
  }

  // ---- gamepad ---------------------------------------------------------------------------------
  /** Names of the battle controls for whichever device is in use. */
  get battleKeys() { const T = this.isTouch, P = !T && this._padSeen && this._padStd; return T ? { yes: '', no: '', boost: 'the BOOST button', missile: 'the missile button', decoy: 'the flare button', slide: '' } : P ? { yes: this._padPS ? '✕' : 'A', no: this._padPS ? '○' : 'B', boost: 'LT', missile: this._padPS ? '✕' : 'A', next: 'D-pad ↑', gun: 'D-pad ↓', decoy: this._padPS ? '○' : 'B', slide: 'right stick', power: 'left stick press' } : { yes: 'Y', no: 'N', boost: 'Tab', missile: 'M', next: 'Z', gun: 'G', decoy: 'X', slide: 'B + steering', power: '1 2 3' }; }
  get fireKey() { return this.isTouch ? 'the LASER button' : !this._padSeen ? 'Space' : this._padStd ? 'RT' : 'Button 1'; }
  /** Labels of the controls that fire and switch weapons, for whichever device is in use. */
  get weaponKeys() { return !this._padSeen ? ['M', 'Z'] : this._padStd ? [this._padPS ? '✕' : 'A', 'D-pad ↑'] : ['Button 2', 'Button 6']; }
  _pollPad(dt) {
    const g = this._pad;
    if (!this._padSeen && (this._padTimer -= dt) > 0) return;
    this._padTimer = 1;
    let pad = null;
    try { const l = navigator.getGamepads ? navigator.getGamepads() : []; for (let i = 0; i < l.length; i++) if (l[i] && l[i].connected) { pad = l[i]; break; } } catch (e) { /* blocked */ }
    g.p = g.r = g.y = g.thr = g.sx = g.sy = 0; g.fire = g.brake = false;
    if (!pad) { this._padSeen = false; return; }
    this._padSeen = true; this._padStd = pad.mapping === 'standard'; this._padPS = /054c|playstation|dualsense|dualshock/i.test(pad.id || '');
    const b = pad.buttons, ax = pad.axes, prev = this._padPrev;
    const val = (i) => (b[i] ? b[i].value : 0), held = (i) => !!b[i] && (b[i].pressed || b[i].value > 0.35);
    const hit = (i) => { const h = held(i), r = h && !prev[i]; prev[i] = h; return r; };
    g.r = curve(ax[0] || 0, 0.1); g.p = curve(ax[1] || 0, 0.1);
    if (pad.mapping === 'standard') {               // RT guns, LT brake, RB/LB throttle, right stick look, d-pad rudder
      const lx = curve(ax[2] || 0, 0.14, 0.3), ly = curve(ax[3] || 0, 0.14, 0.3);
      if (this.battle) { g.sx = lx; g.sy = -ly; if (this._padLook) { this._padLook = false; this._endLook(); } }        // twin sticks: the left one aims, the right one slides
      else if (lx || ly) {
        this._padLook = true; this.look.active = true;
        this._lookT.yaw = lx * LOOK_YAW; this._lookT.pitch = -ly * (ly < 0 ? LOOK_UP : -LOOK_DN);
        this._emit('look', lx * 420 * dt, ly * 420 * dt);
      } else if (this._padLook) { this._padLook = false; this._endLook(); }
      g.fire = held(7); g.brake = held(6);
      g.thr = val(5) - val(4);
      g.y = (held(15) ? 1 : 0) - (held(14) ? 1 : 0);
      if (this.ask) { if (hit(0)) this.controls.answer = 1; if (hit(1)) this.controls.answer = -1; }
      if (hit(0)) this._edge('missile'); if (hit(1)) this._edge('flare'); if (hit(2)) this._edge('cycleTarget'); if (hit(10) && this.battle) this._edge('time');
      if (hit(12)) this._edge(this.armed || this.auto ? 'weapon' : 'flaps'); if (hit(13)) this._edge('gear'); if (hit(11)) this._edge(this.battle ? 'match' : 'faster');
      if (hit(3)) this._emit('camera'); if (hit(8)) this._emit('hud'); if (hit(9)) this._emit('pause');
    } else {
      g.fire = held(0);
      if (hit(1)) this._edge('missile'); if (hit(2)) this._edge('flare'); if (hit(3)) this._edge('cycleTarget');
      if (hit(4)) this._emit('camera'); if (hit(5)) this._edge('weapon'); if (hit(9)) this._emit('pause');
    }
  }

  // ---- per frame -------------------------------------------------------------------------------
  update(dt, sim) {
    dt = clamp(dt || 0, 0, 0.1);
    const c = this.controls, a = this._act, k = this._kb, s = this._stick, inv = this.settings.invertPitch ? -1 : 1;
    const pl = sim && sim.player;
    if (pl && pl !== this._player) {                // new sortie: adopt the spawn throttle
      this._player = pl;
      if (Number.isFinite(pl.throttle)) this.setThrottle(pl.throttle);
      if (pl.kind && pl.kind !== this.kind) this.setAircraft(pl.kind);
    }
    { const B = sim && sim.battle; this.setBattle(!!B && B.active); this.ask = !!B && B.state === 'hail'; this.lure = !!B && B.due >= 0; }      // Y while waiting calls them at once
    this._pollPad(dt);
    if (!this.visible) return;

    // keyboard: quick, progressive deflection; faster return to centre
    k.p = ramp(k.p, (a.up ? 1 : 0) - (a.down ? 1 : 0), dt);
    k.r = ramp(k.r, (a.right ? 1 : 0) - (a.left ? 1 : 0), dt);
    k.y = ramp(k.y, (a.yawR ? 1 : 0) - (a.yawL ? 1 : 0), dt);

    // touch stick: light smoothing hides digitiser noise
    const f = 1 - Math.exp(-dt / 0.035);
    s.sx += (s.x - s.sx) * f; s.sy += (s.y - s.sy) * f;
    if (Math.abs(s.sx) < 1e-3) s.sx = 0; if (Math.abs(s.sy) < 1e-3) s.sy = 0;

    // mouse stick
    const m = this.mouseStick; let mp = 0, mr = 0;
    m.active = !!this.settings.mouse && !this.isTouch;
    if (m.active) {
      if (this._mMoved) {
        const r = this.root.getBoundingClientRect(), R = m.radius = Math.min(r.width, r.height) * 0.36;
        let x = (this._mx - r.left - r.width / 2) / R, y = (this._my - r.top - r.height / 2) / R;
        const n = Math.hypot(x, y); if (n > 1) { x /= n; y /= n; }
        m.x = x; m.y = y; this._mMoved = false;
      }
      mr = curve(m.x, 0.07); mp = curve(m.y, 0.07);
    }

    // head look: follow quickly, recentre gently
    const lk = this.look, lt = this._lookT, lf = 1 - Math.exp(-dt / (lk.active ? 0.05 : 0.16));
    lk.yaw += (lt.yaw - lk.yaw) * lf; lk.pitch += (lt.pitch - lk.pitch) * lf;
    if (!lk.active && Math.abs(lk.yaw) + Math.abs(lk.pitch) < 1e-3) lk.yaw = lk.pitch = 0;

    const g = this._pad, sens = this.settings.sensitivity || 1;
    c.pitch = clamp((k.p + curve(s.sy) * sens + mp * sens + g.p) * inv, -1, 1);
    c.roll = clamp(k.r + curve(s.sx) * sens + mr * sens + g.r, -1, 1);
    c.sx = c.sy = 0;
    if (this.battle) {                                                       // sideways thrusters: hold B and steer, or the right stick
      c.sx = g.sx; c.sy = g.sy; if (a.slide) { c.sx = clamp(c.sx + k.r + g.r, -1, 1); c.sy = clamp(c.sy - k.p - g.p, -1, 1); c.pitch = clamp(mp * sens * inv, -1, 1); c.roll = clamp(mr * sens, -1, 1); }
    }
    let yaw = k.y + g.y;
    if (pl && pl.onGround && Math.abs(yaw) < 0.05) yaw = c.roll;            // the stick steers the nosewheel while taxiing
    c.yaw = clamp(yaw, -1, 1);

    const dThr = clamp((a.thrUp ? 1 : 0) - (a.thrDn ? 1 : 0) + g.thr, -1, 1);
    if (dThr) {
      const t0 = c.throttle; let t = t0 + dThr * dt * 0.55;
      if (this.burner && !this.battle && t0 < AB_DETENT && t >= AB_DETENT) { t = AB_DETENT; this._detent = 0.22; }
      else if (this._detent > 0 && !this.battle && t0 === AB_DETENT && dThr > 0) { this._detent -= dt; t = AB_DETENT; }
      this.setThrottle(t);
    } else this._detent = 0;
    c.boost = this.burner && !this.battle && c.throttle > 0.995;                             // partial burner comes from throttle > 0.9
    c.fire = (this.armed || this.smoke || this.laser) && !!(a.fire || this._tFire || this._mFire || g.fire);
    c.brake = !this.battle && !!(a.brake || this._tBrake || g.brake); c.burn = this.battle && !!(a.burn || this._tBrake || g.brake);

    if (this.isTouch) this._paint(sim, pl);
  }

  _paint(sim, pl) {
    const d = this._shown, c = this.controls, t = Math.round(c.throttle * 100);
    if (d.thr !== t) {
      d.thr = t;
      this._thrFill.style.transform = `scaleY(${c.throttle.toFixed(3)})`;
      this._thrKnob.style.transform = `translateY(${((1 - c.throttle) * this._thrH).toFixed(1)}px)`;
      this._thrKnob.textContent = t;
      this._thr.classList.toggle('ab', this.burner && !this.battle && c.throttle > AB_DETENT + 0.001);
    }
    if (!pl) return;
    if (this.battle) {
      const B = sim.battle, m = B && B.me; if (!m) return; const lk = B.lock >= 1; if (d.lk !== lk) { d.lk = lk; this._btn.missile.classList.toggle('lk', lk); } this._count('missile', m.ammo[m.msl]); this._count('flare', m.decoys);
      const w = B.loadout.missiles[m.msl]; if (d.wpn !== w) { d.wpn = w; this._btn.weapon.lastChild.textContent = { heron: 'HRN', sandpiper: 'SND', orca: 'ORC' }[w]; } return;
    }
    const lk = sim.lock >= 1, wx = sim.warp || 1; if (d.warp !== wx) { d.warp = wx; this._btn.time.lastChild.textContent = '×' + wx; this._btn.time.classList.toggle('lk', wx > 1); }
    if (d.lk !== lk) { d.lk = lk; this._btn.missile.classList.toggle('lk', lk); }
    this._count('missile', pl.missiles); if (this.armed && pl.wpn && d.wpn !== pl.wpn) { d.wpn = pl.wpn; this._btn.weapon.lastChild.textContent = { ir: '9M', radar: '120', agm: '65', rkt: 'RKT', truck: 'TRK' }[pl.wpn]; } this._count('flare', pl.flares); if (this.armed) this._count('fire', pl.ammo); else if (this.smoke && !this.sonar && d.smk !== pl.smoke) { d.smk = pl.smoke; this._btn.fire.classList.toggle('lk', !!pl.smoke); this._btn.fire.classList.remove('off'); }
    if (this.laser) { const off = !(sim.orbital && sim.orbital.up); if (d.las !== off) { d.las = off; this._btn.fire.classList.toggle('off', off); } }
    const fl = Math.round((pl.flaps || 0) * 100);
    if (d.flaps !== fl) { d.flaps = fl; this._btn.flaps.lastChild.textContent = fl + '%'; }
    const gd = pl.gear > 0.5;
    if (d.gear !== gd) { d.gear = gd; this._btn.gear.classList.toggle('dn', gd); }
  }

  _count(id, n) {
    const d = this._shown;
    n = Math.max(0, Math.round(n || 0));
    if (d[id] !== n) { d[id] = n; const b = this._btn[id]; b.lastChild.textContent = n; b.classList.toggle('off', n === 0); }
  }
}

function ramp(v, target, dt) {
  if (target === 0 || v * target < 0) {             // released or reversed: come back fast
    const st = 6.5 * dt;
    return Math.abs(v) <= st ? 0 : v - Math.sign(v) * st;
  }
  return clamp(v + target * (1.3 + 3.2 * Math.abs(v)) * dt, -1, 1);   // starts gently so taps are fine corrections
}

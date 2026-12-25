import * as THREE from 'three';
import { World } from './world.js';
import { Engine, TIMES } from './engine.js';
import { Sim } from './sim.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { GameAudio } from './audio.js';
import * as AC from './aircraft.js';
import { Fx } from './fx.js';
import { createCockpit } from './cockpit.js';
import { createTruck, createBarge } from './targets.js';
import { WEAPONS } from './sim-weapons.js';

const $ = id => document.getElementById(id), V3 = THREE.Vector3, Q = THREE.Quaternion, clamp = THREE.MathUtils.clamp;
const store = { get() { try { return JSON.parse(localStorage.getItem('salish') || '{}'); } catch { return {}; } }, set(o) { try { localStorage.setItem('salish', JSON.stringify(o)); } catch { } } };
const coarse = matchMedia('(pointer:coarse)').matches;
function guessQuality() {
  if (coarse) return (navigator.hardwareConcurrency || 4) >= 6 && (navigator.deviceMemory || 6) >= 6 ? 'med' : 'low';
  try { const g = document.createElement('canvas').getContext('webgl2'), e = g.getExtension('WEBGL_debug_renderer_info'), s = e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; g.getExtension('WEBGL_lose_context')?.loseContext(); if (/swiftshader|llvmpipe|basic render/i.test(s)) return 'low'; if (/Intel|UHD|Iris/i.test(s) && !/Arc/i.test(s)) return 'med'; } catch { } return 'high';
}
const url = new URLSearchParams(location.search), auto = guessQuality();
const cfg = Object.assign({ mission: 'scramble', aircraft: 'jet', time: 'golden', weather: '0.47', difficulty: 'normal', start: 'yvr', quality: 'auto', control: 'keys', pitch: 'normal' }, store.get());
let forceQ = url.get('q'); const wantQ = () => forceQ || (cfg.quality === 'auto' ? auto : cfg.quality);

const MISSIONS = [
  ['scramble', 'NORAD scramble', 'Russian bombers are inbound from the Pacific with fighter escort. Strap in at YVR, light the burners and stop them.'],
  ['dogfight', 'Dogfight', 'Waves of Flankers over the Strait. Guns, missiles, flares, and no end to it.'],
  ['trucks', 'Monster trucks', 'For little pilots. Shoot monster trucks at monster trucks. One button, no crashing.'],
  ['free', 'Free flight', 'Fighter or Cessna, anywhere from the North Shore to Victoria Harbour. The jet gets drones and barges to shoot at.']];
const TIPS = [['Winning the scramble', ''], ['The goal', 'Shoot down the escorts. The bombers then turn back, so leave them alone'], ['Climb', 'Full burner, nose about 20° up, level off near 18,000 ft'], ['First shot', 'Select AMRAAM on the way in. At weapons free, wait for the lock on one escort, fire, then switch target and fire again'], ['Missile warning', 'Burner off, flares twice, and turn hard until the missile is off your wingtip'], ['Close in', 'Sidewinder, 300 to 400 kt. Keep turning toward the nearest fighter']];
const STARTS = { yvr: ['YVR runway 26L', -123.1604, 49.1847], yyj: ['Victoria airport, runway 27', -123.4116, 48.6508], bay: ['Over English Bay', -123.225, 49.292, 480, 95], vic: ['Over Victoria Harbour', -123.418, 48.395, 420, 52], gulf: ['Gulf Islands', -123.38, 48.93, 700, 170], howe: ['Howe Sound', -123.31, 49.42, 600, 12], pitt: ['Golden Ears', -122.66, 49.30, 1100, 40], delta: ['Delta farmland', -123.06, 49.075, 260, 100] };
const OPTS = {
  aircraft: ['Aircraft', { jet: 'CF-18 Hornet, armed', cessna: 'Cessna 172, unarmed' }], start: ['Start', Object.fromEntries(Object.entries(STARTS).map(([k, v]) => [k, v[0]]))],
  time: ['Time of day', Object.fromEntries(Object.entries(TIMES).map(([k, v]) => [k, v.name]))], weather: ['Clouds', { '0.3': 'Clear', '0.47': 'Scattered', '0.58': 'Broken', '0.72': 'Overcast' }], difficulty: ['Opposition', { easy: 'Easy', normal: 'Normal', ace: 'Ace' }],
  quality: ['Graphics', { auto: `Auto (${{ low: 'low', med: 'medium', high: 'high' }[auto]})`, low: 'Low', med: 'Medium', high: 'High' }], control: ['Steering', { keys: 'Keyboard or gamepad', mouse: 'Mouse as stick' }], pitch: ['Pitch', { normal: 'Pull back to climb', invert: 'Inverted' }] };

let engine = new Engine($('gl'), wantQ()), world = new World(engine.r, engine.u, engine.q); const hud = new Hud($('hud')), audio = new GameAudio();
const cam = new THREE.PerspectiveCamera(60, 1, 2, 420000); cam.rotation.order = 'YXZ';
let sim, input, fx, state = 'boot', view = 'cockpit', cockpit = null, cockKind = '', muted = false, last = 0, flash = 0, rumble = 0, barrier = 0, supersonic = false, ended = false, menuT = 0, landmarks = [], paused = false, startOpts = null, simT = 0, readyFn = null, camQ = new Q(), camD = 1, deathT = 0;
const models = new Map(), mslModels = new Map(), look = { yaw: 0, pitch: 0 };
const env = { get sunDir() { return engine.u.uSunDir.value; }, sunColor: new THREE.Color(), ambient: new THREE.Color(), fog: d => 1 - Math.exp(-d * (engine.u.uMie.value * .9 + 9e-6)) };

function resize() { const w = innerWidth, h = innerHeight; engine.resize(w, h, devicePixelRatio || 1); hud.resize(w, h, Math.min(devicePixelRatio || 1, 2)); cam.aspect = w / h; }
function applyTime() { engine.setTime(cfg.time, +cfg.weather); }

/* ---------- menu ---------- */
function menu() {
  $('missions').innerHTML = MISSIONS.map(m => `<button class="m" data-m="${m[0]}" aria-pressed="${cfg.mission === m[0]}"><b>${m[1]}</b><span>${m[2]}</span></button>`).join('');
  const show = cfg.mission === 'trucks' ? ['time', 'weather', 'quality'] : cfg.mission === 'free' ? ['aircraft', 'start', 'time', 'weather', 'quality', 'control', 'pitch'] : ['difficulty', 'time', 'weather', 'quality', 'control', 'pitch'];
  $('opts').innerHTML = show.filter(k => !(k === 'control' && coarse)).map(k => `<label>${OPTS[k][0]}<select id="o-${k}">${Object.entries(OPTS[k][1]).map(([v, t]) => `<option value="${v}"${String(cfg[k]) === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`).join('');
  $('go').textContent = { scramble: 'Scramble', dogfight: 'Fight', free: 'Fly', trucks: 'Go!' }[cfg.mission];
  $('help').innerHTML = (coarse ? [['Left thumb', 'Stick: pull down to climb'], ['Right slider', 'Throttle, top notch is afterburner'], ['Drag the sky', 'Look around'], ['Buttons', 'Guns, weapon (tap its name to switch), flares, target, view, brake']] : [['S / W', 'Pull up / push down (or arrow keys)'], ['A / D', 'Roll'], ['Q / E', 'Rudder'], ['Shift / F', 'Throttle up / down; full is afterburner'], ['Space', 'Guns'], ['M or Enter', 'Fire the selected weapon'], ['1 to 5', 'Sidewinder, AMRAAM, Maverick, rockets, monster trucks (Z: next)'], ['X', 'Flares'], ['T', 'Next target'], ['C', 'Change view'], ['Drag', 'Look around'], ['B, G, V', 'Brake, gear, flaps'], ['P', 'Pause'],
    ['Gamepad', ''], ['Left stick', 'Pitch and roll'], ['Right stick', 'Look around'], ['RB / LB', 'Throttle up / down'], ['RT', 'Guns'], ['A or ✕', 'Fire the selected weapon'], ['D-pad up', 'Next weapon'], ['B or ○', 'Flares'], ['X or □', 'Next target'], ['Y or △', 'Change view'], ['LT', 'Brake'], ['D-pad left, right', 'Rudder'], ['D-pad down', 'Gear'], ['Start', 'Pause']]).map(r => `<b>${r[0]}</b><span>${r[1]}</span>`).join('');
  if (cfg.mission === 'scramble') $('help').innerHTML += TIPS.map(r => `<b>${r[0]}</b><span>${r[1]}</span>`).join('');
}
$('missions').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; cfg.mission = b.dataset.m; store.set(cfg); menu(); $('missions').querySelector(`[data-m=${cfg.mission}]`).focus(); };
$('opts').onchange = e => { const k = e.target.id.slice(2); cfg[k] = e.target.value; store.set(cfg); if (k === 'time' || k === 'weather') applyTime(); if (k === 'quality') forceQ = null; };   // graphics change when the flight starts
$('go').onclick = () => { audio.unlock(); audio.loadVoices(); begin(); if (coarse) { const p = document.documentElement.requestFullscreen?.(); p?.then?.(() => screen.orientation?.lock?.('landscape').catch(() => { })).catch(() => { }); } };
function showMenu() { state = 'menu'; $('menu').hidden = false; $('panel').hidden = true; input.setVisible(false); hud.clear(); audio.setPaused(true); clearModels(); if (cockpit) cockpit.object.visible = false; sim.player = null; menuT = 0; menu(); }

/** Swap renderer and scenery to the chosen graphics level, without reloading the page (sound and full screen survive). */
async function applyQuality() {
  state = 'boot'; $('veil').classList.remove('off'); $('vt').textContent = 'Applying graphics'; $('vs').textContent = ''; $('vb').style.width = '5%'; await new Promise(r => setTimeout(r, 60));
  clearModels(); if (cockpit) { engine.cockpitScene.remove(cockpit.object); cockpit.dispose?.(); cockpit = null; cockKind = ''; }
  const old = engine, cv = $('gl'), fresh = cv.cloneNode(false); cv.replaceWith(fresh); old.r.setAnimationLoop(null); old.r.dispose(); old.r.forceContextLoss();
  engine = new Engine(fresh, wantQ()); world = new World(engine.r, engine.u, engine.q); resize(); await world.init(p => { $('vb').style.width = p * 100 + '%'; }); applyTime(); landmarks = world.landmarks;
  sim.world = world; fx = new Fx({ quality: engine.qn }); fx.attach(sim); last = performance.now();
}

/* ---------- start ---------- */
function spawnFor(k) {
  const s = STARTS[k], [x, z] = world.LL(s[1], s[2]);
  if (s.length === 3) { let best = null, bd = 1e9; for (const r of world.runways) for (const e of [0, 1]) { const ax = e ? r[3] : r[0], az = e ? r[4] : r[1], d = Math.hypot(ax - x, az - z); if (d < bd) { bd = d; best = e ? [r[3], r[4], r[0], r[1]] : [r[0], r[1], r[3], r[4]]; } } const [ax, az, bx, bz] = best, L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L; return { x: ax + ux * 90, z: az + uz * 90, y: 0, heading: Math.atan2(ux, -uz), speed: 0, onGround: true }; }
  return { x, z, y: s[3], heading: s[4] * Math.PI / 180, speed: cfg.aircraft === 'cessna' && cfg.mission === 'free' ? 58 : 230, onGround: false };
}
async function begin() {
  if (state === 'boot') return; if (wantQ() !== engine.qn) { $('menu').hidden = true; $('panel').hidden = true; try { await applyQuality(); } catch (e) { console.error(e); location.reload(); return; } }
  const mode = cfg.mission, aircraft = mode === 'free' ? cfg.aircraft : 'jet', key = mode === 'scramble' ? 'yvr' : mode === 'dogfight' ? 'gulf' : mode === 'trucks' ? 'delta' : cfg.start, spawn = spawnFor(key); if (mode === 'dogfight') spawn.y = 2300;
  startOpts = { mode, aircraft, spawn, difficulty: cfg.difficulty }; $('menu').hidden = true; $('panel').hidden = true; state = 'loading';
  $('veil').classList.remove('off'); $('vt').textContent = mode === 'scramble' ? 'Scramble, scramble, scramble' : mode === 'trucks' ? 'Loading monster trucks' : 'Preparing aircraft'; $('vs').textContent = mode === 'scramble' ? 'Unknown aircraft approaching Canadian airspace from the west. Vector to follow.' : mode === 'trucks' ? 'Vroom!' : STARTS[key][0];
  cam.position.set(spawn.x, spawn.onGround ? 8 : spawn.y, spawn.z); cam.quaternion.setFromEuler(new THREE.Euler(0, -spawn.heading, 0, 'YXZ')); let n = 0, t0 = performance.now(), pk = 1;
  readyFn = () => { n++; pk = Math.max(pk, world.loading); $('vb').style.width = Math.round(100 * Math.max(.05, 1 - world.loading / pk)) + '%'; if ((n > 25 && world.loading < 2) || performance.now() - t0 > 25000) { readyFn = null; launch(); } };
}
function launch() {
  clearModels(); const s = startOpts.spawn; if (s.onGround) s.y = world.heightAt(s.x, s.z); ended = false; deathT = 0; flash = rumble = barrier = 0; supersonic = false; paused = false;
  sim.start({ ...startOpts, spawn: { ...s } }); input.setAircraft(startOpts.aircraft); input.setKids(sim.kids); input.settings.mouse = cfg.control === 'mouse' && !coarse; input.settings.invertPitch = cfg.pitch === 'invert'; input.setVisible(true);
  if (cockKind !== startOpts.aircraft) { if (cockpit) { engine.cockpitScene.remove(cockpit.object); cockpit.dispose?.(); } cockpit = createCockpit(startOpts.aircraft, { quality: engine.qn }); cockKind = startOpts.aircraft; engine.cockpitScene.add(cockpit.object); }
  view = !sim.kids && (startOpts.aircraft === 'jet' || s.onGround) ? 'cockpit' : 'chase'; truckHold = 0; camQ.copy(sim.player.quat); camD = 1; engine.reset = 2; audio.setPaused(false); audio.setMuted(muted); state = 'play'; $('veil').classList.add('off'); last = performance.now();
}
/* ---------- panels ---------- */
function panel(title, text, stats, buttons) { $('pt').textContent = title; $('pp').textContent = text; $('pd').innerHTML = stats.map(s => `<dt>${s[0]}</dt><dd>${s[1]}</dd>`).join(''); $('pb').innerHTML = ''; for (const [t, f] of buttons) { const b = document.createElement('button'); b.textContent = t; b.onclick = f; $('pb').append(b); } $('panel').hidden = false; input.setVisible(false); $('pb').firstChild.focus({ preventScroll: true }); }
function stats() { const m = sim.mission, r = []; if (sim.kids) r.push(['Monster trucks', sim.ground.count]); else if (sim.mode === 'dogfight') r.push(['Wave', sim.wave], ['Score', Math.round(sim.score)]); else if (m) r.push(['Score', Math.round(sim.score)], ['Escorts down', `${m.escorts.filter(p => !p.alive).length} of ${m.escorts.length}`], ['Bombers down', `${m.bombers.filter(p => !p.alive).length} of ${m.bombers.length}`]); r.push(['Flight time', `${Math.floor(simT / 60)}:${String(Math.floor(simT % 60)).padStart(2, '0')}`]); return r; }
function pause() { if (state !== 'play' || paused || ended) { if (paused) resume(); return; } paused = true; audio.setPaused(true); panel('Paused', '', stats(), [['Resume', resume], ['Restart', begin], ['Menu', showMenu]]); }
function resume() { paused = false; $('panel').hidden = true; input.setVisible(true); audio.setPaused(false); last = performance.now(); }
function finish(win, text) { if (ended) return; ended = true; panel(win ? 'Airspace secure' : 'Mission failed', text, stats(), win ? [['Keep flying', () => { $('panel').hidden = true; input.setVisible(true); }], ['Again', begin], ['Menu', showMenu]] : [['Try again', begin], ['Menu', showMenu]]); }

/* ---------- models ---------- */
const MAKE = { jet: AC.createJet, bandit: AC.createBandit, cessna: AC.createCessna, bear: AC.createBear };
const gModels = new Map(), SHAPE = { ir: [1, 1], radar: [1.15, 1.2], agm: [2.1, 0.85], rkt: [0.6, 0.5] };
function clearModels() { for (const m of gModels.values()) { engine.objects.remove(m.object); m.dispose(); } gModels.clear(); for (const m of [...models.values(), ...mslModels.values()]) { engine.objects.remove(m.object); m.dispose?.(); } models.clear(); mslModels.clear(); }
function syncModels(dt) {
  const seen = new Set(); for (const p of sim.planes) { seen.add(p.id); let m = models.get(p.id); if (!m || m.kind !== p.kind) { if (m) { engine.objects.remove(m.object); m.dispose?.(); } const far = p !== sim.player; m = MAKE[p.kind]({ quality: far && engine.qn !== 'high' ? 'low' : engine.qn }); m.kind = p.kind; models.set(p.id, m); engine.objects.add(m.object); } const o = m.object; o.position.copy(p.pos); o.quaternion.copy(p.quat); o.visible = (p.alive || p.wreck || p.slide) && !(p === sim.player && view === 'cockpit') && o.position.distanceToSquared(cam.position) < 4e8; if (o.visible) m.update(dt, p, env); }
  for (const [id, m] of models) if (!seen.has(id)) { engine.objects.remove(m.object); m.dispose?.(); models.delete(id); }
  const ms = new Set(sim.missiles); for (const q of sim.missiles) { if (!q.alive) continue; let m = mslModels.get(q); if (!m) { m = AC.createMissile(); mslModels.set(q, m); engine.objects.add(m.object); } const sc = SHAPE[Object.keys(WEAPONS).find(k => WEAPONS[k] === q.w)] || SHAPE.ir; m.object.scale.set(sc[0], sc[0], sc[1]); m.object.visible = true; m.object.position.copy(q.pos); m.object.quaternion.copy(q.quat); m.update?.(dt, q, env); } for (const [q, m] of mslModels) if (!ms.has(q) || !q.alive) m.object.visible = false;
  for (const o of sim.ground.items) { let m = gModels.get(o); if (!m) { m = o.kind === 'truck' ? createTruck() : createBarge(); gModels.set(o, m); engine.objects.add(m.object); } m.object.visible = o.alive && o.pos.distanceToSquared(cam.position) < 1.4e8; if (!m.object.visible) continue; m.object.position.copy(o.pos); m.object.quaternion.copy(o.quat); m.update(dt, o); if (o.kind === 'truck' && dt > 0 && o.state !== 'air' && o.state !== 'fall' && o.pos.distanceToSquared(cam.position) < 4e6 && Math.random() < dt * 14) fx.puff?.(o.pos.x - o.vel.x * .3, o.pos.y - 4, o.pos.z - o.vel.z * .3, Math.random() * 3 - 1.5, 2, Math.random() * 3 - 1.5, 1.5, 1.6, 6, .42, o.state === 'limp' || o.shot ? .5 : .28, 1, .5); }
}
/* ---------- camera ---------- */
const _e = new THREE.Euler(0, 0, 0, 'YXZ'), _q = new Q(), _v = new V3();
function camera(dt) {
  if (view === 'truck') { truckCam(dt); return; }
  const p = sim.player, land = innerWidth > innerHeight; look.yaw = input.look?.yaw || 0; look.pitch = input.look?.pitch || 0; const boost = p.ab || 0;
  // The view is steady except on the takeoff roll and for a moment when passing Mach 1.
  const roll = p.onGround && !p.airT && boost > .05 ? Math.min(p.speed / 80, 1) : 0; rumble += (roll - rumble) * (1 - Math.exp(-dt * 5)); if (rumble < .002) rumble = 0;
  if (p.kind !== 'cessna' && p.mach >= 1 && !supersonic) { supersonic = true; barrier = 1; audio.boom(); } else if (p.mach < .96) supersonic = false; barrier *= Math.exp(-dt * 2.6); if (barrier < .01) barrier = 0;
  const sh = (rumble * .0022 + barrier * .009) * (view === 'cockpit' ? 1 : .6); const t = engine.u.uTime.value;
  const jx = (Math.sin(t * 61) + Math.sin(t * 97.3)) * sh, jy = (Math.sin(t * 71.7) + Math.sin(t * 113)) * sh;
  if (view === 'cockpit') { _q.setFromEuler(_e.set(look.pitch + jy - (cockKind === 'jet' ? .045 : 0), -look.yaw + jx, 0)); cam.quaternion.copy(p.quat).multiply(_q); const e = cockpit?.eye || _v.set(0, 1, -4); cam.position.copy(p.pos).add(_v.copy(e).applyQuaternion(p.quat)); cam.fov = land ? (coarse ? 54 : 60) : 78; }
  else { const k = 1 - Math.exp(-dt * (view === 'chase' ? 5.5 : 9)); camQ.slerp(p.quat, k); const sz = p.kind === 'cessna' ? .72 : 1, far = view === 'far' ? 2.3 : 1; camD += (1 + boost * .16 - camD) * (1 - Math.exp(-dt * 2)); _q.setFromEuler(_e.set(look.pitch * 1.2 - .055, -look.yaw * 1.6, 0)); cam.quaternion.copy(camQ).multiply(_q); cam.position.copy(p.pos).add(_v.set(jx * 20, 3.4 * sz * far + jy * 20, 17.5 * sz * far * camD).applyQuaternion(cam.quaternion)); cam.fov = (land ? 56 : 74) + clamp((p.speed - 180) / 60, 0, 6) * (p.kind === 'cessna' ? 0 : 1); }
  const g = world.heightAt(cam.position.x, cam.position.z) + 1.6; if (cam.position.y < g) cam.position.y = g; cam.updateProjectionMatrix();
}
const VIEWS = ['cockpit', 'chase', 'far']; let truckHold = 0; const tPos = new V3(), tDir = new V3();
/** Ride behind the truck that was fired last; goes back to the aircraft shortly after the bang. */
function truckCam(dt) {
  const o = sim.ground.last; if (!o || truckHold <= 0) { view = 'chase'; engine.reset = 2; camQ.copy(sim.player.quat); camera(dt); return; }
  if (o.alive) { truckHold = 2.4; tPos.copy(o.pos); const v = Math.hypot(o.vel.x, o.vel.z); if (v > 1) tDir.lerp(_v.set(o.vel.x / v, 0, o.vel.z / v), 1 - Math.exp(-dt * 4)).normalize(); } else truckHold -= dt;
  _v.copy(tPos).addScaledVector(tDir, -34); _v.y = Math.max(tPos.y + 13, world.heightAt(_v.x, _v.z) + 6); cam.position.lerp(_v, 1 - Math.exp(-dt * 7)); if (cam.position.distanceToSquared(_v) > 250000) cam.position.copy(_v); cam.up.set(0, 1, 0); cam.lookAt(tPos.x, tPos.y + 3, tPos.z); cam.fov = 58; cam.updateProjectionMatrix();
}

/* ---------- loop ---------- */
const TOUR = [[-123.19, 49.335, 760, 128], [-123.45, 48.405, 520, 62], [-123.33, 49.45, 1350, 150], [-122.95, 49.40, 1900, 225]];
function frame(now) {
  requestAnimationFrame(frame); if (state === 'boot') return; const raw = now - last; last = now; let dt = clamp(raw / 1000, 0, .1);
  if (state === 'menu') { menuT += dt; const T = TOUR[Math.floor(menuT / 38) % TOUR.length], u = (menuT % 38), [x, z] = world.LL(T[0], T[1]), a = T[3] * Math.PI / 180; cam.fov = 50; cam.updateProjectionMatrix(); cam.position.set(x + Math.sin(a) * u * 52, T[2], z - Math.cos(a) * u * 52); cam.quaternion.setFromEuler(_e.set(-.10, -a - .12 + u * .004, .0)); if (u < dt * 2) engine.reset = 2; engine.render({ world, cam, dt }); }
  else if (state === 'loading') { engine.render({ world, cam, dt }); readyFn?.(); }
  else if (state === 'play') {
    if (paused) dt = 0; const p = sim.player;
    if (!paused) { input.update(dt, sim); sim.update(dt, input.controls); if (!ended) simT = sim.time; }
    camera(dt || 1e-3); syncModels(dt); env.sunColor.copy(engine.sunColor || env.sunColor); env.ambient.copy(engine.ambColor || env.ambient); if (!paused) fx.update(dt, sim, cam, env);
    const inC = view === 'cockpit' && (p.alive || !!p.slide); if (cockpit) { cockpit.object.visible = inC; if (inC) { cockpit.object.quaternion.copy(p.quat); cockpit.object.position.copy(cockpit.eye).applyQuaternion(p.quat).negate(); cockpit.setLook?.(look.yaw, look.pitch); cockpit.update(dt, p, { canopy: sim.mission ? sim.mission.canopy : 1, sim, env }); } }
    if (!p.alive && !p.slide && view === 'cockpit') { view = 'far'; engine.reset = 2; } flash *= Math.exp(-dt * 2.2); engine.shadowObjs = view === 'truck' || p.agl < 700 && (view !== 'cockpit' || sim.ground.items.length > 0);
    engine.render({ world, cam, fx, dt, cockpit: inC, hit: Math.max(flash, p.alive ? clamp((.3 - p.health) * .8, 0, .25) : 0) });
    if (!paused) { hud.draw({ sim, camera: cam, dt, landmarks, input, view, glass: view === 'cockpit' && cockpit?.glass }); audio.pull = hud.pull; audio.update(dt, sim, cam, view); }
    if (!p.alive && !ended) { deathT += dt; if (deathT > 2.6) finishDown(); }
  }
  if (!url.has('noadapt') && state !== 'loading') engine.adapt(raw);
}
let downCause = ''; function finishDown() { if (sim.mode === 'free') { ended = true; panel(sim.player.slide ? 'Crash landing' : 'Aircraft lost', downCause, stats(), [['Fly again', begin], ['Menu', showMenu]]); } else finish(false, downCause); }

/* ---------- boot ---------- */
(async () => {
  try {
    resize(); addEventListener('resize', resize); await world.init(p => { $('vb').style.width = p * 100 + '%'; }); applyTime(); landmarks = world.landmarks;
    sim = new Sim(world); fx = new Fx({ quality: engine.qn }); fx.attach(sim); audio.attach(sim); input = new Input($('game'), {}); input.setVisible(false);
    input.on('camera', () => { if (state !== 'play') return; const o = sim.ground.last; if (view === 'truck') view = 'chase'; else if ((sim.kids || view === 'far') && o?.alive) { view = 'truck'; truckHold = 2; tPos.copy(o.pos); tDir.set(Math.sin(o.heading), 0, -Math.cos(o.heading)); cam.position.copy(o.pos).addScaledVector(tDir, -34).y += 13; } else view = sim.kids ? (view === 'chase' ? 'far' : 'chase') : VIEWS[(VIEWS.indexOf(view) + 1) % 3]; engine.reset = 2; camQ.copy(sim.player.quat); }).on('pause', pause).on('mute', () => { muted = !muted; audio.setMuted(muted); }).on('hud', () => { hud.enabled = !hud.enabled; hud.clear(); }).on('map', () => hud.cycleRadar());
    sim.on('thud', o => { for (let i = 0; i < 16; i++) { const a = i / 16 * 6.28; fx.puff?.(o.pos.x + Math.sin(a) * 5, o.pos.y - 4, o.pos.z + Math.cos(a) * 5, Math.sin(a) * 15, 3 + Math.random() * 4, Math.cos(a) * 15, 1.7, 2, 9, .45, .55, 2, .6); } });
    sim.on('scrape', (p, kind, k) => { const c = Math.cos(p.heading), s = Math.sin(p.heading), n = kind === 'water' ? 12 : 3; for (let i = 0; i < n * (k > 2 ? 4 : 1); i++) { const a = i & 1 ? 1 : -1, w = 1 + Math.random() * 4, b = Math.random() * 14 - 3, x = p.pos.x + c * a * w - s * b, z = p.pos.z + s * a * w + c * b, y = p.groundY + .6, o = (5 + Math.random() * 9) * Math.min(k + .3, 1.6);
      if (kind === 'water') { const u = Math.random(); fx.mist(x, y, z, c * a * o * (.5 + u) + p.vel.x * .55, (2 + Math.random() * 8) * Math.min(k + .25, 1.4), s * a * o * (.5 + u) + p.vel.z * .55, .6 + Math.random() * .8, .7, 3 + u * 2.5, 1); } else { fx.puff(x, y, z, c * a * o * .5 + p.vel.x * .2, 2 + Math.random() * 3, s * a * o * .5 + p.vel.z * .2, 2 + Math.random() * 1.6, 1.4, 7, .4, .5, 1.2, .5); if (Math.random() < .5) fx.impact(x, y, z, 'ground'); } } });
    sim.on('hit', pl => { if (pl === sim.player) { flash = .8; } }); sim.on('playerDown', c => { downCause = { ground: 'You hit the ground.', water: 'You went into the water.', building: 'You hit a building.', ditched: 'You came down on the water in one piece. The pilot is safe.', belly: 'You slid to a stop on the belly. The pilot is safe.' }[c] || (typeof c === 'string' && c.includes(' ') ? c : 'You were shot down.'); });
    sim.on('missionEnd', r => { const res = r?.result || r, m = sim.mission; if (res === 'success') setTimeout(() => { if (state === 'play' && sim.mission === m) finish(true, m.reason || 'The escort is down and the bombers have turned for home.'); }, 3500); else if (sim.player.alive) finish(false, m?.reason || 'The bombers reached Vancouver.'); });
    addEventListener('keydown', e => { if ((e.code === 'KeyP' || e.code === 'Escape') && paused) { e.stopImmediatePropagation(); resume(); } }, true); document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play' && !ended) pause(); });
    window.__game = { get engine() { return engine; }, get world() { return world; }, sim, input, cam, hud, audio, cfg, begin, get fx() { return fx; }, get state() { return state; }, get view() { return view; }, set view(v) { view = v; engine.reset = 2; } };
    showMenu(); const n0 = performance.now(), w = setInterval(() => { if (world.ready > 8 && world.loading < 4 || performance.now() - n0 > 15000) { clearInterval(w); $('veil').classList.add('off'); } }, 100); requestAnimationFrame(frame);
  } catch (e) { console.error(e); $('vt').textContent = 'Could not start'; $('vs').textContent = engine?.r ? 'Loading failed: ' + e.message + '. Reload to try again.' : 'This device does not support WebGL 2.'; }
})();

import * as THREE from 'three';
import { World } from './world.js';
import { Engine, TIMES } from './engine.js';
import { Sim } from './sim.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { GameAudio } from './audio.js';
import * as AC from './aircraft.js';
import { createPuffin, createTutor, createZoom, createRaven } from './aircraft-more.js';
import { Seascape } from './seascape.js';
import { Splash } from './splash.js';
import { Wreck } from './wreck.js';
import { TOP } from './sim-sea.js';
import { Fx } from './fx.js';
import { createCockpit } from './cockpit.js';
import { createTruck, createBarge } from './targets.js';
import { SpaceTargets } from './space-targets.js';
import { LASER } from './sim-orbital.js';
import { GUNS, MISSILES, DEFAULT_LOADOUT } from './sim-battle.js';
import { BattleView } from './battle-view.js';
import { createThrusters, hasThrusters } from './thrusters.js';
import { WEAPONS } from './sim-weapons.js';
import { orbitSpeed, SPACE } from './sim-space.js';
import { Session } from './coop-menu.js';
import { cleanCode } from './net.js';
import { GOAL } from './duel.js';

const $ = id => document.getElementById(id), V3 = THREE.Vector3, Q = THREE.Quaternion, clamp = THREE.MathUtils.clamp;
const store = { get() { try { return JSON.parse(localStorage.getItem('salish') || '{}'); } catch { return {}; } }, set(o) { try { localStorage.setItem('salish', JSON.stringify(o)); } catch { } } };
const coarse = matchMedia('(pointer:coarse)').matches;
function guessQuality() {
  if (coarse) return (navigator.hardwareConcurrency || 4) >= 6 && (navigator.deviceMemory || 6) >= 6 ? 'med' : 'low';
  try { const g = document.createElement('canvas').getContext('webgl2'), e = g.getExtension('WEBGL_debug_renderer_info'), s = e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : ''; g.getExtension('WEBGL_lose_context')?.loseContext(); if (/swiftshader|llvmpipe|basic render/i.test(s)) return 'low'; if (/Intel|UHD|Iris/i.test(s) && !/Arc/i.test(s)) return 'med'; } catch { } return 'high';
}
const url = new URLSearchParams(location.search), auto = guessQuality();
const cfg = Object.assign({ role: 'host', foes: 'waves', arena: 'gulf', mission: 'scramble', aircraft: 'jet', time: 'golden', weather: '0.47', difficulty: 'normal', water: 'easy', start: 'yvr', quality: 'auto', control: 'keys', pitch: 'normal' }, store.get());
let forceQ = url.get('q'); const wantQ = () => forceQ || (cfg.quality === 'auto' ? auto : cfg.quality);

const MISSIONS = [
  ['scramble', 'NORAD scramble', 'Russian bombers are inbound from the Pacific with fighter escort. Strap in at YVR, light the burners and stop them.'],
  ['sea', 'Under the sea', 'The Puffin is a plane that swims. Dive in, meet orcas, whales and a giant octopus, fly through canyons and stone arches, then come up and take off again from the water.'],
  ['dogfight', 'Dogfight', 'Waves of Flankers over the Strait. Guns, missiles, flares, and no end to it.'],
  ['coop', 'Fly together', 'Two players in two Hornets, over the internet. Take on the bandits as a pair, fight each other 1 v 1, or just go sightseeing.'],
  ['trucks', 'Monster trucks', 'For little pilots. Shoot monster trucks at monster trucks. One button, no crashing.'],
  ['free', 'Free flight', 'Fighter, Snowbirds jet, Cessna, a plane that swims, rocket Starfighter or a spaceplane that reaches orbit. The fighters get drones and barges to shoot at, the spaceplane has lasers for targets in orbit, and strange ships to fight.']];
const TIPS = [['Winning the scramble', ''], ['The goal', 'Shoot down the escorts. The bombers then turn back, so leave them alone'], ['Climb', 'Full burner, nose about 20° up, level off near 18,000 ft'], ['First shot', 'Select AMRAAM on the way in. At weapons free, wait for the lock on one escort, fire, then switch target and fire again'], ['Missile warning', 'Burner off, flares twice, and turn hard until the missile is off your wingtip'], ['Close in', 'Sidewinder, 300 to 400 kt. Keep turning toward the nearest fighter'], ['Ammunition', 'Nothing reloads in the air. Land and stop to rearm']];
const STARTS = { orbit: ['In space, targets ahead (Raven)', -123.4, 49.0, 400000, 62], yvr: ['YVR runway 26L', -123.1604, 49.1847], yyj: ['Victoria airport, runway 27', -123.4116, 48.6508], bay: ['Over English Bay', -123.225, 49.292, 480, 95], vic: ['Over Victoria Harbour', -123.418, 48.395, 420, 52], gulf: ['Gulf Islands', -123.38, 48.93, 700, 170], howe: ['Howe Sound', -123.31, 49.42, 600, 12], pitt: ['Golden Ears', -122.66, 49.30, 1100, 40], delta: ['Delta farmland', -123.06, 49.075, 260, 100], lime: ['Lime Kiln Point: whales and a reef', -123.1550, 48.5166, 170, 149], lang: ['Over Langford', -123.5072, 48.3932, 340, 315] };
const OPTS = {
  role: ['Your part', { host: 'Host a flight', join: 'Join with a code' }], foes: ['What to do', { waves: 'Fight bandits', duel: '1 v 1 dogfight', none: 'Just fly' }],
  aircraft: ['Aircraft', { jet: 'CF-18 Hornet: fighter', tutor: 'CT-114 Tutor: Snowbirds jet', cessna: 'Cessna 172: small and slow', puffin: 'Puffin: flies and swims', zoom: 'CF-104X: edge of space', raven: 'Raven: flies to orbit, has lasers' }], start: ['Start', Object.fromEntries(Object.entries(STARTS).map(([k, v]) => [k, v[0]]))],
  time: ['Time of day', Object.fromEntries(Object.entries(TIMES).map(([k, v]) => [k, v.name]))], weather: ['Clouds', { '0.3': 'Clear', '0.47': 'Scattered', '0.58': 'Broken', '0.72': 'Overcast' }], difficulty: ['Opposition', { easy: 'Easy', normal: 'Normal', ace: 'Ace' }],
  water: ['Water', { easy: 'Easy: dive in at any speed', real: 'Realistic: land on it, or break up' }],
  quality: ['Graphics', { auto: `Auto (${{ low: 'low', med: 'medium', high: 'high' }[auto]})`, low: 'Low', med: 'Medium', high: 'High' }], control: ['Steering', { keys: 'Keyboard or gamepad', mouse: 'Mouse as stick' }], pitch: ['Pitch', { normal: 'Pull back to climb', invert: 'Inverted' }] };

let engine = new Engine($('gl'), wantQ()), world = new World(engine.r, engine.u, engine.q); const hud = new Hud($('hud')), audio = new GameAudio();
const cam = new THREE.PerspectiveCamera(60, 1, 2, 420000); cam.rotation.order = 'YXZ';
let joinCode = cleanCode(url.get('join')), coop = null;
if (joinCode) { cfg.mission = 'coop'; cfg.role = 'join'; }
let sim, input, fx, state = 'boot', view = 'cockpit', cockpit = null, cockKind = '', muted = false, last = 0, flash = 0, rumble = 0, barrier = 0, supersonic = false, ended = false, menuT = 0, landmarks = [], paused = false, startOpts = null, simT = 0, readyFn = null, camQ = new Q(), camD = 1, deathT = 0;
const models = new Map(), mslModels = new Map(), spaceT = new SpaceTargets(), battleV = new BattleView(), look = { yaw: 0, pitch: 0 };
const env = { get sunDir() { return engine.u.uSunDir.value; }, sunColor: new THREE.Color(), ambient: new THREE.Color(), get exposure() { return engine.exposure; }, fog: d => cam.position.y > 80000 ? 0 : 1 - Math.exp(-d * (engine.u.uMie.value * .9 + 9e-6)) };

function resize() { const w = innerWidth, h = innerHeight; engine.resize(w, h, devicePixelRatio || 1); hud.resize(w, h, Math.min(devicePixelRatio || 1, 2)); cam.aspect = w / h; }
function applyTime() { engine.setTime(cfg.time, +cfg.weather); }

/* ---------- menu ---------- */
const ARENAS = Object.fromEntries(['gulf', 'vic', 'bay', 'howe', 'pitt', 'lang'].map(k => [k, STARTS[k][0]])); OPTS.arena = ['Where', ARENAS];
const HARM = ['Damage', { easy: 'Light', normal: 'Normal', ace: 'Heavy' }];   // what difficulty means with nobody else in the sky
const DUEL_HELP = [['1 v 1', ''], ['The start', 'You meet head-on. Hold fire until you pass each other, then the fight is on'], ['A round', 'Being shot down or crashing gives the other player the point. Then you both start again with a fresh jet'], ['Winning', `First to ${GOAL}`], ['Weapons', 'Guns, Sidewinders and rockets'], ['Damage', 'Light: three missiles to bring a jet down, and more help with aiming. Normal and heavy: two. Heavy: fewer gun hits needed, less help'], ['Missile coming', 'Burner off, flares twice, and turn hard until it is off your wingtip']];
const hostsDuel = () => cfg.mission === 'coop' && cfg.role !== 'join' && cfg.foes === 'duel';
const seaHelp = () => [cfg.water === 'real' ? ['Getting in', 'Close the throttle (the air brakes open), touch down level below 108 kt (200 km/h), slow right down, then push the nose under. Any faster or steeper and it breaks up'] : ['Getting in', 'Fly into the water at any speed: it swims. Land gently and it floats instead; push the nose down to dive'], ['Getting out', 'Pull up to the surface. It floats like a boat: full throttle, and pull up at 82 kt to fly'], ['Under water', 'The controls stay the same, and let go to level out'], [coarse ? 'Sonar button' : 'Space (RT)', 'Calls the whales and dolphins over'], ['Sonar', 'Yellow marks are animals you have not met yet'], ['The deep', 'Past 60 m the light fades and your lamps come on. Look for glowing things']];
const SPACE_HELP = {
  zoom: [['Zoom climb', 'Level off near 10 km at full throttle until you are supersonic, then pull up steeply. The rocket lights by itself and burns for 75 seconds'], ['At the top', 'About 130 km, above the 100 km line, with thrusters instead of wings. You are too slow to stay, so hold the nose up on the way down']],
  raven: [['What an orbit is', 'Falling round the Earth. At 7.8 km/s sideways the ground curves away as fast as you drop, so you never land. Height only gets you out of the air'], ['Highest, lowest', 'The two ends of your path. Burn forwards and the far side of the path rises; burn backwards and it drops. Lowest above 100 km means you stay up'], ['Coming home', 'You do not point down. Turn backwards, slow by about 100 m/s half a lap before home, then let the air do the rest, belly first'], ['Speed in orbit', 'Time can go up to ×100 above 105 km. A lap takes about an hour and a half'], ['Simplified', 'The Earth does not turn under you here, so your path stays over the same places']],
};
function menu() {
  $('missions').innerHTML = MISSIONS.map(m => `<button class="m" data-m="${m[0]}" aria-pressed="${cfg.mission === m[0]}"><b>${m[1]}</b><span>${m[2]}</span></button>`).join('');
  const show = cfg.mission === 'coop' ? (cfg.role === 'join' ? ['role', 'quality', 'control', 'pitch'] : ['role', 'foes', ...(cfg.foes === 'duel' ? ['arena'] : []), 'difficulty', 'time', 'weather', 'quality', 'control', 'pitch']) : cfg.mission === 'trucks' ? ['time', 'weather', 'quality'] : cfg.mission === 'sea' ? ['water', 'time', 'weather', 'quality', 'control', 'pitch'] : cfg.mission === 'free' ? ['aircraft', ...(cfg.aircraft === 'puffin' ? ['water'] : cfg.aircraft === 'raven' ? ['difficulty'] : []), 'start', 'time', 'weather', 'quality', 'control', 'pitch'] : ['difficulty', 'time', 'weather', 'quality', 'control', 'pitch'];
  $('opts').innerHTML = show.filter(k => !(k === 'control' && coarse)).map(k => [k, k === 'difficulty' && hostsDuel() ? HARM : OPTS[k]]).map(([k, o]) => `<label>${o[0]}<select id="o-${k}">${Object.entries(o[1]).map(([v, t]) => `<option value="${v}"${String(cfg[k]) === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`).join('');
  if (cfg.mission === 'coop' && cfg.role === 'join') { $('opts').firstChild.insertAdjacentHTML('afterend', '<label>Code from your host<input id="code" type="text" maxlength="9" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="5 letters"></label>'); const i = $('code'); i.value = joinCode; i.oninput = () => { joinCode = cleanCode(i.value); }; i.onkeydown = e => { if (e.key === 'Enter') $('go').click(); }; }
  $('go').textContent = { coop: cfg.role === 'join' ? 'Join' : 'Host', scramble: 'Scramble', dogfight: 'Fight', free: 'Fly', trucks: 'Go!', sea: 'Dive' }[cfg.mission];
  $('help').innerHTML = (coarse ? [['Left thumb', 'Stick: pull down to climb'], ['Right slider', 'Throttle, top notch is afterburner'], ['Drag the sky', 'Look around'], ['Buttons', 'Guns, weapon (tap its name to switch), flares, target, view, brake']] : [['S / W', 'Pull up / push down (or arrow keys)'], ['A / D', 'Roll'], ['Q / E', 'Rudder'], ['Shift / F', 'Throttle up / down; full is afterburner'], ['Space', 'Guns'], ['M or Enter', 'Fire the selected weapon'], ['1 to 5', 'Sidewinder, AMRAAM, Maverick, rockets, monster trucks (Z: next)'], ['X', 'Flares'], ['T', 'Next target'], ['C', 'Change view'], ['Drag', 'Look around'], ['B, G, V', 'Brake, gear, flaps'], ['P', 'Pause'],
    ['Gamepad', ''], ['Left stick', 'Pitch and roll'], ['Right stick', 'Look around'], ['RB / LB', 'Throttle up / down'], ['RT', 'Guns'], ['A or ✕', 'Fire the selected weapon'], ['D-pad up', 'Next weapon'], ['B or ○', 'Flares'], ['X or □', 'Next target'], ['Y or △', 'Change view'], ['LT', 'Brake'], ['D-pad left, right', 'Rudder'], ['D-pad down', 'Gear'], ['Start', 'Pause']]).map(r => `<b>${r[0]}</b><span>${r[1]}</span>`).join('');
  const ex = [[coarse ? '×1 button' : '. and ,', coarse ? 'Speeds up time: ×2, ×4, ×10, then back to normal. The stick goes gentle meanwhile' : 'Time faster / slower: ×2, ×4, ×10. The stick goes gentle meanwhile (gamepad: press the right stick)']];
  if (cfg.mission === 'free') { const k = coarse ? 'AUTO button' : 'Z (D-pad up)'; ex.push(...({ tutor: [[coarse ? 'Smoke button' : 'Space (RT)', 'Display smoke on and off']], zoom: SPACE_HELP.zoom, raven: [['Straight to space', 'Set Start to In space. From a runway the autopilot needs about seven minutes to get there'], [k, 'Autopilot: fly to orbit, hold forwards, hold backwards, fly home. Moving the stick takes over'], ['Steering in space', coarse ? 'Stick left or right turns the nose that way and slides the ship along, up and down the same. No banking' : 'A and D (left stick) turn the nose left and right and slide the ship along, W and S the same up and down. Q and E (D-pad left, right) roll it on the spot. Nothing drags on you, and let go to stop'], ['Strange ships', 'NEXT SHIPS on the panel counts down to the next contact, about 20 seconds after a fight' + (coarse ? '' : ', and Y calls them at once') + '. They wait for the rocket to stop, and stay away while the autopilot flies you home. You are asked whether to engage. Say yes and it turns into a dogfight: the throttle sets your speed and the orbit waits. You come back to the same orbit afterwards'], ...(coarse ? [['In a fight', 'Brake button: boost. Gear button: next gun, then both together at half speed each. Time button: move power between guns, shields and engines. Pause to break off']] : [['In a fight', 'Tab (LT) boost, hold B and steer (right stick) to slide sideways, M (A) missile, Z next missile, G next gun (first one, then the other, then both at half speed), V both guns on and off, X (B) decoys, T next target, R match its speed, Backspace stop, 1 2 3 power to guns, shields or engines, 4 even, J break off']]), [coarse ? 'Laser button' : 'Space (RT)', 'Hold to fire the lasers, above 100 km. Targets turn up a few seconds after the engine goes quiet: old satellites, rocks, drones and now and then a flying saucer'], ...SPACE_HELP.raven] }[cfg.aircraft] || [])); }
  if (hostsDuel()) ex.push(...DUEL_HELP);
  if (cfg.mission === 'sea' || cfg.mission === 'free' && cfg.aircraft === 'puffin') ex.push(...seaHelp());
  $('help').innerHTML += ex.map(r => `<b>${r[0]}</b><span>${r[1]}</span>`).join('');
  if (cfg.mission === 'scramble') $('help').innerHTML += TIPS.map(r => `<b>${r[0]}</b><span>${r[1]}</span>`).join('');
}
$('missions').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; cfg.mission = b.dataset.m; store.set(cfg); menu(); $('missions').querySelector(`[data-m=${cfg.mission}]`).focus(); };
$('opts').onchange = e => { if (e.target.id === 'code') return; const k = e.target.id.slice(2); cfg[k] = e.target.value; if (k === 'start' && cfg.start === 'orbit') cfg.aircraft = 'raven'; else if (k === 'aircraft' && cfg.aircraft === 'raven') cfg.start = 'orbit'; else if (k === 'aircraft' && cfg.start === 'orbit') cfg.start = 'yvr'; store.set(cfg); if (k === 'start' || k === 'aircraft' || k === 'water' || k === 'foes') { menu(); $('o-' + k).focus(); } if (k === 'time' || k === 'weather') applyTime(); if (k === 'quality') forceQ = null; if (k === 'role') { menu(); $('o-role').focus(); } };   // graphics change when the flight starts
$('go').onclick = () => { audio.unlock(); audio.loadVoices(); begin(); if (coarse) { const p = document.documentElement.requestFullscreen?.(); p?.then?.(() => screen.orientation?.lock?.('landscape').catch(() => { })).catch(() => { }); } };
function showMenu() { const was = sim.coop; coop.leave(); sim.coop = null; if (was) applyTime(); state = 'menu'; hideAsk(); $('panel').classList.remove('arm'); $('menu').hidden = false; $('panel').hidden = true; input.setVisible(false); hud.clear(); audio.setPaused(true); clearModels(); if (cockpit) cockpit.object.visible = false; sim.player = null; menuT = 0; menu(); }

/** Swap renderer and scenery to the chosen graphics level, without reloading the page (sound and full screen survive). */
async function applyQuality() {
  state = 'boot'; $('veil').classList.remove('off'); $('vt').textContent = 'Applying graphics'; $('vs').textContent = ''; $('vb').style.width = '5%'; await new Promise(r => setTimeout(r, 60));
  clearModels(); if (cockpit) { engine.cockpitScene.remove(cockpit.object); cockpit.dispose?.(); cockpit = null; cockKind = ''; }
  const old = engine, cv = $('gl'), fresh = cv.cloneNode(false); cv.replaceWith(fresh); old.r.setAnimationLoop(null); old.r.dispose(); old.r.forceContextLoss();
  engine = new Engine(fresh, wantQ()); world = new World(engine.r, engine.u, engine.q); resize(); await world.init(p => { $('vb').style.width = p * 100 + '%'; }); applyTime(); landmarks = world.landmarks;
  sim.world = world; engine.sea?.dispose(); engine.splash?.dispose(); engine.sea = new Seascape(engine, world); engine.sea.attach(sim); engine.splash = new Splash(engine); engine.splash.attach(sim); wreck.clear(); wreck = new Wreck(engine); fx = new Fx({ quality: engine.qn }); fx.attach(sim); last = performance.now();
}

/* ---------- start ---------- */
function spawnFor(k) {
  const s = STARTS[k], [x, z] = world.LL(s[1], s[2]);
  if (s.length === 3) { let best = null, bd = 1e9; for (const r of world.runways) for (const e of [0, 1]) { const ax = e ? r[3] : r[0], az = e ? r[4] : r[1], d = Math.hypot(ax - x, az - z); if (d < bd) { bd = d; best = e ? [r[3], r[4], r[0], r[1]] : [r[0], r[1], r[3], r[4]]; } } const [ax, az, bx, bz] = best, L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L; return { x: ax + ux * 90, z: az + uz * 90, y: 0, heading: Math.atan2(ux, -uz), speed: 0, onGround: true }; }
  return { x, z, y: s[3], heading: s[4] * Math.PI / 180, speed: k === 'orbit' ? orbitSpeed(s[3]) : cfg.mission === 'sea' ? 100 : cfg.mission !== 'free' ? 230 : { cessna: 58, tutor: 140, puffin: 100 }[cfg.aircraft] || 230, onGround: false };
}
async function begin(co) {
  const setup = co?.link ? co : null; if (state === 'boot') return; if (cfg.mission === 'coop' && !setup) { $('menu').hidden = true; coop.open(cfg.role !== 'join', joinCode); return; } if (wantQ() !== engine.qn) { $('menu').hidden = true; $('panel').hidden = true; try { await applyQuality(); } catch (e) { console.error(e); location.reload(); return; } }
  const seaM = !setup && cfg.mission === 'sea', mode = setup ? 'coop' : seaM ? 'free' : cfg.mission, aircraft = seaM ? 'puffin' : mode === 'free' ? cfg.aircraft : 'jet', key = seaM ? 'lime' : mode === 'scramble' ? 'yvr' : mode === 'dogfight' ? 'gulf' : mode === 'trucks' ? 'delta' : setup ? (setup.duel ? setup.place : 'bay') : cfg.start, spawn = spawnFor(key === 'orbit' && aircraft !== 'raven' ? 'yvr' : key); if (mode === 'dogfight') spawn.y = 2300; if (setup) { spawn.y = setup.duel ? 2500 : 1200; if (!setup.host) { spawn.x -= 120; spawn.z += 70; } engine.setTime(setup.time, setup.weather); }
  startOpts = { mode, aircraft, spawn, difficulty: setup ? setup.difficulty : cfg.difficulty, link: setup?.link, realSea: aircraft === 'puffin' && cfg.water === 'real' }; paused = false; $('menu').hidden = true; $('panel').hidden = true; state = 'loading';
  $('veil').classList.remove('off'); $('vt').textContent = mode === 'scramble' ? 'Scramble, scramble, scramble' : mode === 'trucks' ? 'Loading monster trucks' : 'Preparing aircraft'; $('vs').textContent = mode === 'scramble' ? 'Unknown aircraft approaching Canadian airspace from the west. Vector to follow.' : setup ? `Your ${setup.duel ? 'opponent' : 'wingman'} is loading too` : mode === 'trucks' ? 'Vroom!' : STARTS[key][0];
  cam.position.set(spawn.x, spawn.onGround ? 8 : spawn.y, spawn.z); cam.quaternion.setFromEuler(new THREE.Euler(0, -spawn.heading, 0, 'YXZ')); let n = 0, t0 = performance.now(), pk = 1; if (aircraft === 'puffin') setTimeout(() => engine.warmSea(cam), 50);
  readyFn = () => { n++; pk = Math.max(pk, world.loading); $('vb').style.width = Math.round(100 * Math.max(.05, 1 - world.loading / pk)) + '%'; if ((n > 25 && world.loading < 2 && (startOpts.aircraft !== 'puffin' || engine.sea.prepare(startOpts.spawn.x, startOpts.spawn.z) === 0)) || performance.now() - t0 > 25000) { readyFn = null; launch(); } };
}
function launch() {
  clearModels(); const s = startOpts.spawn; if (s.onGround) s.y = world.heightAt(s.x, s.z); ended = extra = false; deathT = 0; flash = rumble = barrier = engine.wash = engine.lens = 0; engine.under = false; engine.splash.clear(); hang.on = false; hang.out = 9; wreck.clear(); supersonic = false; paused = false;
  sim.start({ ...startOpts, spawn: { ...s } }); if (sim.orbital) { audio.prepare(); spaceT.prepare(); battleV.prepare(); } hideAsk(); engine.laserLights(!!sim.orbital && !matchMedia('(prefers-reduced-motion:reduce)').matches); input.setAircraft(startOpts.aircraft); input.setKids(sim.kids); input.settings.mouse = cfg.control === 'mouse' && !coarse; input.settings.invertPitch = cfg.pitch === 'invert'; input.setVisible(true);
  if (cockKind !== startOpts.aircraft) { if (cockpit) { engine.cockpitScene.remove(cockpit.object); cockpit.dispose?.(); } cockpit = createCockpit(startOpts.aircraft, { quality: engine.qn }); cockKind = startOpts.aircraft; engine.cockpitScene.add(cockpit.object); }
  view = !sim.kids && !(s.y > SPACE) && startOpts.aircraft !== 'puffin' && (startOpts.aircraft !== 'cessna' || s.onGround) ? 'cockpit' : 'chase'; truckHold = 0; camQ.copy(sim.player.quat); camD = 1; engine.reset = 2; audio.setPaused(false); audio.setMuted(muted); state = 'play'; $('veil').classList.add('off'); last = performance.now();
}
/* ---------- strange ships: engage or not, and with what ---------- */
const glowHue = h => { if (engine.las) { engine.las.k = 1; if (engine.las.hue !== h) { engine.las.hue = h; for (const l of [...engine.las.l, engine.las.c]) l.color.setHex(h); } } };
const hideAsk = () => { $('ask').hidden = true; };
function showAsk(c) { const k = input.battleKeys; $('ask').innerHTML = `<b>Strange ships coming</b><span>${c.text}. Engage?</span><div><button id="yes">Engage${k.yes ? ` <kbd>${k.yes}</kbd>` : ''}</button><button id="no">Let them pass${k.no ? ` <kbd>${k.no}</kbd>` : ''}</button></div>`; $('ask').hidden = false; $('yes').onclick = () => { input.controls.answer = 1; }; $('no').onclick = () => { input.controls.answer = -1; }; }
/** Pick two guns and two missiles. The world waits meanwhile. */
function arm(go, no) {
  const L = { guns: [...(cfg.guns || DEFAULT_LOADOUT.guns)], missiles: [...(cfg.missiles || DEFAULT_LOADOUT.missiles)], both: !!cfg.both }; for (const [k, T] of [['guns', GUNS], ['missiles', MISSILES]]) { L[k] = L[k].filter(x => Object.hasOwn(T, x)); if (L[k].length !== 2) L[k] = [...DEFAULT_LOADOUT[k]]; }
  paused = true; audio.setPaused(true); const done = f => { paused = false; $('panel').hidden = true; $('panel').classList.remove('arm'); input.setVisible(true); audio.setPaused(false); last = performance.now(); f(); };
  panel('Choose your weapons', 'Two guns and two kinds of missile. Picking a third swaps out the oldest.', [], [['Launch', () => { cfg.guns = L.guns; cfg.missiles = L.missiles; cfg.both = L.both; store.set(cfg); sim.battle.loadout = L; done(() => go(L)); }], no ? ['Let them pass', () => done(no)] : ['Menu', () => { paused = false; $('panel').classList.remove('arm'); showMenu(); }]]);
  $('panel').classList.add('arm'); const draw = () => { $('pd').innerHTML = [['guns', 'Guns', GUNS], ['missiles', 'Missiles', MISSILES]].map(([k, t, T]) => `<h3>${t}</h3>` + Object.entries(T).map(([id, W]) => `<button class="w" data-k="${k}" data-w="${id}" aria-pressed="${L[k].includes(id)}"><b>${W.name}${W.n ? ` <i>${W.n}</i>` : ''}</b><span>${W.note}</span></button>`).join('') + (k === 'guns' ? `<button class="w wide" data-both aria-pressed="${L.both}"><b>Fire both guns together</b><span>Half as many rounds from each. You can still switch in the fight</span></button>` : '')).join(''); }; draw();
  $('pd').onclick = e => { if (e.target.closest('[data-both]')) { L.both = !L.both; draw(); $('pd').querySelector('[data-both]').focus({ preventScroll: true }); return; } const b = e.target.closest('[data-w]'); if (!b) return; const l = L[b.dataset.k], w = b.dataset.w; if (!l.includes(w)) { l.shift(); l.push(w); } draw(); $('pd').querySelector(`[data-w=${w}]`).focus({ preventScroll: true }); };
}
/** Gamepad in the weapon panel and after being shot down: D-pad or stick moves, A presses. */
let padWas = 0; function padPanel() {
  if (!sim?.battle) return; let g = null; try { g = [...navigator.getGamepads()].find(p => p && p.connected && p.mapping === 'standard'); } catch { } if (!g) return; const y = g.axes[1] || 0, b = i => g.buttons[i]?.pressed, now = (b(0) ? 1 : 0) | (b(12) || b(14) || y < -.6 ? 2 : 0) | (b(13) || b(15) || y > .6 ? 4 : 0), hit = now & ~padWas; padWas = now; if (!hit || $('panel').hidden) return;
  const l = [...$('panel').querySelectorAll('button')], i = Math.max(0, l.indexOf(document.activeElement)); if (hit & 1) l[i].click(); else l[(i + (hit & 4 ? 1 : l.length - 1)) % l.length].focus();
}
/* ---------- panels ---------- */
function panel(title, text, stats, buttons) { $('pt').textContent = title; $('pp').textContent = text; $('pd').innerHTML = stats.map(s => `<dt>${s[0]}</dt><dd>${s[1]}</dd>`).join(''); $('pb').innerHTML = ''; for (const [t, f] of buttons) { const b = document.createElement('button'); b.textContent = t; b.onclick = f; $('pb').append(b); } $('panel').hidden = false; input.setVisible(false); $('pb').firstChild.focus({ preventScroll: true }); }
function stats() { const m = sim.mission, r = []; if (sim.orbital?.hits) r.push(['Space targets hit', sim.orbital.hits]); if (sim.kids) r.push(['Monster trucks', sim.ground.count]); else if (sim.coop) { const c = sim.coop; if (c.duel) r.push(['You', c.mine], ['Opponent', c.theirs], ['First to', GOAL]); if (c.foes) r.push(['Wave', sim.wave], ['Team score', Math.round(sim.score)], ['Your kills', c.mine], ['Wingman\'s kills', c.theirs]); if (c.wing && c.ping) r.push(['Link delay', Math.round(c.ping * 1000) + ' ms']); } else if (sim.mode === 'dogfight') r.push(['Wave', sim.wave], ['Score', Math.round(sim.score)]); else if (m) r.push(['Score', Math.round(sim.score)], ['Escorts down', `${m.escorts.filter(p => !p.alive).length} of ${m.escorts.length}`], ['Bombers down', `${m.bombers.filter(p => !p.alive).length} of ${m.bombers.length}`]); r.push(['Flight time', `${Math.floor(simT / 60)}:${String(Math.floor(simT % 60)).padStart(2, '0')}`]); return r; }
function pause() { if (state !== 'play' || paused || ended) { if (paused) resume(); return; } paused = true; audio.setPaused(true); if (sim.coop) { sim.coop.away = true; panel('Paused', sim.coop.wing ? (sim.coop.duel ? 'Your aircraft circles safely. The fight goes on when you are back.' : 'Your aircraft circles safely while your wingman flies on.') : 'Your aircraft circles safely.', stats(), coop.buttons(resume)); return; } panel('Paused', '', stats(), [['Resume', resume], ...(sim.battle?.state === 'fight' ? [['Break off the fight', () => { sim.battle.leave(); resume(); }]] : []), ['Restart', begin], ['Menu', showMenu]]); }
function resume() { paused = false; $('panel').classList.remove('arm'); if (sim.battle?.state === 'arming') sim.battle.decline(); if (sim.coop) sim.coop.away = false; $('panel').hidden = true; input.setVisible(true); audio.setPaused(false); last = performance.now(); }
/** 1 v 1: somebody has won the match. Both aircraft circle, unhurt, until one of the two wants another. */
function duelEnd(won) { if (state !== 'play') return; const c = sim.coop; paused = true; c.away = true; audio.setPaused(true); panel(won ? 'You win' : 'You lose this one', `${Math.max(c.mine, c.theirs)} to ${Math.min(c.mine, c.theirs)}. ${won ? 'Well flown.' : 'Go again?'}`, stats(), [['Rematch', () => coop.rematch()], ['Menu', showMenu]]); }
/** After "Keep flying" the sortie ends with a landing or a crash; the mission itself stays won. */
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches; let push = 0, jolt = 0;
let wasPit = false, extra = false, landT = 0, wreck = null;
function finishExtra(down) { ended = true; extra = false; const h = sim.mission.stats.home; panel(down ? 'Aircraft lost' : h ? 'Welcome home' : 'Down safely', down ? downCause + ' The mission still counts as won.' : h ? 'Mission complete, and back on the ground at Vancouver. Landing bonus: 500.' : 'Mission complete, and safely on the ground.', stats(), [['Again', begin], ['Menu', showMenu]]); }
function finish(win, text) { if (ended) return; ended = true; panel(win ? 'Airspace secure' : 'Mission failed', text, stats(), win ? [['Keep flying', () => { $('panel').hidden = true; input.setVisible(true); ended = false; extra = true; landT = 0; }], ['Again', begin], ['Menu', showMenu]] : [['Try again', begin], ['Menu', showMenu]]); }

/* ---------- models ---------- */
const MAKE = { puffin: createPuffin, tutor: createTutor, zoom: createZoom, raven: createRaven, jet: AC.createJet, bandit: AC.createBandit, cessna: AC.createCessna, bear: AC.createBear };
let rcs = null, rcsKind = '';
const gModels = new Map(), SHAPE = { ir: [1, 1], radar: [1.15, 1.2], agm: [2.1, 0.85], rkt: [0.6, 0.5] };
function clearModels() { spaceT.clear(); battleV.clear(); if (rcs) { rcs.dispose(); rcs = null; rcsKind = ''; } for (const m of gModels.values()) { engine.objects.remove(m.object); m.dispose(); } gModels.clear(); for (const m of [...models.values(), ...mslModels.values()]) { engine.objects.remove(m.object); m.dispose?.(); } models.clear(); mslModels.clear(); }
function syncModels(dt) {
  const seen = new Set(); for (const p of sim.planes) { seen.add(p.id); let m = models.get(p.id); if (!m || m.kind !== p.kind) { if (m) { engine.objects.remove(m.object); m.dispose?.(); } const far = p !== sim.player; m = MAKE[p.kind]({ quality: far && engine.qn !== 'high' ? 'low' : engine.qn }); m.kind = p.kind; models.set(p.id, m); engine.objects.add(m.object); } const o = m.object; o.position.copy(p.pos); o.quaternion.copy(p.quat); o.visible = !!(p.alive || p.wreck || p.slide) && !(p === sim.player && view === 'cockpit') && !(p !== sim.player && engine.under) && o.position.distanceToSquared(cam.position) < 4e8; if (o.visible) m.update(dt, p, env); }
  for (const [id, m] of models) if (!seen.has(id)) { engine.objects.remove(m.object); m.dispose?.(); models.delete(id); }
  const ms = new Set(sim.missiles); for (const q of sim.missiles) { if (!q.alive) continue; let m = mslModels.get(q); if (!m) { m = AC.createMissile(); mslModels.set(q, m); engine.objects.add(m.object); } const sc = SHAPE[Object.keys(WEAPONS).find(k => WEAPONS[k] === q.w)] || SHAPE.ir; m.object.scale.set(sc[0], sc[0], sc[1]); m.object.visible = true; m.object.position.copy(q.pos); m.object.quaternion.copy(q.quat); m.update?.(dt, q, env); } for (const [q, m] of mslModels) if (!ms.has(q) || !q.alive) m.object.visible = false;
  spaceT.sync(engine.objects, sim.orbital, dt); battleV.sync(engine.objects, sim.battle, dt, cam, engine.exposure, engine.qn === 'low', view === 'cockpit');
  const me = sim.player; if (me && hasThrusters(me.kind)) { if (rcsKind !== me.kind) { rcs?.dispose(); rcs = createThrusters(me.kind); rcsKind = me.kind; engine.objects.add(rcs.object); } rcs.update(dt, me, env); }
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
  // Boost in a space battle: a kick, then a steady tremble, and the view stretches. Knocks shake it too.
  const on = sim.battle?.active && sim.battle.me.burning && p.alive ? 1 : 0; push += (on - push) * (1 - Math.exp(-dt * (on ? 7 : 4))); if (push < .002) push = 0; jolt *= Math.exp(-dt * 5.5); if (jolt < .01) jolt = 0; const ks = calm ? 0 : push * .0030 + jolt * .013, qx = (Math.sin(t * 67) + Math.sin(t * 103.7 + 1)) * ks, qy = (Math.sin(t * 79.1) + Math.sin(t * 121.3 + 2)) * ks, qr = Math.sin(t * 57.3) * ks * .8, wide = push * (calm ? 4 : 1);
  const jx = (Math.sin(t * 61) + Math.sin(t * 97.3)) * sh, jy = (Math.sin(t * 71.7) + Math.sin(t * 113)) * sh;
  if (view === 'cockpit') { _q.setFromEuler(_e.set(look.pitch + jy + qy - (cockKind !== 'cessna' ? .045 : 0), -look.yaw + jx + qx, qr)); cam.quaternion.copy(p.quat).multiply(_q); const e = cockpit?.eye || _v.set(0, 1, -4); cam.position.copy(p.pos).add(_v.copy(e).applyQuaternion(p.quat)); cam.fov = (land ? (coarse ? 54 : 60) : 78) + (calm ? wide : push * 9); }
  else { const k = 1 - Math.exp(-dt * (view === 'chase' ? 5.5 : 9)); camQ.slerp(p.quat, k); const sz = p.kind === 'cessna' ? .72 : 1, far = view === 'far' ? 2.3 : 1; camD += (1 + boost * .16 + push * .28 - camD) * (1 - Math.exp(-dt * (push ? 4 : 2))); _q.setFromEuler(_e.set(look.pitch * 1.2 - .055 + qy, -look.yaw * 1.6 + qx, qr)); cam.quaternion.copy(camQ).multiply(_q); cam.position.copy(p.pos).add(_v.set(jx * 20, 3.4 * sz * far + jy * 20, 17.5 * sz * far * camD).applyQuaternion(cam.quaternion)); cam.fov = (land ? 56 : 74) + clamp((p.speed - 180) / 60, 0, 6) * (p.kind === 'cessna' ? 0 : 1) + (calm ? wide : push * 13); }
  if (view !== 'cockpit' && sim.sea) hangBack(p, dt);
  const g = world.heightAt(cam.position.x, cam.position.z) + 1.6; if (medium(p, dt)) seaCam(p); else if (cam.position.y < (p.wet ? 1 : g)) cam.position.y = p.wet ? 1 : g; lens(); cam.updateProjectionMatrix();
}
/** At the plunge the camera drops back for a moment to watch the splash, then hurries down after the Puffin. */
const _q2 = new Q(), _m4 = new THREE.Matrix4(), UP = new V3(0, 1, 0), hang = { out: 9, side: 1, on: false, t: 0, p: new V3(), v: new V3(), prev: new V3() };
function hangBack(p, dt) {
  const c = cam.position; if (p.wet && !hang.on && sim.time - p.medT < .1 && !engine.under) { hang.on = true; hang.t = 0; hang.p.copy(hang.prev); hang.v.set(p.vel.x, 0, p.vel.z).multiplyScalar(.75); } if (!p.wet) hang.on = false;
  if (!p.wet && engine.under && hang.out > 8) { hang.out = 0; hang.side = Math.random() < .5 ? -1 : 1; const h = Math.hypot(p.vel.x, p.vel.z) || 1, fx = p.vel.x / h, fz = p.vel.z / h; hang.p.set(p.pos.x - fx * 19 - fz * 13 * hang.side, 3.0, p.pos.z - fz * 19 + fx * 13 * hang.side); hang.v.set(fx * 20, .4, fz * 20); } if (p.wet) hang.out = 9;
  if (hang.out < 1.9) { // breaking out: watch from just above the water, then chase
    hang.out += dt; hang.v.multiplyScalar(Math.exp(-dt * .8)); hang.p.addScaledVector(hang.v, dt); const u = clamp((hang.out - .70) / 1.2, 0, 1), k = u * u * u * (u * (u * 6 - 15) + 10); _v.set(p.pos.x, p.pos.y * .72 + .6, p.pos.z); _m4.lookAt(hang.p, _v, UP); _q2.setFromRotationMatrix(_m4); cam.quaternion.copy(_q2.slerp(cam.quaternion, k)); c.lerpVectors(hang.p, c, k); }
  if (hang.on) { hang.t += dt; hang.v.multiplyScalar(Math.exp(-dt * 3.4)); hang.p.addScaledVector(hang.v, dt); const lift = Math.sin(Math.min(hang.t / .95, 1) * Math.PI) * 1.2, ease = (a, b) => { const u = clamp((hang.t - a) / b, 0, 1); return u * u * (3 - 2 * u); }, k = ease(.62, .85), ky = ease(.50, .55); _v.copy(hang.p); _v.y = Math.max(_v.y, 2.6) + lift; { const y = _v.y + (Math.min(c.y, -1.2) - _v.y) * ky; c.lerpVectors(_v, c, k); c.y = y; } if (hang.t > 1.47) hang.on = false; }
  hang.prev.copy(c);
}
/** Which side of the surface the camera is on. It follows the Puffin through a moment later, so the splash is seen from outside, and never sits half in and half out. */
function medium(p, dt) {
  const E = engine, was = !!E.under, y = cam.position.y, t = sim.time - p.medT; let now = was; if (!sim.sea) now = false; else if (p.wet) now = view === 'cockpit' ? y < 0 : was || y < .2 && t > .12 || t > 1.5; else now = was && view === 'cockpit' && y < 0 && t < .55;
  if (now !== was) { E.under = now; E.reset = 2; E.wash = now ? .72 : .42; if (!now) { E.lens = 1; E.lensT = Math.random() * 9; } } else if (E.lens > 0) { E.lens = Math.max(0, E.lens - dt * .75); E.lensT += dt; } return now;
}
/** The camera changes sides with the Puffin: below the surface while it swims, and never inside rock. */
const _cp = { x: 0, y: 0, z: 0 }, _cn = { x: 0, y: 0, z: 0 };
function seaCam(p) {
  const B = world.sea, c = cam.position; if (c.y > TOP + .7) c.y = TOP + .7; if (view === 'cockpit') return;
  for (let i = 1; i < 6; i++) { const t = i / 5, x = p.pos.x + (c.x - p.pos.x) * t, y = p.pos.y + (c.y - p.pos.y) * t, z = p.pos.z + (c.z - p.pos.z) * t; if (y < B.bedAt(x, z) + 1.1) { const k = Math.max(.3, (i - 1) / 5); c.lerpVectors(p.pos, c, k); break; } }     // a wall behind: come closer
  _cp.x = c.x; _cp.y = c.y; _cp.z = c.z; B.push(_cp, 1.2, _cn); c.set(_cp.x, Math.min(_cp.y, TOP + .7), _cp.z);
}
/** See further from higher up. */
function lens() { const y = cam.position.y; if (engine.under) { cam.near = .5; cam.far = 1400; return; } cam.near = y > 12000 ? 4 : 2; cam.far = y > 12000 ? 420000 + 2.2 * y : 420000; }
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
  if (state === 'menu') { menuT += dt; engine.sea.life.visible = false; engine.under = false; const T = TOUR[Math.floor(menuT / 38) % TOUR.length], u = (menuT % 38), [x, z] = world.LL(T[0], T[1]), a = T[3] * Math.PI / 180; cam.fov = 50; lens(); cam.updateProjectionMatrix(); cam.position.set(x + Math.sin(a) * u * 52, T[2], z - Math.cos(a) * u * 52); cam.quaternion.setFromEuler(_e.set(-.10, -a - .12 + u * .004, .0)); if (u < dt * 2) engine.reset = 2; engine.render({ world, cam, dt }); }
  else if (state === 'loading') { engine.render({ world, cam, dt }); readyFn?.(); }
  else if (state === 'play') {
    padPanel();
    if (paused && !sim.coop) dt = 0; if (paused && sim.coop) sim.update(dt, {});
    if (!paused) { input.update(dt, sim); sim.update(dt, input.controls); if (sim.coop) for (let x = Math.min(raw / 1000 - dt, .4); x > .001; x -= .1) sim.update(Math.min(x, .1), input.controls); if (!ended) simT = sim.time; } const p = sim.player;
    camera(dt || 1e-3); syncModels(dt); engine.laserGlow(dt, p, LASER.mount); engine.wash = (engine.wash || 0) * Math.exp(-dt * 2.9); engine.sea.update(dt, sim, cam); wreck.update(dt); engine.splash.update(dt, p); env.sunColor.copy(engine.sunColor || env.sunColor); env.ambient.copy(engine.ambColor || env.ambient); if ((!paused || sim.coop) && !engine.under) fx.update(dt, sim, cam, env);
    const inC = view === 'cockpit' && (p.alive || !!p.slide); if (cockpit) { cockpit.object.visible = inC; if (inC) { cockpit.object.quaternion.copy(p.quat); cockpit.object.position.copy(cockpit.eye).applyQuaternion(p.quat).negate(); cockpit.setLook?.(look.yaw, look.pitch); cockpit.update(dt, p, { canopy: sim.mission ? sim.mission.canopy : 1, sim, env }); } }
    if (!p.alive && !p.slide && view === 'cockpit') { view = 'far'; wasPit = true; engine.reset = 2; } flash *= Math.exp(-dt * 2.2); engine.shadowObjs = view === 'truck' || p.agl < 700 && (view !== 'cockpit' || sim.ground.items.length > 0);
    engine.render({ world, cam, fx, dt, cockpit: inC, player: p, hit: Math.max(flash, p.alive ? clamp((.3 - p.health) * .8, 0, .25) : 0) });
    if (!paused) { hud.draw({ sim, camera: cam, dt, landmarks, input, view, glass: view === 'cockpit' && cockpit?.glass }); audio.pull = hud.pull; audio.update(dt, sim, cam, view); }
    if (!p.alive && !ended && !sim.coop) { deathT += dt; if (deathT > (wreck.l.length ? 4.2 : 2.6)) extra ? finishExtra(true) : finishDown(); }
    if (extra && !ended && !paused && p.alive && sim.mission?.stats.landed && (landT += dt) > 3.5) finishExtra(false);   // time to hear the tower
  }
  if (!url.has('noadapt') && state !== 'loading') engine.adapt(raw);
}
let downCause = ''; function finishDown() { if (sim.battle?.state === 'lost') { ended = true; const B = sim.battle; panel('Shot down', downCause, [['Ships destroyed', B.kills], ...stats()], [['Fight again', () => { $('panel').hidden = true; ended = false; deathT = 0; B.retry(); input.setVisible(true); }], ['Change weapons', () => { ended = false; deathT = 0; arm(() => B.retry()); }], ['Menu', showMenu]]); return; } if (sim.mode === 'free') { ended = true; panel(sim.player.slide ? 'Crash landing' : 'Aircraft lost', downCause, stats(), [['Fly again', begin], ['Menu', showMenu]]); } else finish(false, downCause); }

/* ---------- boot ---------- */
(async () => {
  try {
    resize(); addEventListener('resize', resize); await world.init(p => { $('vb').style.width = p * 100 + '%'; }); applyTime(); landmarks = world.landmarks;
    sim = new Sim(world); engine.sea = new Seascape(engine, world); engine.sea.attach(sim); engine.splash = new Splash(engine); engine.splash.attach(sim); wreck = new Wreck(engine); sim.on('breakup', q => { wreck.spawn(q, engine.splash); flash = .5; }); fx = new Fx({ quality: engine.qn }); fx.attach(sim); audio.attach(sim); sim.on('laser', () => glowHue(0xff1a08)); sim.on('bolt', (b) => glowHue([0xff1a08, 0x1a6cff, 0xff8a10][b.hue])); battleV.attach(sim); sim.on('boost', b => { if (b) jolt = Math.max(jolt, .85); }); sim.on('ram', (at, k) => { jolt = Math.max(jolt, .5 + k); flash = Math.max(flash, .5 * k); }); sim.on('hurt', (at, deep) => { jolt = Math.max(jolt, deep ? .45 : .16); });
    sim.on('contact', c => showAsk(c)); sim.on('contactGone', hideAsk); sim.on('engage', () => { hideAsk(); arm(l => sim.battle.begin(l), () => sim.battle.decline()); }); sim.on('battle', on => { engine.reset = 2; camQ.copy(sim.player.quat); if (on) hideAsk(); }); input = new Input($('game'), {}); input.setVisible(false);
    input.on('camera', () => { if (state !== 'play') return; const o = sim.ground.last; if (view === 'truck') view = 'chase'; else if ((sim.kids || view === 'far') && o?.alive) { view = 'truck'; truckHold = 2; tPos.copy(o.pos); tDir.set(Math.sin(o.heading), 0, -Math.cos(o.heading)); cam.position.copy(o.pos).addScaledVector(tDir, -34).y += 13; } else view = sim.kids ? (view === 'chase' ? 'far' : 'chase') : VIEWS[(VIEWS.indexOf(view) + 1) % 3]; engine.reset = 2; camQ.copy(sim.player.quat); }).on('pause', pause).on('mute', () => { muted = !muted; audio.setMuted(muted); }).on('hud', () => { hud.enabled = !hud.enabled; hud.clear(); }).on('map', () => hud.cycleRadar());
    sim.on('thud', o => { for (let i = 0; i < 16; i++) { const a = i / 16 * 6.28; fx.puff?.(o.pos.x + Math.sin(a) * 5, o.pos.y - 4, o.pos.z + Math.cos(a) * 5, Math.sin(a) * 15, 3 + Math.random() * 4, Math.cos(a) * 15, 1.7, 2, 9, .45, .55, 2, .6); } });
    sim.on('scrape', (p, kind, k) => { const c = Math.cos(p.heading), s = Math.sin(p.heading), n = kind === 'water' ? 12 : 3; for (let i = 0; i < n * (k > 2 ? 4 : 1); i++) { const a = i & 1 ? 1 : -1, w = 1 + Math.random() * 4, b = Math.random() * 14 - 3, x = p.pos.x + c * a * w - s * b, z = p.pos.z + s * a * w + c * b, y = p.groundY + .6, o = (5 + Math.random() * 9) * Math.min(k + .3, 1.6);
      if (kind === 'water') { const u = Math.random(); fx.mist(x, y, z, c * a * o * (.5 + u) + p.vel.x * .55, (2 + Math.random() * 8) * Math.min(k + .25, 1.4), s * a * o * (.5 + u) + p.vel.z * .55, .6 + Math.random() * .8, .7, 3 + u * 2.5, 1); } else { fx.puff(x, y, z, c * a * o * .5 + p.vel.x * .2, 2 + Math.random() * 3, s * a * o * .5 + p.vel.z * .2, 2 + Math.random() * 1.6, 1.4, 7, .4, .5, 1.2, .5); if (Math.random() < .5) fx.impact(x, y, z, 'ground'); } } });
    sim.on('rebase', () => { camQ.copy(sim.player.quat); engine.reset = 2; });
    sim.on('hit', pl => { if (pl === sim.player) { flash = .8; } }); sim.on('playerDown', c => { downCause = { ground: 'You hit the ground.', water: 'You went into the water.', building: 'You hit a building.', ditched: 'You came down on the water in one piece. The pilot is safe.', belly: 'You slid to a stop on the belly. The pilot is safe.' }[c] || (typeof c === 'string' && c.includes(' ') ? c : 'You were shot down.'); });
    sim.on('missionEnd', r => { const res = r?.result || r, m = sim.mission; if (res === 'success') setTimeout(() => { if (state === 'play' && sim.mission === m) finish(true, m.reason || 'The escort is down and the bombers have turned for home.'); }, 3500); else if (sim.player.alive) finish(false, m?.reason || 'The bombers reached Vancouver.'); });
    addEventListener('keydown', e => { if ((e.code === 'KeyP' || e.code === 'Escape') && paused) { e.stopImmediatePropagation(); resume(); } }, true); document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play' && !ended && !paused) pause(); });
    sim.on('duelEnd', duelEnd); sim.on('respawn', () => { if (sim.battle) view = wasPit ? 'cockpit' : view === 'far' ? 'chase' : view; else if (view !== 'truck' && (wasPit || !sim.coop?.duel)) view = 'cockpit'; wasPit = false; engine.reset = 2; camQ.copy(sim.player.quat); supersonic = false; flash = 0; });
    coop = new Session({ panel, menu: showMenu, fly: begin, times: TIMES, places: ARENAS, state: () => state, sim: () => sim, say: t => sim._emit('message', t), settings: () => ({ difficulty: cfg.difficulty, foes: cfg.foes === 'waves', duel: cfg.foes === 'duel', place: Object.hasOwn(ARENAS, cfg.arena) ? cfg.arena : 'gulf', time: cfg.time, weather: cfg.weather }) });
    window.__game = { coop, get engine() { return engine; }, get world() { return world; }, sim, input, cam, hud, audio, cfg, begin, get fx() { return fx; }, get state() { return state; }, get view() { return view; }, set view(v) { view = v; engine.reset = 2; } };
    showMenu(); const n0 = performance.now(), w = setInterval(() => { if (world.ready > 8 && world.loading < 4 || performance.now() - n0 > 15000) { clearInterval(w); $('veil').classList.add('off'); } }, 100); requestAnimationFrame(frame);
  } catch (e) { console.error(e); $('vt').textContent = 'Could not start'; $('vs').textContent = engine?.r ? 'Loading failed: ' + e.message + '. Reload to try again.' : 'This device does not support WebGL 2.'; }
})();

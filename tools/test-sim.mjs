// node tools/test-sim.mjs : headless checks for js/sim.js
import { register } from 'node:module';
const three = new URL('../vendor/three.module.min.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s,c,n){return s==='three'?{url:${JSON.stringify(three)},shortCircuit:true}:n(s,c)}`));
const { Sim, leadPoint, BULLET_SPEED } = await import('../js/sim.js');
const { Vector3 } = await import(three);

let seed = 7; Math.random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const DEG = Math.PI / 180, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
let fails = 0; const T0 = performance.now();
const check = (name, ok, info = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}  ${info}`); };
const f1 = (x) => x.toFixed(1), f2 = (x) => x.toFixed(2);

const flat = { heightAt: () => 5, isWater: () => false, obstacleAt: () => 5 };
const ridge = (x, z) => { // sharp ranges up to ~3200 m with valleys
  const n = (a, b) => 1 - Math.abs(Math.sin(a) * Math.cos(b));
  const h = 2100 * n(x / 3100, z / 4300) ** 2 + 800 * n(x / 1300 + 1, z / 1100) ** 2 + 300 * n(x / 420, z / 510 + 2);
  return Math.max(0, h);
};
const mountains = { heightAt: ridge, isWater: () => false, obstacleAt: ridge };
// Strait of Georgia stand-in: field at sea level, island ranges to the west, North Shore to the north.
const YVR = { x: -25000, z: -22400 };
const coast = { heightAt: (x, z) => {
  if (Math.abs(x - YVR.x) < 4000 && Math.abs(z - YVR.z) < 2500) return 4;
  if (x < -55000) return ridge(x, z) * 0.5; if (z < -38000) return ridge(x, z) * 0.6; return x > -29000 ? 10 : 0; } };
coast.isWater = (x, z) => coast.heightAt(x, z) === 0; coast.obstacleAt = coast.heightAt;

const ctl = (o = {}) => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0.7, boost: false, fire: false, missile: false, flare: false, cycleTarget: false, brake: false, gear: false, flaps: false, ...o });
const mk = (aircraft, spawn, world = flat, o = {}) => { const s = new Sim(world); s.start({ mode: 'free', aircraft, spawn, difficulty: 'normal', ...o }); return s; };
const run = (s, c, t, cb, dt = 1 / 60) => { for (let i = 0; i < t / dt; i++) { if (cb) cb(i * dt, c); s.update(dt, c); } };
const finite = (p) => Number.isFinite(p.pos.x + p.pos.y + p.pos.z + p.vel.x + p.vel.y + p.vel.z + p.quat.x + p.quat.w + p.g);

{ // hold
  for (const [k, v, th] of [['jet', 230, 0.7], ['cessna', 58, 0.8]]) {
    const s = mk(k, { x: 0, y: 1500, z: 0, heading: 1, speed: v }); let mg = 0; run(s, ctl({ throttle: th }), 60, (t) => { if (t > 2) mg = Math.max(mg, Math.abs(s.player.g - 1)); });
    const p = s.player; check(k + ' level hold 60 s', Math.abs(p.pos.y - 1500) < 60 && Math.abs(p.roll) < 0.05 && mg < 0.1, `dAlt ${f1(p.pos.y - 1500)} m, V ${f1(p.speed)}, dG ${f2(mg)}`);
  }
  const s = mk('jet', { x: 0, y: 2000, z: 0, speed: 230 }); let maxR = 0, last = 0;
  run(s, ctl({ roll: 1 }), 2, () => { maxR = Math.max(maxR, Math.abs(wrap(s.player.roll - last)) * 60); last = s.player.roll; });
  check('jet roll rate', maxR > 190 * DEG && maxR < 250 * DEG, f1(maxR / DEG) + ' deg/s');
  run(s, ctl(), 1); const r1 = s.player.roll; run(s, ctl(), 1.5); check('jet roll stops', Math.abs(wrap(s.player.roll - r1)) < 0.12, `drift ${f2(wrap(s.player.roll - r1) / DEG)} deg`);
  const b = mk('jet', { x: 0, y: 2000, z: 0, speed: 230 }); run(b, ctl({ roll: 0.6 }), 10, (t, c) => { c.roll = b.player.roll < 0.9 && t < 3 ? 0.6 : 0; });
  check('hands-off banked turn stays level', Math.abs(b.player.pos.y - 2000) < 80 && Math.abs(b.player.roll - 0.95) < 0.4, `bank ${f1(b.player.roll / DEG)} dAlt ${f1(b.player.pos.y - 2000)}`);
}
{ // climb, speeds
  const s = mk('jet', { x: 0, y: 500, z: 0, speed: 250 }); run(s, ctl({ throttle: 1 }), 20, (t, c) => { c.pitch = s.player.pitch < 0.7 && t < 5 ? 0.6 : 0; });
  check('jet AB climb', s.player.pos.y > 3200 && s.player.speed > 180, `${f1((s.player.pos.y - 500) / 20)} m/s avg, V ${f1(s.player.speed)}`);
  const m = mk('jet', { x: 0, y: 300, z: 0, speed: 230 }); run(m, ctl({ throttle: 1 }), 5); const a5 = m.player.speed; run(m, ctl({ throttle: 1 }), 85);
  check('jet AB Vmax low', m.player.mach > 1.25 && m.player.mach < 1.5, `M ${f2(m.player.mach)}, +${f1(a5 - 230)} m/s in 5 s`);
  const d = mk('jet', { x: 0, y: 300, z: 0, speed: 230 }); run(d, ctl({ throttle: 0.9 }), 90); check('jet mil Vmax low', d.player.speed > 260 && d.player.mach < 1, f1(d.player.speed));
  const c = mk('cessna', { x: 0, y: 500, z: 0, speed: 50 }); run(c, ctl({ throttle: 1 }), 60); check('cessna Vmax', c.player.speed > 58 && c.player.speed < 72, f1(c.player.speed));
}
{ // frame rate independence
  const end = []; for (const hz of [24, 60, 144]) { const s = mk('jet', { x: 0, y: 3000, z: 0, speed: 230 }); run(s, ctl({ roll: 0.4, pitch: 0.3 }), 4, null, 1 / hz); end.push(s.player.pos.clone()); }
  check('same path at 24/60/144 fps', end[0].distanceTo(end[1]) < 25 && end[2].distanceTo(end[1]) < 25, `${f1(end[0].distanceTo(end[1]))} / ${f1(end[2].distanceTo(end[1]))} m apart after 4 s`);
}
{ // let go of the stick after a pull: the nose stays put
  let worst = 0, coast = 0; for (const [v, stick, t] of [[230, 1, 0.6], [230, 0.5, 1], [230, 1, 1.5], [150, 0.6, 1], [320, 0.6, 1]]) {
    const s = mk('jet', { x: 0, y: 2000, z: 0, speed: v }), p = s.player; s.planes.length = 1; run(s, ctl(), 1); run(s, ctl({ pitch: stick }), t); const p0 = p.pitch; let hi = p0; run(s, ctl(), 3, () => { hi = Math.max(hi, p.pitch); worst = Math.max(worst, hi - p.pitch); }); coast = Math.max(coast, hi - p0);
  }
  check('nose stays where it is put', worst < 2 * DEG && coast < 6 * DEG, `drops back ${f1(worst / DEG)} deg, coasts ${f1(coast / DEG)} deg`);
}
{ // loop
  const s = mk('jet', { x: 0, y: 2000, z: 0, speed: 260 }); let q = 0, mb = 0, gm = 0, prev = s.player.quat.clone();
  run(s, ctl({ throttle: 1, pitch: 1 }), 18, () => { q += prev.angleTo(s.player.quat); prev.copy(s.player.quat); mb = Math.max(mb, Math.abs(s.player.slip)); gm = Math.max(gm, s.player.g); });
  check('loop without departure', q > 6.28 && mb < 0.05 && gm < 9.6, `turned ${f1(q / DEG)} deg, max slip ${f2(mb / DEG)}, max g ${f1(gm)}`);
  const v = mk('jet', { x: 0, y: 3000, z: 0, speed: 200 }); run(v, ctl({ throttle: 0 }), 40, (t, c) => { c.pitch = v.player.pitch < 1.45 && t < 8 ? 1 : 0; });
  check('vertical zoom recovers hands-off', v.player.alive && v.player.speed > 60 && Math.abs(v.player.aoa) < 0.4, `V ${f1(v.player.speed)} pitch ${f1(v.player.pitch / DEG)} alt ${f1(v.player.pos.y)}`);
}
for (const k of ['jet', 'cessna']) { // stall
  const s = mk(k, { x: 0, y: 3500, z: 0, speed: k === 'jet' ? 110 : 40 }); let st = 0, sv = 0, mr = 0;
  run(s, ctl({ throttle: 0 }), 45, (t, c) => { c.pitch = st ? 1 : clamp(-s.player.vel.y * 0.15, -0.2, 1); if (s.player.stall > 0.7 && !st) { st = t; sv = s.player.speed; } if (t > 5) mr = Math.max(mr, Math.abs(s.player.roll)); });
  const y = s.player.pos.y; let rec = -1; run(s, ctl({ throttle: 1 }), 15, (t, c) => { c.pitch = s.player.speed > (k === 'jet' ? 90 : 32) && s.player.vel.y < 0 ? 0.4 : 0; if (rec < 0 && s.player.stall < 0.1 && s.player.vel.y > -2 && s.player.speed > (k === 'jet' ? 75 : 28)) rec = t; });
  check(k + ' stall + recovery', st > 0 && rec >= 0 && rec < 12 && y - s.player.pos.y < 1200 && mr < 3, `stall V ${f1(sv)}, recovered ${f1(rec)} s, lost ${f1(y - s.player.pos.y)} m`);
}
{ // takeoff + landing cessna
  const s = mk('cessna', { x: 0, y: 5, z: 0, heading: 0, speed: 0, onGround: true }); let off = 0, td = null; s.on('touchdown', (f) => { td = f; });
  run(s, ctl({ throttle: 1 }), 40, (t, c) => { const p = s.player; if (!p.onGround && !off) off = -p.pos.z; c.pitch = p.onGround ? (p.speed > 27 ? 0.5 : 0) : clamp((0.12 - p.pitch) * 3, -0.4, 0.4); });
  check('cessna takeoff', off > 0 && s.player.agl > 60 && s.player.alive, `roll ${f1(off)} m, agl ${f1(s.player.agl)}`);
  run(s, ctl({ throttle: 0.25 }), 120, (t, c) => { const p = s.player; if (p.onGround) { c.throttle = 0; c.pitch = 0; c.brake = true; return; } if (t < 0.1) c.flaps = true; const vs = p.agl > 12 ? -2.2 : -0.7; c.pitch = clamp((vs - p.vel.y) * 0.12, -0.4, 0.5); c.throttle = clamp(0.45 + (32 - p.speed) * 0.08, 0, 1); });
  check('cessna landing', td !== null && s.player.alive && s.player.onGround && s.player.speed < 1, `touchdown ${f1(td || 0)} fpm`);
}
{ // jet takeoff + landing
  const s = mk('jet', { x: 0, y: 5, z: 0, heading: 0, speed: 0, onGround: true }); let off = 0, ov = 0, ot = 0, td = null; s.on('touchdown', (f) => { td = f; });
  run(s, ctl({ throttle: 1 }), 20, (t, c) => { const p = s.player; if (!p.onGround && !off) { off = -p.pos.z; ov = p.speed; ot = t; } c.pitch = p.onGround ? (p.speed > 72 ? 0.7 : 0) : p.pitch < 0.25 ? 0.2 : 0; });
  check('jet AB takeoff', ov > 72 && ov < 88 && off < 900 && s.player.gear === 0, `V ${f1(ov)}, ${f1(off)} m, ${f1(ot)} s, gear up`);
  run(s, ctl(), 160, (t, c) => { const p = s.player; if (p.onGround) { c.throttle = 0; c.pitch = 0; c.brake = true; return; } const v = p.agl > 500 ? 130 : 78, vs = p.agl > 500 ? -25 : p.agl > 25 ? -5 : -1.5; c.throttle = clamp(0.45 + (v - p.speed) * 0.03, 0, 0.9); c.brake = p.speed > v + 25; c.pitch = clamp((vs - p.vel.y) * 0.03, -0.3, 0.3); });
  check('jet landing, auto gear', td !== null && s.player.alive && s.player.onGround, `touchdown ${f1(td || 0)} fpm`);
  const w = { ...flat, isWater: () => true, heightAt: () => 0, obstacleAt: () => 0 }, cr = mk('jet', { x: 0, y: 300, z: 0, speed: 200 }, w); let cause = ''; cr.on('playerDown', (c) => { cause = c; });
  run(cr, ctl({ pitch: -0.4 }), 10); check('water crash', cause === 'water' && !cr.player.alive, cause);
}
{ // weapons
  let hit = 0, tof = 0; const N = 10;
  for (let k = 0; k < N; k++) {
    const s = mk('jet', { x: 0, y: 3000, z: 0, speed: 250 }, flat); const t = s._spawnFighter(1, 'drone', { x: (k - 5) * 100, y: 3000, z: -3000, heading: k * 0.6, speed: 200 }, 0); t.flares = 0;
    s.mission = { think: (p) => { p.ai.dx = Math.sin(k * 0.6); p.ai.dy = 0; p.ai.dz = -Math.cos(k * 0.6); p.ai.thr = 0.7; return true; }, preStep() {}, update() {}, onKill() {}, onAttack() {}, stats: { shots: 0, hits: 0, missilesFired: 0 } };
    s.on('kill', (p, by) => { if (by) { hit++; tof += s.time; } }); let shot = false;
    run(s, ctl(), 16, (tm, c) => { if (s.lock >= 1 && !shot) { c.missile = true; shot = true; } });
  }
  check('missile v non-maneuvering', hit >= 9, `${hit}/${N}, avg kill at ${f1(tof / Math.max(1, hit))} s`);
  const a = { pos: new Vector3(0, 0, 0), vel: new Vector3(0, 0, -200) }, b = { pos: new Vector3(0, 0, -900), vel: new Vector3(150, 0, -200) }, o = new Vector3(), t = leadPoint(a, b, BULLET_SPEED, o);
  check('leadPoint', Math.abs(t - 900 / Math.sqrt(BULLET_SPEED ** 2 - 150 ** 2)) < 1e-3 && Math.abs(o.x - 150 * t) < 0.01, `t ${f2(t)}`);
}

for (const [d, way, lo, hi] of [['normal', 'straight', 0.8, 1], ['normal', 'beam', 0, 0.5], ['normal', 'flares', 0, 0.45], ['ace', 'straight', 0.8, 1], ['ace', 'beam+flares', 0, 0.5]]) { // incoming
  let h = 0; const N = 60;
  for (let k = 0; k < N; k++) {
    const s = mk('jet', { x: 0, y: 3000, z: 0, speed: 240 }, flat, { difficulty: d }), b = s._spawnFighter(1, 'b', { x: 500, y: 3000, z: 2600 + k * 20, heading: 0, speed: 230 }, 0); b.ammo = 0; b.missiles = 1; s._launch(b, s.player); s.on('hit', () => { h++; });
    run(s, ctl(), 12, (t, c) => { const m = s.incoming[0]; if (!m) return; const R = m.pos.distanceTo(s.player.pos); if (way.includes('beam')) { c.throttle = 1; c.roll = s.player.roll < 1.35 ? 1 : 0; c.pitch = s.player.roll > 1 ? 1 : 0; } if (way.includes('flares') && R < 2000 && Math.random() < 0.02) c.flare = true; });
  }
  check(`missile at player, ${d}, ${way}`, h / N >= lo && h / N <= hi, `${h}/${N} hit`);
}

/** Simple stick-only autopilot flying the player at the target. */
const lp = new Vector3();
function pilot(s, c, o = {}) {
  const p = s.player, w = s.world, t = o.point || (s.target && s.target.pos); c.fire = false;
  let dx = -Math.sin(-p.heading), dy = 0, dz = -Math.cos(p.heading), R = 1e9;
  if (t) {
    dx = t.x - p.pos.x; dy = t.y - p.pos.y; dz = t.z - p.pos.z; R = Math.hypot(dx, dy, dz);
    if (!o.point && R < 1300 && leadPoint(p, s.target, BULLET_SPEED, lp) > 0) { dx = lp.x - p.pos.x; dy = lp.y - p.pos.y; dz = lp.z - p.pos.z; }
  }
  if (R < 450 && !o.point && s.target && s.target.kind === 'bear') dy += 400; // do not ram the bomber
  const L = Math.hypot(dx, dy, dz); dx /= L; dy /= L; dz /= L;
  const hv = Math.atan2(p.vel.x, -p.vel.z), hw = Math.atan2(dx, -dz), dh = clamp(wrap(hw - hv), -0.9, 0.9); let need = -1, top = 0;
  for (const h of [hv, hv + dh / 2, hv + dh]) for (let i = 1; i < 11; i++) { const d = p.speed * i * 0.9, g = w.heightAt(p.pos.x + Math.sin(h) * d, p.pos.z - Math.cos(h) * d); if (i < 7) top = Math.max(top, g); need = Math.max(need, Math.atan((g + 260 - p.pos.y) / d)); }
  const sg = p.vel.y / p.speed, loss = sg < 0 ? p.speed ** 2 / 32 * (1 - Math.sqrt(1 - sg * sg)) - p.vel.y * 2.2 : 0;
  if (p.pos.y - loss < top + 120) need = Math.max(need, 0.4);
  if (Math.asin(clamp(dy, -1, 1)) < need) { const g = Math.min(1.2, need + 0.1), l = Math.hypot(dx, dz) || 1; dx *= Math.cos(g) / l; dz *= Math.cos(g) / l; dy = Math.sin(g); }
  const a = p.ax, r = dx * a[0] + dy * a[1] + dz * a[2], u = dx * a[3] + dy * a[4] + dz * a[5], f = dx * a[6] + dy * a[7] + dz * a[8], ang = Math.acos(clamp(f, -1, 1));
  let phi = Math.atan2(r, u + (ang < 0.15 ? 0.06 : 0)); if (ang < 0.03) phi = clamp(-p.roll, -1, 1) * 0.3 + r * 2;
  c.roll = clamp(phi * 1.1, -1, 1); c.pitch = clamp((ang < 0.05 ? u * 6 : ang * 2.2 * Math.max(0, Math.cos(phi))), -0.3, 0.95);
  c.throttle = o.thr ?? (R > 2500 || p.speed < 210 ? 1 : 0.8);
  if (!o.hold && !o.point && s.target && s.target.hostile) {
    if (R < 1300 && (dx * a[6] + dy * a[7] + dz * a[8]) > 0.997) c.fire = true;
    if (s.lock >= 1 && R > 700 && !s.missiles.some((m) => m.owner === p && m.target)) c.missile = true;
  }
  if (s.incoming.length && s.incoming[0].pos.distanceTo(p.pos) < 1800 && Math.random() < 0.05) c.flare = true;
}
globalThis.__pilot = pilot;

for (const diff of ['easy', 'normal', 'ace']) { // 5 min dogfight over mountains
  const s = new Sim(mountains); let deaths = 0, bk = 0, nan = false, down = false, spawned = 0, causes = {}, minD = 0, near = 0, fr = 0, hits = 0;
  s.on('wave', () => { spawned += s.planes.filter((p) => p.team === 1).length; }); s.on('hit', (p) => { if (p === s.player) hits++; });
  s.on('playerDown', (c) => { deaths++; down = true; causes[c] = (causes[c] || 0) + 1; });
  const sp = { x: 0, y: 3600, z: 0, heading: 0.3, speed: 230 }; s.start({ mode: 'dogfight', aircraft: 'jet', spawn: sp, difficulty: diff });
  const c = ctl(); run(s, c, 300, () => {
    if (down) { down = false; s.respawn(sp); }
    pilot(s, c); for (const p of s.planes) if (!finite(p)) nan = true;
    let d = 1e9; for (const p of s.planes) if (p.team === 1 && p.alive) d = Math.min(d, p.pos.distanceTo(s.player.pos)); if (d < 1e9) { fr++; if (d < 4000) near++; }
  });
  const ter = s.stats.terrain; check(`dogfight ${diff} 5 min`, !nan && ter <= spawned * 0.1 && s.kills > 1, `spawned ${spawned}, terrain ${ter}, kills ${s.kills}, wave ${s.wave}, player deaths ${deaths} ${JSON.stringify(causes)}, hits taken ${hits}, <4 km ${f1(near / fr * 100)}%`);
}
{ // perf with 5 bandits
  const s = new Sim(mountains); s.start({ mode: 'dogfight', aircraft: 'jet', spawn: { x: 0, y: 3600, z: 0, speed: 230 }, difficulty: 'normal' }); s.wave = 8; s._waveT = 0.1;
  const c = ctl(); run(s, c, 5, () => pilot(s, c)); let tot = 0, n = 0, mx = 0; const cnt = s.planes.length;
  for (let i = 0; i < 3000; i++) { s.player.health = 1; for (const p of s.planes) p.health = 1; pilot(s, c); if (!s.player.alive) break; const t = performance.now(); s.update(1 / 60, c); const d = performance.now() - t; tot += d; mx = Math.max(mx, d); n++; }
  check('performance', tot / n < 1, `${(tot / n).toFixed(3)} ms avg, ${f2(mx)} max, ${n} frames, ${cnt} planes`);
}
for (const diff of ['easy', 'normal', 'ace']) for (let tries = 1, won = false; tries <= 8 && !won; tries++) { // full mission: a crude autopilot gets a few goes
  const s = new Sim(coast), log = [], ph = []; let end = '', air = 0, id = 0, nan = false; const verbose = process.argv.includes('-v');
  s.on('radio', (r) => log.push(`${f1(s.time)} ${r.from}: ${r.text}`)); s.on('phase', (p) => ph.push(`${p}@${f1(s.time)}`)); s.on('missionEnd', (r) => { end = r; });
  s.start({ mode: 'scramble', aircraft: 'jet', spawn: { ...YVR, y: 4, heading: 262 * DEG, speed: 0, onGround: true }, difficulty: diff });
  const c = ctl({ throttle: 0 }); let locked = false;
  run(s, c, 420, () => {
    const p = s.player, m = s.mission; if (!p.alive) return; if (diff === 'ace') p.health = 1; for (const q of s.planes) if (!finite(q)) nan = true;
    c.pitch = c.roll = 0; c.fire = false; if (m.phase === 'canopy') return;
    if (m.phase === 'rtb') { c.throttle = 0.7; return; }
    if (s.lock > 0 && s.target && !s.target.hostile) locked = true;
    if (p.onGround) { c.throttle = 1; c.pitch = p.speed > 74 ? 0.7 : 0; return; }
    if (!air) air = s.time;
    if (m.phase === 'takeoff' || p.agl < 150) { c.pitch = p.pitch < 0.25 ? 0.25 : 0; c.throttle = 1; return; }
    if (m.phase === 'vector') pilot(s, c, { point: m.waypoint.pos, thr: 1 });
    else pilot(s, c);
    if (m.phase === 'identify') id = id || s.time;
  });
  won = end === 'success'; if (!won && tries < 8) { console.log(`     (${diff} attempt ${tries}: ${s.mission.reason})`); continue; }
  check(`scramble ${diff} canopy to success`, end === 'success' && !nan && !locked && id - air > 45 && id - air < 95, `${end} ${s.mission.reason}; airborne ${f1(air)}, merge +${f1(id - air)} s; ${ph.join(' ')}; hp ${f2(s.player.health)}`);
  if (verbose) console.log('     ' + log.join('\n     '));
}
{ // ignore the bombers
  const s = new Sim(coast); let end = '', at = 0; s.on('missionEnd', (r) => { end = r; at = s.time; });
  s.start({ mode: 'scramble', aircraft: 'jet', spawn: { ...YVR, y: 4, heading: 262 * DEG, onGround: true }, difficulty: 'normal' });
  const c = ctl({ throttle: 1 }), pt = new Vector3(10000, 3000, 10000);
  run(s, c, 330, () => { const p = s.player; c.pitch = c.roll = 0; c.throttle = 1; if (p.onGround) c.pitch = p.speed > 74 ? 0.7 : 0; else if (p.agl < 150 && s.mission.phase === 'takeoff') c.pitch = p.pitch < 0.25 ? 0.25 : 0; else { pt.set(p.pos.x + 8000 * Math.sin(s.time / 20), 3000, p.pos.z + 8000 * Math.cos(s.time / 20)); if (p.pos.x < 0) pt.x = 20000; pilot(s, c, { point: pt, thr: 0.8 }); } });
  check('scramble bomber reaches city = failure', end === 'failure' && /Vancouver/.test(s.mission.reason) && s.player.alive, `${end} at ${f1(at)} s: ${s.mission.reason}`);
}
for (const [diff, lo, hi] of [['easy', 540, 800], ['normal', 330, 500], ['ace', 200, 300]]) { // time to win the fight: nobody is shot down
  const s = new Sim(coast), pt = new Vector3(); let end = 0, eng = 0, R = 0, m0 = -1; s.on('missionEnd', () => { end = s.time; }); s.on('phase', (p) => { if (p === 'engage') { eng = s.time; m0 = s.mission.margin; R = Math.min(...s.mission.escorts.map((e) => e.pos.distanceTo(s.player.pos))); } });
  s.start({ mode: 'scramble', aircraft: 'jet', spawn: { ...YVR, y: 4, heading: 262 * DEG, onGround: true }, difficulty: diff }); s._damage = () => {}; const c = ctl();
  for (let i = 0; i < 60000 && !end; i++) {
    const p = s.player, m = s.mission; c.pitch = c.roll = 0; c.throttle = m.phase === 'canopy' ? 0 : 1; if (p.onGround) c.pitch = p.speed > 74 ? 0.7 : 0; else if (m.phase === 'takeoff' || p.agl < 150) c.pitch = p.pitch < 0.25 ? 0.25 : 0;
    else pilot(s, c, { hold: true, point: /vector|identify/.test(m.phase) ? m.waypoint.pos : pt.set(10000 + 8000 * Math.sin(s.time / 20), 4000, 10000 + 8000 * Math.cos(s.time / 20)), thr: 1 }); c.fire = c.missile = false; s.update(1 / 60, c);
  }
  check(`scramble ${diff} time to fight`, end - eng > lo && end - eng < hi && m0 > 5000 && (diff === 'ace' || R > 2500), `${f1(end - eng)} s, escorts ${f1(R / 1000)} km away at weapons free`);
}
console.log(`${fails ? fails + ' FAILED' : 'ALL PASS'} in ${f1((performance.now() - T0) / 1000)} s`); process.exit(fails ? 1 : 0);

// node tools/test-space.mjs [a|b|c] : (letters run one part) the three extra aircraft, orbit mathematics, autopilot to orbit and back, time speed-up
import { register } from 'node:module';
const three = new URL('../vendor/three.module.min.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s,c,n){return s==='three'?{url:${JSON.stringify(three)},shortCircuit:true}:n(s,c)}`));
const { Sim } = await import('../js/sim.js');
const X = await import('../js/sim-space.js');
let seed = 7; Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
let fails = 0; const T0 = performance.now(), check = (n, ok, info = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}  ${info}`); };
const flat = { heightAt: () => 5, isWater: () => false, obstacleAt: () => 5 }, km = (m) => (m / 1000).toFixed(1);
const ctl = (o) => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0.7, ...o });
const mk = (aircraft, spawn, world = flat) => { const s = new Sim(world); s.log = []; s.on('message', (t) => s.log.push(t)); s.start({ mode: 'free', aircraft, spawn, difficulty: 'normal' }); return s; };
const run = (s, c, t, f, dt = 1 / 60) => { for (let i = 0; i < t / dt && s.player.alive; i++) { if (f && f(i * dt)) return i * dt; s.update(dt, c); } return -1; };
const air = { ...X.HOME, y: 3000, heading: 1.2, speed: 200 };

const part = process.argv[2], on = (k) => !part || part === k;
if (on('a')) { // frames
  const M = X.mapFrame(new Float64Array(9), 0, 0); for (let i = 0; i < 40000; i++) X.transport(M, 1000 * Math.sin(1), 1000 * Math.cos(1)); X.transport(M, (2 * Math.PI * X.RE - 4e7) * Math.sin(1), (2 * Math.PI * X.RE - 4e7) * Math.cos(1));
  check('once round the world ends where it began', Math.abs(M[4] - 1) < 1e-9 && Math.abs(M[0] - 1) < 1e-6, `U.y ${M[4]}`);
  const o = X.latLon(X.mapFrame(M, X.HOME.x, X.HOME.z)); check('YVR latitude and longitude', Math.abs(o.lat - 49.185) < 0.02 && Math.abs(o.lon + 123.18) < 0.03, `${o.lat.toFixed(3)} ${o.lon.toFixed(3)}`);
  const c = X.orbit(400000, X.orbitSpeed(400000), 0); check('400 km circle: 92.6 min, 7.67 km/s', Math.abs(c.period / 60 - 92.6) < 0.5 && Math.abs(c.ap - 4e5) < 10 && Math.abs(c.circ - 7668) < 12, `${(c.period / 60).toFixed(1)} min ${c.circ.toFixed(0)} m/s`);
}
if (on('a')) { // Tutor
  const s = mk('tutor', { ...air, y: 2000, speed: 150 }), p = s.player; run(s, ctl({ throttle: 1 }), 150); check('Tutor flat out', p.mach > 0.55 && p.mach < 0.78 && p.ab === 0 && !p.P.missiles, `M ${p.mach.toFixed(2)}`);
  const g = mk('tutor', { x: 0, z: 0, onGround: true, heading: 0 }), c = ctl({ throttle: 1 }), q = g.player; const t = run(g, c, 60, () => { c.pitch = q.speed > 50 ? 0.5 : 0; return !q.onGround && q.agl > 20; }); check('Tutor takes off', t > 0 && q.alive, `${t.toFixed(0)} s, ${Math.hypot(q.pos.x, q.pos.z).toFixed(0)} m`);
}
if (on('b')) { // CF-104X zoom: level at 11 km flat out, then pull to a steep climb and hold
  const s = mk('zoom', { ...air, y: 9800, speed: 300 }), p = s.player, c = ctl({ throttle: 1 }); let top = 0, m = 0, phase = 0; run(s, c, 620, () => { const g = Math.asin(p.vel.y / p.speed); if (p.mach > 2.1) phase = 1; c.pitch = phase && p.pos.y < 40000 ? Math.max(-1, Math.min(1, (0.98 - g) * 2.5)) : 0; top = Math.max(top, p.pos.y); m = Math.max(m, p.mach); return p.vel.y < 0 && p.pos.y < 25000 && phase; });
  check('CF-104X reaches the edge of space', top > 80000 && top < 140000 && p.alive, `top ${km(top)} km, M ${m.toFixed(1)}, alive ${p.alive} at ${km(p.pos.y)} km`); check('it cannot stay there', X.orbit(p.pos.y, Math.hypot(p.vel.x, p.vel.z), p.vel.y).pe < 0);
  run(s, ctl({ throttle: 0.3 }), 200, () => p.pos.y < 6000); check('and flies again below', p.alive && p.grip > 0.99, `${km(p.pos.y)} km, ${p.speed.toFixed(0)} m/s`);
}
if (on('a')) { // coasting orbit is steady
  const s = mk('raven', { x: 0, z: 0, y: 300000, heading: 1, speed: X.orbitSpeed(300000) }), p = s.player, c = ctl({ throttle: 0 }); s.battle.t = 1e9; let lo = 1e9, hi = 0, far = false, back = false, n = 0; const T = X.orbit(300000, X.orbitSpeed(300000), 0).period; s.warp = 100;
  run(s, c, T / 100 * 1.02, () => { lo = Math.min(lo, p.pos.y); hi = Math.max(hi, p.pos.y); if (p.far) far = true; if (far && !p.far) back = true; n++; });
  check('orbit stays round for a full turn', hi - lo < 300 && far && back, `${km(lo)} to ${km(hi)} km, left the map ${far}, came back ${back}`); check('and comes back over the start', X.homeDistance(p) < 9e5, `${km(X.homeDistance(p))} km from YVR`);
}
let orbiter = null;
if (on('c')) { // autopilot: runway to orbit
  const s = orbiter = mk('raven', { ...X.HOME, onGround: true, heading: 4.6 }), p = s.player, c = ctl({ throttle: 1 }); let gm = 0, qm = 0; s.setAuto('orbit');
  const t = run(s, c, 1500, () => { gm = Math.max(gm, p.g); qm = Math.max(qm, p.heat); return p.auto !== 'orbit'; }); const o = X.orbit(p.pos.y, Math.hypot(p.vel.x, p.vel.z), p.vel.y); run(s, c, 2);
  check('autopilot reaches orbit', t > 0 && o.pe > 150000 && o.ap < 400000 && p.throttle === 0, `${t.toFixed(0)} s, ${km(o.pe)} x ${km(o.ap)} km, fuel ${(p.fuel * 100).toFixed(0)}%, heat ${qm.toFixed(2)}, dv left ${X.deltaV(p).toFixed(0)}, throttle ${p.throttle}`);
}
if (on('c')) { // autopilot: orbit to home, then the pilot has it
  const s = orbiter, p = s.player, c = ctl({ throttle: 0 }); let heat = 0, g = 0, tm = 0; s.setAuto('home'); s.warp = 1; const t0 = s.time;
  const t = run(s, c, 9000, () => { heat = Math.max(heat, p.heat); g = Math.max(g, p.g); if (s.warp < 100) { const m = s._warpMax(); s.warp = m >= 100 ? 100 : m >= 10 ? 10 : m >= 4 ? 4 : 1; } return p.auto !== 'home'; });
  check('autopilot brings it home', t > 0 && p.alive && X.homeDistance(p) < 60000 && p.pos.y > 3000 && p.pos.y < 9500 && p.speed > 120 && !p.far, `${((s.time - t0) / 60).toFixed(0)} min, ${km(X.homeDistance(p))} km from YVR at ${km(p.pos.y)} km, ${p.speed.toFixed(0)} m/s, heat ${heat.toFixed(2)}, ${g.toFixed(1)} g, health ${p.health.toFixed(2)}`); console.log('     ', s.log.join(' | '));
}
if (on('b')) { // time speed-up
  const s = mk('jet', { ...air, y: 4000, speed: 230 }), p = s.player, c = ctl({ throttle: 0.75 }), t0 = s.time; c.time = 1; s.update(1 / 60, c); c.time = 1; s.update(1 / 60, c); c.time = 1; s.update(1 / 60, c); check('time steps 2, 4, 10', s.warp === 10); const x = p.pos.x, z = p.pos.z; c.pitch = -1; c.roll = 1; let g = 0, b = 0; run(s, c, 4, () => { g = Math.max(g, Math.abs(p.g)); b = Math.max(b, Math.abs(p.roll)); }); check('full stick at x10 is gentle', p.alive && b < 0.75 && g < 2.5, `max ${(b * 57.3).toFixed(0)} deg ${g.toFixed(1)} g; bank ${(p.roll * 57.3).toFixed(0)}, ${p.g.toFixed(1)} g, x${s.warp}`);
  run(s, c, 20); check('dives back to normal time before the ground', s.warp === 1 && s.log.some((t) => /Terrain|low/.test(t)), `agl ${p.agl.toFixed(0)}, ${s.log.at(-1)}`);
  const w = { heightAt: (x, z) => z < -40000 ? 5000 : 5, isWater: () => false }; w.obstacleAt = w.heightAt; const k = mk('cessna', { x: 0, z: 0, y: 2000, heading: 0, speed: 58 }, w), d = ctl({ throttle: 0.8 }); k.warp = 10; run(k, d, 90, () => k.warp === 1); check('mountain ahead ends it in time', k.player.alive && k.warp === 1 && k.player.pos.z > -40000 + 58 * 20, `${(k.player.pos.z + 40000).toFixed(0)} m short`);
  const f = new Sim(flat); f.start({ mode: 'dogfight', aircraft: 'jet', spawn: air, difficulty: 'normal' }); f.update(1 / 60, ctl({ time: 1 })); check('not in a dogfight', f.warp === 1);
}
if (on('b')) { const s = new Sim(flat); s.start({ mode: 'dogfight', aircraft: 'raven', spawn: air }); check('combat still means the CF-18', s.player.kind === 'jet'); }
console.log(`${fails ? fails + ' FAILED' : 'ALL PASS'} in ${((performance.now() - T0) / 1000).toFixed(1)} s`); process.exit(fails ? 1 : 0);

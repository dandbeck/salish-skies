// node tools/test-sea.mjs : the Puffin, the sea floor and the animals, with the real depth tiles
import { register } from 'node:module'; import { readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib';
const three = new URL('../vendor/three.module.min.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s,c,n){return s==='three'?{url:${JSON.stringify(three)},shortCircuit:true}:n(s,c)}`));
const { Sim } = await import('../js/sim.js'); const { Seabed } = await import('../js/seabed.js'); const { KINDS, TOP, SAFE, LIFTOFF } = await import('../js/sim-sea.js');
let seed = 5; Math.random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let fails = 0; const T0 = performance.now(), check = (n, ok, i = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}  ${i}`); }, f1 = (x) => x.toFixed(1);
const D = new URL('../data/', import.meta.url), packs = JSON.parse(readFileSync(new URL('packs.json', D))), where = new Map(); for (const k in packs) for (const [f, o, n] of packs[k]) where.set(f, [k, o, n]);
const load = async (p) => { const w = where.get(p); return w ? new Uint8Array(gunzipSync(readFileSync(new URL('pk/' + w[0], D)).subarray(w[1], w[1] + w[2]))) : null; };
// land wherever the survey says there is no water
const world = { heightAt: (x, z) => world.sea.depth(x, z) > 0.2 ? 0 : 3, isWater: (x, z) => world.heightAt(x, z) < 0.6 }; world.obstacleAt = world.heightAt; world.sea = new Seabed(world, load);
const TURN = { x: -29480, z: 33840 }; world.sea.ensure(TURN.x, TURN.z, 9000); while (!world.sea.ensure(TURN.x, TURN.z, 9000)) await new Promise((r) => setTimeout(r, 20));
const ctl = (o = {}) => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0.7, ...o }), mk = (spawn, aircraft = 'puffin', mode = 'free', realSea = false) => { const s = new Sim(world); s.ev = []; for (const k of ['breakup', 'liftoff', 'skim', 'skimEnd', 'splash', 'explode', 'playerDown', 'bump', 'spotted', 'message', 'belly']) s.on(k, (...a) => s.ev.push([k, ...a.map((v) => v && v.isVector3 ? v.clone() : v)])); s.start({ mode, aircraft, realSea, spawn: { ...TURN, z: TURN.z - 1500, y: 200, heading: 0, speed: 120, ...spawn } }); return s; };
const run = (s, c, t, cb) => { for (let i = 0; i < t * 60; i++) { if (cb && cb(i / 60, c) === false) return; s.update(1 / 60, c); } }, n = (s, k) => s.ev.filter((e) => e[0] === k).length;
const finite = (p) => Number.isFinite(p.pos.x + p.pos.y + p.pos.z + p.vel.length() + p.quat.x + p.quat.w);

{ // the real thing: Haro Strait is a few hundred metres deep, and the floor joins the shore
  let deep = 0, over = 0, us = performance.now(); for (let i = 0; i < 40000; i++) { const x = TURN.x + (i % 200 - 100) * 40, z = TURN.z + ((i / 200 | 0) - 100) * 40, y = world.sea.bedAt(x, z); deep = Math.min(deep, y); if (world.isWater(x, z) && y > 0) over++; } us = (performance.now() - us) / 40;
  check('sea floor', deep < -260 && deep > -520 && !over, `deepest ${f1(deep)} m, above water ${over}, ${us.toFixed(2)} us a sample`);
}
for (const [name, pitch, roll, v] of [['shallow', -0.15, 0, 110], ['steep and fast', -1.2, 0, 220], ['flat on its back', -0.4, 3, 150], ['wing first', -0.5, 1.5, 90]]) {
  const s = mk({}), p = s.player, { setHPR, derive } = await import('../js/sim-flight.js'); setHPR(p.quat, 0, pitch, roll); p.vel.set(0, Math.sin(pitch) * v, -Math.cos(pitch) * v); derive(p); let low = 0, bad = false, fast = 0, inAt = -1;
  run(s, ctl({ throttle: 0.6 }), 18, (t) => { if (p.wet && inAt < 0) inAt = t; if (p.wet) { low = Math.min(low, p.pos.y); if (t > inAt + 3) fast = Math.max(fast, p.speed); if (p.pos.y < world.sea.bedAt(p.pos.x, p.pos.z)) bad = true; } if (!finite(p)) bad = true; });
  check('dive in, ' + name, p.alive && p.wet && !bad && n(s, 'splash') >= 1 && !n(s, 'explode') && !n(s, 'playerDown') && fast < 60, `deepest ${f1(low)} m, ${f1(fast)} m/s after 3 s, roll ${f1(p.roll)}`);
}
{ // flat and fast: ploughs along the surface while it slows, and only then goes under; pulling up skips off again
  const go = (stick) => { const s = mk({ speed: 100 }), p = s.player; p.pos.y = 12; let t0 = -1, t1 = -1, v0 = 0, v1 = 0; run(s, ctl({ throttle: 0.6 }), 10, (t, c) => { c.pitch = p.skim ? stick : p.wet ? 0 : t0 > 0 ? 0 : p.vel.y > -6 ? -0.25 : 0; if (p.skim && t0 < 0) { t0 = t; v0 = p.speed; } if (p.wet && t1 < 0) { t1 = t; v1 = p.speed; } if (!finite(p)) t1 = -99; if (stick > 0 && t0 > 0 && t > t0 + 1.5) return false; }); return { s, p, t0, t1, v0, v1 }; };
  const a = go(0); check('ploughs in and slows', a.p.wet && a.t1 - a.t0 > 0.8 && a.t1 - a.t0 < 2.4 && a.v1 < a.v0 - 25, `${f1(a.t1 - a.t0)} s on the surface, ${f1(a.v0)} to ${f1(a.v1)} m/s`); const b = go(1); check('skips off when pulled up', !b.p.wet && !b.p.skim && b.p.pos.y > 3 && b.p.alive, `at ${f1(b.p.pos.y)} m`);
}
for (const real of [false, true]) { // up from below: it pops out, loses its speed, floats, and needs a run across the water to fly
  const s = mk({ wet: true, y: -30 }, 'puffin', 'free', real), p = s.player; let out = -1, peak = 0, slow = 99, off = -1, run0 = 0, x0 = 0, z0 = 0, fell = 0; run(s, ctl({ throttle: 1 }), 2);
  run(s, ctl({ throttle: 1 }), 40, (t, c) => { c.pitch = p.wet ? (p.pitch < 0.6 ? 1 : 0) : p.float ? (p.speed > LIFTOFF ? 0.5 : 0) : p.pitch > 0.2 ? 0 : 0.2; if (p.float && out < 0) { out = t; x0 = p.pos.x; z0 = p.pos.z; } if (p.float) { peak = Math.max(peak, p.pos.y); slow = Math.min(slow, p.speed); } if (out >= 0 && off < 0 && !p.float) { off = t; run0 = Math.hypot(p.pos.x - x0, p.pos.z - z0); } if (off > 0 && p.float) fell++; });
  check(`surfaces, runs and takes off (${real ? 'realistic' : 'easy'})`, out > 0 && peak < 3.2 && slow < 25 && off - out > 2.5 && off - out < 16 && !fell && p.pos.y > 40 && p.alive, `pops up ${f1(peak)} m, slows to ${f1(slow)} m/s, ${f1(off - out)} s and ${Math.round(run0)} m to lift off, then ${Math.round(p.pos.y)} m up`);
}
{ const s = mk({ wet: true, y: -8 }), p = s.player; run(s, ctl({ throttle: 0.15 }), 8, (t, c) => { c.pitch = 1; }); check('comes up gently when slow', p.float > 0 && p.speed < 12, `y ${f1(p.pos.y)}`); run(s, ctl({ throttle: 0 }), 12); check('sits on the water', p.speed < 1 && p.pos.y > -0.3 && p.pos.y < 0.9 && p.alive, `${f1(p.speed)} m/s`); run(s, ctl({ throttle: 0.4 }), 4, (t, c) => { c.pitch = -1; }); check('stick forward dives again', p.wet && p.pos.y < -3, `y ${f1(p.pos.y)}`); run(s, ctl({ throttle: 0 }), 12); check('stops and hangs there', p.speed < 1.5, `${f1(p.speed)} m/s`); }
{ // realistic: the way you arrive decides
  const { setHPR, derive } = await import('../js/sim-flight.js'), hit = (V, sink, pitch, roll) => { const s = mk({}, 'puffin', 'free', true), p = s.player; p.pos.y = 1.5; setHPR(p.quat, 0, pitch, roll); p.vel.set(0, -sink, -V); derive(p); run(s, ctl({ throttle: 0.2 }), 1.2); return { p, s, why: (s.ev.find((e) => e[0] === 'playerDown') || [])[1] || '' }; };
  const ok = hit(48, 1.5, 0.08, 0.05); check('realistic: a proper landing floats', ok.p.alive && ok.p.float > 0, `${f1(ok.p.speed)} m/s`);
  for (const [n, a, w] of [['at 290 km/h', [80, 3, 0, 0], /290 km\/h/], ['nose down', [50, 9, -0.3, 0], /steeply/], ['wing down', [48, 1.5, 0.05, 0.7], /wing/]]) { const r = hit(...a); check('realistic: breaks up ' + n, !r.p.alive && w.test(r.why) && n && r.s.ev.some((e) => e[0] === 'breakup'), r.why); }
  for (const [n, stick] of [['hands off', 0], ['with the stick pushed', -1]]) { const s = mk({}, 'puffin', 'free', true), p = s.player; p.pos.y = 7; p.vel.set(0, 0, -50); derive(p); let t1 = 0; run(s, ctl({ throttle: 0 }), 14, (t, c) => { c.pitch = p.float ? 0 : stick; if (p.float && !t1) t1 = t; }); check('realistic: settles ' + n, p.alive && t1 > 0, `after ${f1(t1)} s`); }
  { const bad = []; let n = 0, slow = 1e9, fast = 0; for (const y of [8, 20, 60, 170]) for (const V of [50, 70, 100]) for (const sink of [0, 4]) for (const thr of [0, 0.2]) { if (thr && (V > 60 || y > 60)) continue; const s = mk({}, 'puffin', 'free', true), p = s.player; p.pos.y = y; p.vel.set(0, -sink, -V); derive(p); let hit = 0; run(s, ctl({ throttle: thr }), 150, (t, c) => { if (p.float) { hit = s.player.inV; return false; } if (!p.alive) return false; }); n++; if (!p.alive) bad.push(`${y} m ${V} m/s sink ${sink} thr ${thr}: ${(s.ev.find((e) => e[0] === 'playerDown') || [])[1]}`); else if (hit) { slow = Math.min(slow, hit); fast = Math.max(fast, hit); } }
    // too fast and already on the water is the pilot's fault; anything with room to slow down must survive letting go
    const unfair = bad.filter((b) => !/^8 m (70|100)|^20 m 100/.test(b)); check('realistic: closing the throttle and letting go lands it', !unfair.length, `${n - bad.length} of ${n} land, touching at ${Math.round(slow * 3.6)} to ${Math.round(fast * 3.6)} km/h ${unfair.join(' | ')}`); }
  const e = mk({}), p = e.player; p.pos.y = 1.5; p.vel.set(0, -3, -80); derive(p); run(e, ctl({ throttle: 0.2 }), 4); check('easy: the same speed is fine', p.alive && p.wet);
  // a whole realistic flight: come down from 200 m, throttle back, flare, touch, slow, dive
  const s = mk({}, 'puffin', 'free', true), q = s.player; let touch = 0; run(s, ctl({ throttle: 0 }), 90, (t, c) => { if (q.wet) { c.pitch = 0; return false; } if (q.float) { touch ||= q.speed; c.throttle = 0; c.brake = true; c.pitch = q.speed < 24 ? -1 : 0; return; } const V = q.speed, want = q.pos.y > 25 ? -5 : q.pos.y > 6 ? -2.2 : -1.0; c.throttle = Math.min(1, Math.max(0, (47 - V) / 8 + 0.3)); c.pitch = Math.max(-0.4, Math.min(0.5, (want - q.vel.y) * 0.10)); });
  check('realistic: lands from 200 m and dives', q.alive && q.wet && touch > 30 && touch < SAFE.speed, `touched at ${Math.round(touch * 3.6)} km/h`);
}
{ // hands off at full speed for five minutes, turning now and then: never inside anything, never on land
  const s = mk({ wet: true, y: -40 }), p = s.player; let worst = 9, bad = 0, ashore = 0; run(s, ctl({ throttle: 1 }), 240, (t, c) => { c.roll = Math.sin(t * 0.21) * 0.8; c.pitch = Math.sin(t * 0.37) * 0.7 - 0.25; if (p.wet) { const g = p.pos.y - world.sea.bedAt(p.pos.x, p.pos.z); worst = Math.min(worst, g); if (g < 0) bad++; if (world.heightAt(p.pos.x, p.pos.z) > 0.6) ashore++; } if (!finite(p)) bad += 1e6; });
  check('four minutes of rough handling', p.alive && !bad && !ashore, `closest ${worst.toFixed(2)} m, bumps ${n(s, 'bump')}`);
}
{ // straight at the shore, near the surface
  const s = mk({ wet: true, y: -4 }), p = s.player; let bad = 0; run(s, ctl({ throttle: 0.9 }), 60, (t, c) => { c.yaw = 0; if (world.heightAt(p.pos.x, p.pos.z) > 0.6) bad++; }); check('swims along a beach', p.alive && !bad && finite(p), `ashore ${bad} frames, at ${f1(p.pos.y)} m`);
}
{ // arches: the way through is clear, the stone is not
  let n = 0, open_ = 0, solid = 0; const o = {}; for (let i = -145; i < -115; i++) for (let j = 130; j < 160; j++) { const a = world.sea.archIn(i, j); if (!a) continue; n++; if (!world.sea.push({ x: a.x, y: a.y + a.R * 0.55, z: a.z }, 1.9, o)) open_++; if (world.sea.push({ x: a.x, y: a.y + a.R + 1, z: a.z }, 1.9, o)) solid++; }
  check('arches', n > 40 && open_ > n * 0.9 && solid === n, `${n} in 48 square km, ${open_} open, ${solid} solid`);
}
{ // animals
  const s = mk({ wet: true, y: -25 }), p = s.player; let under = 0, far = 0, leaps = 0, hi = 0, m = 0, ms = 0; const was = new Map();
  run(s, ctl({ throttle: 0.4 }), 150, (t, c) => { c.roll = 0.35 * Math.sin(t * 0.1); const t0 = performance.now(); if (m++ % 10) return; for (const a of s.sea.list) { if (!a.g.placed) continue; if (a.pos.y < world.sea.bedAt(a.pos.x, a.pos.z) - 1) { under++; s.w = (s.w || {}); s.w[a.kind] = (s.w[a.kind] || 0) + 1; } if (a.leap === 2) hi = Math.max(hi, a.pos.y); if (a.leap === 2 && was.get(a) !== 2) leaps++; was.set(a, a.leap); if (!Number.isFinite(a.pos.x + a.pos.y + a.quat.x)) under += 1e6; } });
  const pl = s.sea.groups.filter((g) => g.placed); check('animals live near you', pl.length >= 9 && under < 40, `${pl.length} of ${s.sea.groups.length} groups placed, ${under} samples in the ground ${JSON.stringify(s.w || {})}, ${leaps} leaps up to ${f1(hi)} m`); check('whales leap clear of the water', leaps > 1 && hi > 1);
  const kinds = new Set(s.sea.list.map((a) => a.kind)); check('every kind is there', kinds.size === Object.keys(KINDS).length, [...kinds].join(' '));
}
{ // calling
  const s = mk({ wet: true, y: -25 }), p = s.player; run(s, ctl({ throttle: 0 }), 2); const d = () => Math.min(...s.sea.list.filter((a) => a.kind === 'orca').map((a) => a.pos.distanceTo(p.pos))); const d0 = d(); s.update(1 / 60, ctl({ throttle: 0, fire: true })); let best = 1e9; run(s, ctl({ throttle: 0 }), 25, () => { best = Math.min(best, d()); }); check('sonar brings the orcas over', best < 60, `from ${f1(d0)} to ${f1(best)} m, found ${[...s.sea.found].join(' ')}`);
}
{ // it is an ordinary little aircraft too: take off from a runway, come back down, stop
  const flat = { heightAt: () => 5, isWater: () => false, obstacleAt: () => 5 }, s = new Sim(flat); let down = '', fpm = 0; s.on('playerDown', (c) => { down = c; }); s.on('touchdown', (f) => { fpm = f; }); s.start({ mode: 'free', aircraft: 'puffin', spawn: { x: 0, z: 0, heading: 0, speed: 0, onGround: true } }); const p = s.player; let up = 0;
  run(s, ctl({ throttle: 1 }), 25, (t, c) => { c.pitch = p.speed > 44 && p.pitch < 0.2 ? 0.6 : 0; up = Math.max(up, p.agl); }); const V = p.speed; run(s, ctl({ throttle: 0.3 }), 160, (t, c) => { if (p.onGround) { c.throttle = 0; c.brake = true; c.pitch = 0; return; } c.throttle = Math.min(1, Math.max(0.05, (50 - p.speed) / 12 + 0.35)); const w = p.agl > 25 ? -5 : -1.6; c.pitch = Math.max(-0.4, Math.min(0.4, (w - p.vel.y) * 0.08)); });
  check('takes off and lands on a runway', up > 80 && V > 60 && p.onGround && p.speed < 1 && !down && !s.sea, `up to ${f1(up)} m, ${f1(V)} m/s, touchdown ${Math.round(fpm)} ft/min ${down}`);
}
{ // everything else still crashes or ditches, and only the Puffin has a sea
  const s = mk({ y: 60 }, 'tutor'), p = s.player; run(s, ctl({ throttle: 0.5 }), 20, (t, c) => { c.pitch = p.pitch > -0.5 ? -0.6 : 0; if (!p.alive) return false; }); check('a Tutor still cannot swim', !p.alive && !s.sea); const j = mk({}, 'puffin', 'dogfight'); check('dogfight still means the Hornet', j.player.kind === 'jet' && !j.sea);
}
console.log(fails ? fails + ' FAILED' : `ALL PASS in ${((performance.now() - T0) / 1000).toFixed(1)} s`); process.exit(fails ? 1 : 0);

// node tools/test-duel.mjs : 1 v 1. Two simulations joined by an in-memory link with delay, jitter and loss
import { register } from 'node:module';
const three = new URL('../vendor/three.module.min.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s,c,n){return s==='three'?{url:${JSON.stringify(three)},shortCircuit:true}:n(s,c)}`));
const { Sim } = await import('../js/sim.js'), { parse } = await import('../js/coop.js'), { Duel, GOAL } = await import('../js/duel.js');
let seed = 5; const rnd = Math.random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let fails = 0; const check = (n, ok, i = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}  ${i}`); };
const ctl = (o = {}) => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0.7, ...o });

function pair({ lat = 0.06, jit = 0.03, loss = 0.1, difficulty = 'normal', ground = 5 } = {}) {
  const P = { round: 1, now: 100, q: [], bad: 0, cut: false }, world = { heightAt: () => ground, isWater: () => false, obstacleAt: () => ground };
  const mk = (host) => {
    const side = {}, skew = host ? 0 : 500; side.log = []; side.over = [];
    side.make = () => new Duel({ host, round: P.round, clock: () => P.now + skew, send: (m, drop) => { if (P.cut || drop && rnd() < loss) return; P.q.push([P.now + lat + rnd() * jit + (rnd() < loss ? lat * 3 : 0), host ? 'g' : 'h', JSON.stringify(m)]); } });
    side.begin = () => { side.link = side.make(); side.sim.start({ mode: 'coop', aircraft: 'jet', difficulty, link: side.link, spawn: { x: host ? 1000 : 880, y: 2500, z: host ? 2000 : 2070, heading: 0, speed: 230 } }); side.c = ctl(); };
    side.sim = new Sim(world); side.sim.on('message', (m) => side.log.push(m)); side.sim.on('duelEnd', (w) => side.over.push(w)); side.begin(); return side;
  };
  P.h = mk(true); P.g = mk(false);
  P.step = (dt = 1 / 60) => { P.now += dt; const due = P.q.filter((x) => x[0] <= P.now); P.q = P.q.filter((x) => x[0] > P.now); for (const [, to, s] of due) { const m = parse(s); if (m) P[to].link.receive(m); else P.bad++; } P.h.sim.update(dt, P.h.c); P.g.sim.update(dt, P.g.c); };
  P.run = (t, cb) => { for (let i = 0; i < t * 60; i++) { if (cb?.(i / 60) === true) return true; P.step(); } return false; };
  P.fight = () => P.run(40, () => !P.h.link.tight && !P.g.link.tight && P.h.link.phase === 'live');
  P.kill = (S) => { S.sim._damage(S.sim.player, 3, 0, 0, 0, null); };
  return P;
}
const score = (S) => S.link.mine + ':' + S.link.theirs, said = (S, r) => S.log.some((m) => r.test(m));

for (const [name, A, B] of [['host', 'h', 'g'], ['guest', 'g', 'h']]) {          // everything must work the same from both seats
  const P = pair(), a = P[A], b = P[B]; P.run(4.2); const w = a.link.wing, d = a.sim.player.pos.distanceTo(b.sim.player.pos);
  check(name + ': meets the other head-on, same height', d > 3500 && d < 5300 && Math.abs(a.sim.player.pos.y - b.sim.player.pos.y) < 40 && a.sim.player.ax[6] * b.sim.player.ax[6] + a.sim.player.ax[8] * b.sim.player.ax[8] < -0.99 && w.pos.distanceTo(b.sim.player.pos) < 25, `${d.toFixed(0)} m apart, drawn ${w.pos.distanceTo(b.sim.player.pos).toFixed(1)} m off`);
  check(name + ': nobody else in the sky', a.sim.planes.length === 2 && w.team === 1 && w.hostile); a.c.fire = true; a.c.missile = true; P.run(0.5); a.c.fire = false;
  check(name + ': holds fire before the pass', a.sim.player.ammo === 578 && a.sim.player.stores.ir === 4 && said(a, /Weapons hold/) && a.link.shield() && a.sim.lock === 0);
  P.fight(); check(name + ': fight is on at the pass', said(a, /Fight's on/) && a.sim.player.pos.distanceTo(b.sim.player.pos) < 700 && a.sim.player.pos.distanceTo(b.sim.player.pos) > 100, `${a.sim.player.pos.distanceTo(b.sim.player.pos).toFixed(0)} m`);
  a.c.weapon = 'next'; P.run(0.1); const k1 = a.sim.player.wpn; a.c.weapon = 'next'; P.run(0.1); a.c.weapon = 2; P.run(0.1); check(name + ': Sidewinder and rockets only', k1 === 'rkt' && a.sim.player.wpn === 'ir' && !a.sim.player.stores.radar && !a.sim.player.stores.agm);
  // sit behind the other, wait for the lock, fire through the ordinary button
  const tail = (m) => { const q = a.sim.player, T = w, f = T.vel.clone().normalize(); q.pos.copy(T.pos).addScaledVector(f, -m); q.vel.copy(T.vel); q.quat.copy(T.quat); };
  P.run(4, () => { tail(900); return a.sim.lock >= 1; }); check(name + ': locks the other player', a.sim.target === w && a.sim.lock >= 1); a.c.missile = true; let warned = false; P.run(6, () => { tail(900); warned ||= b.sim.incoming.length > 0; return b.sim.player.health < 1; });
  check(name + ': missile warns, then hits', warned && Math.abs(b.sim.player.health - 0.5) < 1e-6 && a.sim.player.health === 1, b.sim.player.health);
  const ammo = a.sim.player.ammo; let t = 0; P.run(8, (x) => { t = x; tail(350); a.c.fire = true; return !b.sim.player.alive; }); a.c.fire = false; check(name + ': guns finish it', !b.sim.player.alive && a.sim.player.ammo < ammo, `${t.toFixed(1)} s, ${ammo - a.sim.player.ammo} rounds`);
  P.run(1); check(name + ': one point, both agree', score(a) === '1:0' && score(b) === '0:1' && said(a, /Opponent down. You 1, opponent 0/) && said(b, /You are down. You 0, opponent 1/), score(a) + ' / ' + score(b));
  a.sim._launch(a.sim.player, null); P.run(4); const q = a.sim.player, r = b.sim.player; check(name + ': fresh start for both', q.alive && r.alive && q.health === 1 && r.health === 1 && q.ammo === 578 && q.stores.ir === 4 && a.link.n === 2 && b.link.n === 2 && a.link.tight && q.pos.distanceTo(r.pos) > 3500 && !a.sim.missiles.length && !b.sim.missiles.length, `${q.pos.distanceTo(r.pos).toFixed(0)} m apart`);
  check(name + ': no message rejected', P.bad === 0);
}
{ // flares work against a person's missile
  let off = 0; for (let k = 0; k < 24; k++) { const P = pair({ loss: 0 }); P.fight(); const w = P.g.link.wing, m = P.g.sim._launch(P.g.sim.player, w); m.pos.copy(w.pos).addScaledVector(w.vel, -5); m.vel.copy(w.vel).multiplyScalar(1.5); m.age = 0.5; P.run(0.2); P.h.c.flare = true; P.run(0.3); if (m.target !== w) off++; }
  check('flares pull some missiles away, not all', off > 5 && off < 24, `${off} of 24`);
}
{ // late and stray messages
  const P = pair(); P.fight(); const q = P.h.sim.player; P.h.link.receive(parse(JSON.stringify({ t: 'dmg', r: 1, a: 2, n: 0 }))); P.h.link.receive(parse(JSON.stringify({ t: 'dmg', r: 9, a: 2, n: 1 }))); P.h.link.receive(parse(JSON.stringify({ t: 'merge', r: 1, n: 7, x: 0, y: 0, z: 0, h: 0, a: 9, b: 9 }))); P.h.link.receive(parse(JSON.stringify({ t: 'end', r: 1, a: 9, b: 0 }))); P.run(0.2);
  check('old hits and orders to the host are ignored', q.health === 1 && P.h.link.n === 1 && P.h.link.phase === 'live' && score(P.h) === '0:0');
  check('bad messages are dropped', ['{"t":"merge","r":1,"n":1,"x":0,"y":0,"z":null,"h":0,"a":0,"b":0}', '{"t":"merge","r":1,"n":1.5,"x":0,"y":0,"z":0,"h":0,"a":0,"b":0}', '{"t":"end","r":1,"a":-1,"b":0}', '{"t":"start","r":1,"d":"ace","f":false,"tm":"day","w":0.4,"x":true,"at":"<b>"}', '{"t":"start","r":1,"d":"ace","f":false,"tm":"day","w":0.4}'].every((s) => parse(s) === null));
}
{ // both down at once, pausing, then a whole match with the guest winning
  const P = pair({ loss: 0.2, lat: 0.12 }); P.fight(); P.kill(P.h); P.kill(P.g); P.run(2); check('both down: a point each', score(P.h) === '1:1' && score(P.g) === '1:1', score(P.h)); P.fight();
  P.g.link.away = true; P.run(0.5); P.h.sim._damage(P.h.link.wing, 3, 0, 0, 0, P.h.sim.player); P.run(3); check('a paused player cannot be hurt', P.g.sim.player.health === 1 && said(P.h, /has paused/) && P.h.link.wing.name === 'Paused');
  P.kill(P.h); P.run(9); check('the next round waits for them', P.h.link.n === 2 && !P.h.sim.player.alive); P.g.link.away = false; P.run(2); check('and starts when they are back', P.h.link.n === 3 && P.h.sim.player.alive && P.g.link.n === 3 && P.h.link.wing.name === 'Opponent', score(P.g));
  for (let i = 0; i < 6 && !P.g.over.length; i++) { P.fight(); P.kill(P.h); P.run(5); }
  check('match ends once, for both, with the same score', P.g.over.join() === 'true' && P.h.over.join() === 'false' && score(P.g) === GOAL + ':1' && score(P.h) === '1:' + GOAL, `${score(P.h)} / ${score(P.g)}`);
  P.run(6); check('no more rounds after that, all alive and safe', P.h.link.phase === 'over' && P.h.sim.player.alive && P.g.sim.player.alive && P.h.link.shield() && P.g.link.shield()); check('messages all valid', P.bad === 0);
  P.round = 2; P.h.begin(); P.g.begin(); P.run(6); check('a new match starts at nil', score(P.h) === '0:0' && P.h.link.n === 1 && P.g.link.n === 1 && P.g.sim.player.alive);
}
{ // leaving and coming back
  const P = pair(); P.fight(); P.kill(P.g); P.run(1); P.h.link.drop('Your opponent has left. Flying on alone'); P.run(5); check('left alone: flying, no enemies', P.h.sim.player.alive && P.h.sim.planes.length === 1 && !P.h.link.holdFire);
  P.kill(P.h); P.run(4); check('crash while alone: back in the air, no point', P.h.sim.player.alive); P.q.length = 0; P.h.link.expect(); P.g.begin(); P.run(8); check('a new opponent starts a new match', P.h.link.n === 1 && P.g.link.n === 1 && score(P.h) === '0:0' && P.h.link.wing.alive && P.g.link.wing.alive, score(P.h));
}
{ const P = pair({ ground: 3000 }); P.run(4.5); check('starts clear of mountains', P.h.sim.player.agl > 800 && P.g.sim.player.agl > 800, P.g.sim.player.agl.toFixed(0) + ' m above'); }
{ // computer-flown, rough line: points always match
  const P = pair({ difficulty: 'ace', loss: 0.2, lat: 0.12 }); let bad = 0;
  const fly = (S) => { const q = S.sim.player, T = S.sim.target; S.c.fire = S.sim.time % 3 < 1; S.c.missile = !!T && S.sim.lock >= 1 && S.sim.time % 4 < 0.05; S.c.flare = S.sim.incoming.length > 0 && S.sim.time % 1 < 0.03; if (!T) { S.c.pitch = q.pos.y < 1200 ? 0.3 : 0; S.c.roll = -q.roll * 0.5; return; } const d = T.pos.clone().sub(q.pos).normalize(), r = d.x * q.ax[0] + d.y * q.ax[1] + d.z * q.ax[2], u = d.x * q.ax[3] + d.y * q.ax[4] + d.z * q.ax[5]; S.c.roll = Math.max(-1, Math.min(1, Math.atan2(r, Math.max(u, 0.05)) * 1.2)); S.c.pitch = Math.max(-0.2, Math.min(1, u * 3 + 0.1)); if (q.pos.y < 900) { S.c.roll = -q.roll; S.c.pitch = 1; } };
  P.run(400, () => { fly(P.h); fly(P.g); for (const S of [P.h, P.g]) for (const p of S.sim.planes) if (!Number.isFinite(p.pos.x + p.pos.y + p.pos.z + p.vel.x + p.quat.w)) bad++; return P.h.over.length && P.g.over.length; });
  P.run(1); check('rough fight stays in step', !bad && P.bad === 0 && P.h.link.mine === P.g.link.theirs && P.h.link.theirs === P.g.link.mine && P.h.link.mine + P.h.link.theirs > 0, `${score(P.h)} / ${score(P.g)} after ${P.h.sim.time.toFixed(0)} s, round ${P.h.link.n}`);
  check('missile pool not leaking', [P.h, P.g].every((S) => S.sim.missiles.length + S.sim._mFree.length === 60));
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);

// node tools/test-coop.mjs : two simulations joined by an in-memory link with delay, jitter and loss
import { register } from 'node:module';
const three = new URL('../vendor/three.module.min.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s,c,n){return s==='three'?{url:${JSON.stringify(three)},shortCircuit:true}:n(s,c)}`));
const { Sim } = await import('../js/sim.js'), { Coop, parse, MAX_TEXT } = await import('../js/coop.js');
let seed = 11; const rnd = Math.random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let fails = 0; const check = (n, ok, i = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${n}  ${i}`); };
const world = { heightAt: () => 5, isWater: () => false, obstacleAt: () => 5 };
const ctl = (o = {}) => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0.7, ...o });

/** Host clock and guest clock differ by 500 s. State messages are lost at `loss`; the rest arrive late and out of order, as on an unordered reliable channel. */
function pair({ lat = 0.06, jit = 0.03, loss = 0.1, foes = true, difficulty = 'normal' } = {}) {
  const P = { now: 100, q: [], cut: false, bytes: 0, biggest: 0, bad: 0, log: [] };
  const mk = (host) => {
    const side = {}, skew = host ? 0 : 500;
    side.link = new Coop({ host, foes, clock: () => P.now + skew, send: (m, drop) => { if (P.cut || drop && rnd() < loss) return; const s = JSON.stringify(m); P.bytes += s.length; P.biggest = Math.max(P.biggest, s.length); P.q.push([P.now + lat + rnd() * jit + (rnd() < loss ? lat * 3 : 0), host ? 'g' : 'h', s]); } });
    side.sim = new Sim(world); side.ev = {}; for (const k of ['kill', 'message', 'wave', 'playerDown', 'respawn', 'incoming', 'explode']) side.sim.on(k, (a, b) => (side.ev[k] || (side.ev[k] = [])).push([a, b]));
    side.sim.start({ mode: 'coop', aircraft: 'jet', difficulty, link: side.link, spawn: { x: host ? 0 : 60, y: 2000, z: host ? 0 : 60, heading: 0, speed: 230 } }); side.c = ctl(); return side;
  };
  P.h = mk(true); P.g = mk(false); P.runH = P.runG = true;
  P.step = (dt = 1 / 60) => { P.now += dt; const due = P.q.filter((x) => x[0] <= P.now); P.q = P.q.filter((x) => x[0] > P.now); for (const [, to, s] of due) { const m = parse(s); if (m) P[to].link.receive(m); else P.bad++; } if (P.runH) P.h.sim.update(dt, P.h.c); if (P.runG) P.g.sim.update(dt, P.g.c); };
  P.run = (t, cb) => { for (let i = 0; i < t * 60; i++) { cb?.(i / 60); P.step(); } };
  return P;
}
const foesOf = (s) => s.planes.filter((p) => p.team === 1 && p.alive);
const at = (p, x, y, z) => p.pos.set(x, y, z);

{ // see each other
  const P = pair({ foes: false }); P.run(3); const hw = P.h.link.wing, gw = P.g.link.wing; check('both have a wingman', !!hw && !!gw);
  let e = 0, jump = 0, ang = 0, n = 0, lx = null; P.h.c.roll = 0.35; P.g.c.pitch = 0.3;
  P.run(20, (t) => { P.g.c.roll = Math.sin(t); P.g.c.pitch = 0.3 + 0.4 * Math.sin(t * 0.7); if (t < 1) return; const a = hw.pos.distanceTo(P.g.sim.player.pos); e += a; n++; const r = hw.pos.clone().sub(P.g.sim.player.pos); if (lx) jump = Math.max(jump, r.distanceTo(lx)); lx = r; ang = Math.max(ang, hw.quat.angleTo(P.g.sim.player.quat)); });
  check('wingman drawn where they are', e / n < 4 && jump < 2.5 && ang < 0.45, `mean error ${(e / n).toFixed(2)} m, worst frame-to-frame jump ${jump.toFixed(2)} m, worst attitude error ${(ang * 57.3).toFixed(0)} deg while manoeuvring`);
  check('no enemies when not wanted', !foesOf(P.h.sim).length && P.h.sim.wave === 0); check('all messages pass the checks', P.bad === 0); check('traffic', P.bytes / 23 / 2 < 12000, `${(P.bytes / 23 / 2 / 1024).toFixed(1)} KB/s each way`);
}
{ // waves, kills
  const P = pair(); P.run(18); const hf = foesOf(P.h.sim), gf = foesOf(P.g.sim);
  check('wave of two for a pair, same on both', hf.length === 2 && gf.length === 2 && P.g.sim.wave === 1 && P.g.ev.wave.length === 1, `${hf.length} / ${gf.length}`);
  check('bandits in the same place', hf.every((p) => { const q = P.g.link.foe.get(p.nid); return q && q.pos.distanceTo(p.pos) < 25; }), hf.map((p) => P.g.link.foe.get(p.nid)?.pos.distanceTo(p.pos).toFixed(1)).join(' '));
  // the guest shoots one down with a missile, fired through the normal path
  const T = P.g.link.foe.get(hf[0].nid), q = P.g.sim.player; hf[0].flares = 0; P.g.sim.target = T; q.wpn = 'ir'; const m = P.g.sim._launch(q, T); m.pos.copy(T.pos).addScaledVector(T.vel.clone().normalize(), -250); m.vel.copy(T.vel).multiplyScalar(1.8); m.age = 0.5; P.run(0.2); check('missile seen by the host', P.h.sim.missiles.some((x) => x.remote)); P.run(4);
  check('guest kill counts once on both', P.h.sim.kills === 1 && P.g.sim.kills === 1 && P.g.link.mine === 1 && P.h.link.theirs === 1 && P.h.link.mine === 0, `host ${P.h.sim.kills}, guest ${P.g.sim.kills}`);
  check('kill reported once each', P.h.ev.kill.length === 1 && P.g.ev.kill.length === 1 && P.g.ev.kill[0][1] === true && P.h.ev.kill[0][1] === false); check('score agrees', P.h.sim.score === P.g.sim.score && P.h.sim.score > 0, P.h.sim.score);
  // host kills the other; the wave ends for both
  P.g.sim.player.missiles = 0; P.g.sim.player.stores.ir = 0; P.g.sim.player.ammo = 5; const o = foesOf(P.h.sim)[0]; P.h.sim._damage(o, 3, 0, 0, 0, P.h.sim.player); P.run(2);
  check('wave cleared, guest rearmed', P.g.sim.player.stores.ir === 4 && P.g.sim.player.ammo === 578 && P.g.sim.kills === 2 && !foesOf(P.g.sim).length); P.run(8);
  check('next wave on both', P.h.sim.wave === 2 && P.g.sim.wave === 2 && foesOf(P.h.sim).length === 3 && foesOf(P.g.sim).length === 3, `wave ${P.g.sim.wave}, ${foesOf(P.g.sim).length} bandits`);
  P.run(20); check('bandits are shared out', new Set(P.h.sim.planes.filter((p) => p.team === 1 && p.alive).map((p) => p.ai.target)).size === 2 || foesOf(P.h.sim).length < 2);
  check('messages stay small', P.biggest < MAX_TEXT / 2, `${P.biggest} characters at most`); check('no message rejected', P.bad === 0);
}
{ // guns: guest bullets, through the ordinary trigger
  const P = pair({ loss: 0.05 }); P.run(16); const hb = foesOf(P.h.sim)[0]; let k = 0;
  P.run(8, () => { const T = P.g.link.foe.get(hb.nid), q = P.g.sim.player; if (!T || !T.alive) return; k++; const f = T.vel.clone().normalize(); q.pos.copy(T.pos).addScaledVector(f, -350); q.vel.copy(T.vel); q.quat.copy(T.quat); P.g.c.fire = true; });
  check('guest guns shoot a bandit down', P.h.sim.kills === 1 && P.g.link.mine === 1 && P.g.sim.player.ammo < 578, `after ${(k / 60).toFixed(1)} s`);
}
{ // damage to the guest, death, return
  const P = pair(); P.run(16); const f = foesOf(P.h.sim)[0]; P.h.sim._damage(P.h.link.wing, 0.3, 0, 0, 0, f); P.run(0.6);
  check('guest takes damage', Math.abs(P.g.sim.player.health - 0.7) < 1e-6 && P.h.sim.player.health === 1, P.g.sim.player.health); check('host sees it', Math.abs(P.h.link.wing.health - 0.7) < 0.02);
  const m = P.h.sim._launch(f, P.h.link.wing); m.pos.copy(P.h.link.wing.pos); m.pos.x += 1500; P.run(0.3); check('guest is warned of the missile', P.g.sim.incoming.length === 1 && P.g.ev.incoming?.[0][0] === true);
  for (let i = 0; i < 3; i++) { P.h.sim._damage(P.h.link.wing, 0.4, 0, 0, 0, f); } P.run(0.6); check('guest shot down once, host sees it', !P.g.sim.player.alive && P.g.ev.playerDown.length === 1 && !P.h.link.wing.alive);
  const before = P.h.sim.player.pos.clone(); P.run(4); check('guest back beside the host', P.g.sim.player.alive && P.h.link.wing.alive && P.g.ev.respawn.length === 1 && P.g.sim.player.pos.distanceTo(P.h.sim.player.pos) < 600, `${P.g.sim.player.pos.distanceTo(P.h.sim.player.pos).toFixed(0)} m`);
  check('host kept flying meanwhile', P.h.sim.player.alive && P.h.sim.player.pos.distanceTo(before) > 500); check('fresh aircraft', P.g.sim.player.health === 1 && P.g.sim.player.stores.radar === 4);
  P.h.link.safe = 0; P.h.sim._damage(P.h.sim.player, 3, 0, 0, 0, f); P.run(1); check('host down is seen by the guest', !P.g.link.wing.alive && P.g.sim.player.alive); P.run(4); check('host returns too', P.h.sim.player.alive && P.g.link.wing.alive);
}
{ // pause, long silence, leaving
  const P = pair(); P.run(16); P.h.link.away = true; const a = P.h.sim.player.pos.clone(); let low = 1e9; P.run(40, () => { low = Math.min(low, P.h.sim.player.pos.y); });
  check('paused host circles safely and the fight goes on', P.h.sim.player.alive && P.h.sim.player.health === 1 && low > 1200 && P.h.sim.player.pos.distanceTo(a) < 6500, `lowest ${low.toFixed(0)} m`);
  P.h.link.away = false; P.run(1); check('control returns', P.h.sim.player.alive && P.g.link.wing.alive);
  P.runH = false; P.run(5); check('silence is reported', P.g.ev.message.some((m) => m[0] === 'No signal from your wingman') && P.g.link.wing.pos.y > 100); P.runH = true; P.run(1); check('and its end', P.g.ev.message.some((m) => m[0] === 'Wingman is back with you'));
  P.cut = true; let gone = 0; P.g.link.onGone = () => gone++; P.run(22); check('lost link: both fly on alone', gone === 1 && P.g.link.solo && P.h.link.solo && !P.g.link.wing && !P.h.link.wing && P.g.sim.player.alive);
  P.run(14); check('guest gets waves of its own', P.g.link.host && foesOf(P.g.sim).length > 0 && foesOf(P.g.sim).every((p) => !p.remote), `${foesOf(P.g.sim).length} bandits, wave ${P.g.sim.wave}`);
}
{ // rejoin
  const P = pair(); P.run(14); P.h.link.drop('x'); P.run(1); P.h.link.expect(); const skew = 500;
  P.g.link = new Coop({ host: false, clock: () => P.now + skew, send: (m) => P.q.push([P.now + 0.05, 'h', JSON.stringify(m)]) }); P.g.sim.start({ mode: 'coop', aircraft: 'jet', difficulty: 'normal', link: P.g.link, spawn: { x: 60, y: 2000, z: 60, heading: 0, speed: 230 } }); P.run(4);
  check('a new wingman can join mid-flight', P.h.link.wing?.alive && P.g.link.wing?.alive && P.g.sim.player.pos.distanceTo(P.h.sim.player.pos) < 2500, `${P.g.sim.player.pos.distanceTo(P.h.sim.player.pos).toFixed(0)} m apart`); check('and sees the bandits', foesOf(P.g.sim).length === foesOf(P.h.sim).length);
}
{ // hostile input
  const good = { t: 's', r: 1, n: 1, c: 1, p: [0, 1000, 0, 0, 0, -200, 0, 0, 0, 1, 1, 0.5, 0, 0, 0, 1, 1], b: [], m: [], k: [0, 0, 0, 0, 0] }, S = (o) => JSON.stringify({ ...good, ...o });
  check('a good message passes', !!parse(S({}))); const bad = ['', 'x', '[]', 'null', '1', '{}', '{"t":"constructor"}', '{"t":"__proto__"}', S({ p: null }), S({ p: [1] }), S({ p: good.p.map(() => 'a') }), S({ p: good.p.map(() => 1e99) }), S({ p: [...good.p.slice(0, 6), 0, 0, 0, 0, ...good.p.slice(10)] }), S({ b: Array(99).fill([]) }), S({ b: [good.p] }), S({ m: [[1, 1.5, 0, 0, 0, 0, 0, 0, 0, 0, 0]] }), S({ m: [[1, 77, 0, 0, 0, 0, 0, 0, 0, 0, 0]] }), S({ k: 'x' }), S({ n: -1 }), '{"t":"dmg","a":-5}', '{"t":"dmg","a":null}', '{"t":"hit","id":1.5,"a":1}', '{"t":"start","r":1,"d":"<b>","f":true,"tm":"day","w":0.4}', '{"t":"start","r":1,"d":"ace","f":true,"tm":"<img src=x>","w":0.4}', 'a'.repeat(MAX_TEXT + 1), 42, null, new Uint8Array(4)];
  check('bad messages are dropped', bad.every((b) => parse(b) === null), bad.map((b, i) => parse(b) === null ? '' : i).join('')); check('extra fields are not kept', parse(S({ evil: '<script>' })).evil === undefined);
  const P = pair(); P.run(15); const f = foesOf(P.h.sim)[0]; P.h.link.receive(parse(JSON.stringify({ t: 'dmg', r: 1, a: 2 }))); P.h.link.receive(parse(JSON.stringify({ t: 'kill', r: 1, id: f.nid, by: 2, g: true }))); P.h.link.receive(parse(JSON.stringify({ t: 'clear', r: 1, n: 5 }))); P.h.link.receive(parse(JSON.stringify({ t: 'hit', r: 9, id: f.nid, a: 9 }))); P.run(0.2);
  check('a guest cannot give host orders', P.h.sim.player.health === 1 && f.alive && P.h.sim.kills === 0);
}
{ // two computer-flown minutes: nothing breaks
  const P = pair({ difficulty: 'ace', loss: 0.2, lat: 0.12 }); const fly = (S) => { const q = S.sim.player, T = S.sim.target; S.c.fire = S.sim.time % 3 < 0.5; S.c.missile = !!T && S.sim.lock >= 1 && S.sim.time % 4 < 0.05; S.c.flare = S.sim.incoming.length > 0 && S.sim.time % 1 < 0.03; if (!T) { S.c.pitch = q.pos.y < 1200 ? 0.3 : 0; S.c.roll = -q.roll * 0.5; return; } const d = T.pos.clone().sub(q.pos).normalize(), r = d.x * q.ax[0] + d.y * q.ax[1] + d.z * q.ax[2], u = d.x * q.ax[3] + d.y * q.ax[4] + d.z * q.ax[5]; S.c.roll = Math.max(-1, Math.min(1, Math.atan2(r, Math.max(u, 0.05)) * 1.2)); S.c.pitch = Math.max(-0.2, Math.min(1, u * 3 + 0.1)); if (q.pos.y < 700) { S.c.roll = -q.roll; S.c.pitch = 1; } };
  let bad = 0, diff = 0; P.run(150, () => { fly(P.h); fly(P.g); for (const S of [P.h, P.g]) for (const p of S.sim.planes) if (!Number.isFinite(p.pos.x + p.pos.y + p.pos.z + p.vel.x + p.quat.w)) bad++; }); P.run(3, () => { P.h.c = ctl(); P.g.c = ctl(); });
  diff = Math.abs(P.h.sim.kills - P.g.sim.kills); check('long rough fight stays in step', !bad && !diff && P.h.sim.wave === P.g.sim.wave && P.bad === 0, `wave ${P.h.sim.wave}, kills ${P.h.sim.kills} (host ${P.h.link.mine}, guest ${P.h.link.theirs}), deaths ${P.h.ev.playerDown?.length || 0}/${P.g.ev.playerDown?.length || 0}, biggest message ${P.biggest}`);
  check('bandit lists agree', foesOf(P.h.sim).map((p) => p.nid).sort().join() === foesOf(P.g.sim).map((p) => p.nid).sort().join()); check('missile pool not leaking', P.h.sim.missiles.length + P.h.sim._mFree.length === 60 && P.g.sim.missiles.length + P.g.sim._mFree.length === 60);
}
{ const s = new Sim(world); for (const mode of ['free', 'dogfight', 'trucks']) { s.start({ mode, aircraft: 'jet', spawn: { x: 0, y: 1500, z: 0, speed: 230 } }); for (let i = 0; i < 120; i++) s.update(1 / 60, ctl()); check(mode + ' has no link', s.coop === null && s.player.alive); } }
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);

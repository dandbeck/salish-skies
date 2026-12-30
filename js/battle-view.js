// Everything a space battle adds to the picture: the ships, the player's shield, missiles, decoys, and dust streaming past so
// that speed can be seen where there is nothing else to judge it by. Simulation: sim-battle.js. Sparks and flashes: fx.js.
import * as THREE from 'three';
import { createMissile } from './aircraft.js';
import { createAlien, prepareAliens, bubble } from './aliens.js';

const BOX = 420, DUST_VS = `attribute float aEnd, aK; uniform vec3 uOff, uVel; uniform float uH; varying float vA;
void main(){ vec3 p = mod( position - uOff + ${(BOX / 2).toFixed(1)}, ${BOX.toFixed(1)} ) - ${(BOX / 2).toFixed(1)}; float d = length( p ), s = length( uVel ); vA = aK * smoothstep( ${(BOX / 2).toFixed(1)}, 90., d ) * smoothstep( 6., 26., d ) * clamp( s / 60., .25, 1. ); p -= uVel * aEnd; vA *= aEnd > 0. ? .15 : 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4( p, 1. ); }`;
const DUST_FS = 'uniform float uGain; varying float vA; void main(){ gl_FragColor = vec4( vec3( .62, .74, .9 ) * vA * uGain, 0. ); }';
function dust(n) {
  const P = [], E = [], K = []; for (let i = 0; i < n; i++) { const p = [Math.random() * BOX, Math.random() * BOX, Math.random() * BOX], k = 0.35 + Math.random() * 0.65; for (const e of [0, 0.022]) { P.push(...p); E.push(e); K.push(k); } }
  const g = new THREE.BufferGeometry(), F = (k, a, s) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, s)); F('position', P, 3); F('aEnd', E, 1); F('aK', K, 1);
  const m = new THREE.ShaderMaterial({ uniforms: { uOff: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uGain: { value: 1 } }, vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  const o = new THREE.LineSegments(g, m); o.frustumCulled = false; o.renderOrder = 5; o.u = m.uniforms; return o;
}
const wrap = (v) => ((v % BOX) + BOX) % BOX;

export class BattleView {
  constructor() { this.foes = new Map(); this.rockets = new Map(); this.spores = []; this.dust = null; this.mine = null; this.k = 0; this.side = new THREE.Vector3(); }
  prepare() { prepareAliens(); }
  attach(sim) { sim.on('hurt', (at, deep) => { if (deep) return; const q = sim.player; this.side.subVectors(at, q.pos).normalize().applyQuaternion(q.quat.clone().invert()); this.k = 1; }); }
  sync(parent, battle, dt, cam, exposure, low) {
    if (!battle || !battle.active) { if (this.on) this.clear(); return; }
    if (!this.on) { this.on = true; this.dust ||= dust(low ? 260 : 620); this.mine ||= bubble('#58b4ff'); parent.add(this.dust, this.mine); this.k = 0; }
    const q = battle.sim.player, E = Math.min(1.1, Math.max(0.18, 1 / (exposure || 1)));
    for (const [o, m] of this.foes) if (!battle.foes.includes(o)) { m.dispose(); this.foes.delete(o); }
    for (const o of battle.foes) { let m = this.foes.get(o); if (!m) { m = createAlien(o); this.foes.set(o, m); parent.add(m.object); } m.update(dt, exposure); }
    for (const [r, m] of this.rockets) if (!r.alive) { m.dispose(); m.object.removeFromParent(); this.rockets.delete(r); }
    for (const r of battle.missiles) { if (r.foe) continue; let m = this.rockets.get(r); if (!m) { m = createMissile(); m.object.scale.setScalar(1.25 * r.M.size); this.rockets.set(r, m); parent.add(m.object); } m.object.position.copy(r.pos); m.object.quaternion.copy(r.quat); m.update?.(dt, r, null); }
    this.k *= Math.exp(-dt * 4.5); const s = this.mine; s.visible = this.k > 0.02 && q.alive; s.position.copy(q.pos); s.quaternion.copy(q.quat); s.scale.set(8.2, 5, 12); s.u.uK.value = this.k; s.u.uGain.value = E * 0.9; s.u.uDir.value.copy(this.side); s.u.uT.value += dt;
    const c = cam.position, u = this.dust.u; this.dust.position.copy(c); u.uOff.value.set(wrap(c.x), wrap(c.y), wrap(c.z)); u.uVel.value.copy(q.vel); u.uGain.value = E * 1.5;
  }
  clear() { this.on = false; for (const m of this.foes.values()) m.dispose(); this.foes.clear(); for (const m of this.rockets.values()) { m.dispose(); m.object.removeFromParent(); } this.rockets.clear(); this.dust?.removeFromParent(); this.mine?.removeFromParent(); }
}

// Everything a space battle adds to the picture: the ships, the player's shield, missiles, decoys, and dust streaming past so
// that speed can be seen where there is nothing else to judge it by. Simulation: sim-battle.js. Sparks and flashes: fx.js.
import * as THREE from 'three';
import { createMissile } from './aircraft.js';
import { createAlien, prepareAliens, bubble } from './aliens.js';

const BOX = 300, HALF = BOX / 2, DUST_VS = `attribute vec3 aP; attribute float aK; uniform vec3 uOff, uVel; uniform float uLong, uH; varying float vA; varying vec2 vQ;
void main(){ vec3 p = mod( aP - uOff + ${HALF.toFixed(1)}, ${BOX.toFixed(1)} ) - ${HALF.toFixed(1)}, l = uVel * ( .035 * uLong ); float s = length( l ); if ( s < .25 ) l = s > .01 ? l * .25 / s : vec3( 0., .25, 0. );
  vec3 a = ( modelViewMatrix * vec4( p, 1. ) ).xyz, d = mat3( modelViewMatrix ) * l, c = a + d * ( position.y - .5 ), n = cross( normalize( a ), normalize( d ) ); float m = length( n ), z = length( a ), px = 2. * z / ( projectionMatrix[1][1] * uH ), w = max( .045 * ( .6 + aK ), px * .8 );
  n = m > 1e-3 ? n / m : vec3( 1., 0., 0. ); c += n * position.x * w; vQ = position.xy; vA = ( .35 + .65 * aK ) * smoothstep( ${HALF.toFixed(1)}, ${(HALF * 0.45).toFixed(1)}, z ) * smoothstep( 3., 11., z ) * min( 1., .06 / ( px * .8 ) + .25 ); gl_Position = projectionMatrix * vec4( c, 1. ); }`;
const DUST_FS = 'uniform float uGain; varying float vA; varying vec2 vQ; void main(){ float a = ( 1. - abs( vQ.x ) ) * smoothstep( 0., .25, vQ.y ) * smoothstep( 1., .75, vQ.y ); gl_FragColor = vec4( vec3( .66, .78, .95 ) * a * vA * uGain, 0. ); }';
function dust(n) {
  const P = [], K = []; for (let i = 0; i < n; i++) { P.push(Math.random() * BOX, Math.random() * BOX, Math.random() * BOX); K.push(Math.random() ** 2); }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('aP', new THREE.InstancedBufferAttribute(new Float32Array(P), 3)); g.setAttribute('aK', new THREE.InstancedBufferAttribute(new Float32Array(K), 1)); g.instanceCount = n;
  const m = new THREE.ShaderMaterial({ uniforms: { uOff: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uGain: { value: 1 }, uLong: { value: 1 }, uH: { value: 800 } }, vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  const o = new THREE.Mesh(g, m), v2 = new THREE.Vector2(); o.frustumCulled = false; o.renderOrder = 5; o.u = m.uniforms; o.onBeforeRender = (r) => { const t = r.getRenderTarget(); m.uniforms.uH.value = t ? t.height : r.getDrawingBufferSize(v2).y; m.uniformsNeedUpdate = true; }; return o;
}
/** Rocks and ice hanging in space, the same ones over and over in a box that wraps round the camera. Only there to be flown past: they shrink out of the ship's way. */
const FIELD = 900;
function rocks(n) {
  const g = new THREE.IcosahedronGeometry(1, 1), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i), k = 0.78 + 0.32 * Math.abs(Math.sin(x * 5.1 + y * 3.7) * Math.cos(z * 4.3 + x * 2.2)); P.setXYZ(i, x * k * 1.2, y * k * 0.85, z * k); } g.computeVertexNormals();
  const o = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: '#8b857c', roughness: 0.95, flatShading: true, emissive: '#1a1b20' }), n); o.frustumCulled = false; o.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  o.it = Array.from({ length: n }, () => ({ p: new THREE.Vector3().random().multiplyScalar(FIELD), a: new THREE.Vector3().randomDirection(), w: Math.random() * 0.8 - 0.4, t: Math.random() * 6, s: 0.5 + 4.2 * Math.random() ** 3 })); const c = new THREE.Color(); o.it.forEach((e, i) => o.setColorAt(i, c.setScalar(0.55 + Math.random() * 0.75))); return o;
}
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _m = new THREE.Matrix4(), step = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function drift(o, cam, ship, dt) {
  const H = FIELD / 2, W = (v) => ((v % FIELD) + FIELD) % FIELD; o.position.copy(cam); for (let i = 0; i < o.it.length; i++) { const e = o.it[i]; e.t += dt * e.w; _p.set(W(e.p.x - cam.x + H) - H, W(e.p.y - cam.y + H) - H, W(e.p.z - cam.z + H) - H); const d = _p.length(), n = Math.hypot(_p.x + cam.x - ship.x, _p.y + cam.y - ship.y, _p.z + cam.z - ship.z); _s.setScalar(Math.max(1e-4, e.s * step(d, H, H * 0.8) * step(n, 9 + e.s, 20 + e.s) * step(d, 4, 12))); o.setMatrixAt(i, _m.compose(_p, _q.setFromAxisAngle(e.a, e.t), _s)); } o.instanceMatrix.needsUpdate = true;
}
const wrap = (v) => ((v % BOX) + BOX) % BOX;

export class BattleView {
  constructor() { this.foes = new Map(); this.rockets = new Map(); this.spores = []; this.dust = null; this.mine = null; this.low = 1; this.side = new THREE.Vector3(); this.col = [new THREE.Color('#c4deff'), new THREE.Color('#ffb98a')]; }
  prepare() { prepareAliens(); }
  attach(sim) {
    sim.on('hurt', (at, deep, side, took) => { if (!(took > 0) || !this.mine) return; const q = sim.player, m = this.mine, H = m.u.uHit.value; let h = H[0]; for (const x of H) if (x.w < h.w) h = x; const d = this.side.subVectors(at, q.pos).applyQuaternion(q.quat.clone().invert()).divide(m.scale).normalize(); h.set(d.x, d.y, d.z, Math.max(...H.map((x) => x.w)) > 0.55 ? 0.7 : 1); this.low = sim.battle.me.sh[side] / 100; });
  }
  sync(parent, battle, dt, cam, exposure, low, inside) {
    if (!battle || !battle.active) { if (this.on) this.clear(); return; }
    if (!this.on) { this.on = true; this.dust ||= dust(low ? 900 : 2000); this.rock ||= rocks(low ? 110 : 190); parent.add(this.rock); if (!this.mine) { this.mine = bubble('#5aa8ff'); this.mine.scale.set(9.2, 5.6, 13); } for (const h of this.mine.u.uHit.value) h.w = 0; parent.add(this.dust, this.mine); }
    const q = battle.sim.player, E = Math.min(1.1, Math.max(0.18, 1 / (exposure || 1)));
    for (const [o, m] of this.foes) if (!battle.foes.includes(o)) { m.dispose(); this.foes.delete(o); }
    for (const o of battle.foes) { let m = this.foes.get(o); if (!m) { m = createAlien(o); this.foes.set(o, m); parent.add(m.object); } m.update(dt, exposure); }
    for (const [r, m] of this.rockets) if (!r.alive) { m.dispose(); m.object.removeFromParent(); this.rockets.delete(r); }
    for (const r of battle.missiles) { if (r.foe) continue; let m = this.rockets.get(r); if (!m) { m = createMissile(); m.object.scale.setScalar(1.25 * r.M.size); this.rockets.set(r, m); parent.add(m.object); } m.object.position.copy(r.pos); m.object.quaternion.copy(r.quat); m.update?.(dt, r, null); }
    const s = this.mine; let top = 0; for (const h of s.u.uHit.value) { h.w = Math.max(0, h.w - dt * (0.5 + 1.3 * h.w)); top = Math.max(top, h.w); } s.visible = top > 0.01 && q.alive; s.position.set(0, 0.5, -1.6).applyQuaternion(q.quat).add(q.pos); s.quaternion.copy(q.quat); s.u.uGain.value = E * (inside ? 0.8 : 1.9); s.u.uCol.value.copy(this.col[this.low < 0.45 ? 1 : 0]); s.u.uT.value += dt;      // turns amber as that side runs low
    const c = cam.position, u = this.dust.u; drift(this.rock, c, q.pos, dt); this.dust.position.copy(c); u.uOff.value.set(wrap(c.x), wrap(c.y), wrap(c.z)); u.uVel.value.copy(q.vel); const b = battle.me.burning && q.alive ? 1 : 0; this.b = (this.b || 0) + (b - (this.b || 0)) * (1 - Math.exp(-dt * 6)); u.uLong.value = 1 + 2.6 * this.b; u.uGain.value = E * (2.2 + 1.6 * this.b);
  }
  clear() { this.on = false; for (const m of this.foes.values()) m.dispose(); this.foes.clear(); for (const m of this.rockets.values()) { m.dispose(); m.object.removeFromParent(); } this.rockets.clear(); this.dust?.removeFromParent(); this.rock?.removeFromParent(); this.mine?.removeFromParent(); }
}

// The Thrum: strange ships that look grown, not built. Mother-of-pearl shells over dark flesh, with cold lights inside.
// Models face -Z and match the sizes in FOES (sim-battle.js).
import * as THREE from 'three';
import { merge, cyl } from './targets.js';
import { paint } from './space-targets.js';

const PI = Math.PI, geo = new Map(), once = (k, f) => { if (!geo.has(k)) geo.set(k, f()); return geo.get(k); };
const PEARL = '#cfd8d0', BLUSH = '#b79bb0', PLUM = '#3a2440', INK = '#171320', V2 = (l) => l.map(([x, y]) => new THREE.Vector2(x, y));
const ball = (r, sx, sy, sz, n = 24) => { const g = new THREE.SphereGeometry(r, n, Math.round(n * 0.6)); g.scale(sx, sy, sz); g.computeVertexNormals(); return g; };
/** Body of revolution along the ship: points are [radius, z]. */
const spun = (pts, n = 32) => { const g = new THREE.LatheGeometry(V2(pts), n); g.rotateX(PI / 2); return g; };
/** One valve of a mussel: half a flattened egg with growth ridges, hollow side down. */
function valve(L, W, H, n = 34) {
  const P = [], I = [], m = 16; for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) { const t = i / n, a = (j / m) * PI, w = Math.sin(PI * Math.pow(t, 0.72)) ** 0.8, r = 1 + 0.035 * Math.sin(t * 46); P.push(Math.cos(a) * W * w * r, Math.sin(a) * H * w * r, (t - 0.42) * L); }
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const a = i * (m + 1) + j, b = a + m + 1; I.push(a, a + 1, b, b, a + 1, b + 1); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); return g;
}
/** A tapering feeler through a few points. */
const feeler = (pts, r0, r1 = 0.05, n = 22) => { const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), g = new THREE.TubeGeometry(c, n, 1, 8, false), P = g.attributes.position, o = new THREE.Vector3(); for (let i = 0; i <= n; i++) { c.getPointAt(i / n, o); const k = r0 + (r1 - r0) * (i / n); for (let j = 0; j <= 8; j++) { const q = i * 9 + j; P.setXYZ(q, o.x + (P.getX(q) - o.x) * k, o.y + (P.getY(q) - o.y) * k, o.z + (P.getZ(q) - o.z) * k); } } g.computeVertexNormals(); return g; };

function skitter() { // an open mussel with feelers trailing behind
  const p = [[ball(1, 2.5, 1.5, 5.4), PLUM, 0, 0, 0.5]]; for (const s of [-1, 1]) { p.push([valve(15, 5.2, 2.7), PEARL, s * 1.5, 0.35, 0, 0, 0, -s * 0.52], [valve(11, 3.4, 1.5), BLUSH, s * 1.2, -0.55, 0.6, 0, 0, PI + s * 0.6]); for (const [y, l] of [[0.3, 9], [-0.6, 7]]) p.push([feeler([[s * 0.9, y, 5], [s * 2.2, y + 0.5, 5 + l * 0.35], [s * 1.6, y - 0.4, 5 + l * 0.7], [s * 2.8, y, 5 + l]], 0.42), INK]); p.push([feeler([[s * 0.7, -0.4, -5], [s * 1.5, -0.6, -7.5], [s * 0.9, -0.5, -9.6]], 0.4, 0.1), INK]); } return merge(p);
}
function burr() { // a sea urchin that learned to fly backwards
  const p = [[ball(6, 1, 0.88, 1.12, 34), PLUM], [spun([[0.05, -7.4], [2.6, -7.1], [4.6, -5.6], [5.4, -3.6], [5.0, -3.4], [4.2, -5.0], [2.2, -6.3], [0.05, -6.5]], 34), PEARL]], u = new THREE.Vector3(), q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 46; i++) { const z = 1 - (i + 0.5) / 46 * 1.55, a = i * 2.39996, r = Math.sqrt(Math.max(0, 1 - z * z)); u.set(Math.cos(a) * r, Math.sin(a) * r, z); const L = 5.5 + 4 * Math.max(0, z) + (i % 3) * 1.1, d = u.clone().add(new THREE.Vector3(0, 0, 0.75)).normalize(), g = new THREE.ConeGeometry(0.52, L, 7); g.translate(0, L / 2, 0); g.applyQuaternion(q.setFromUnitVectors(UP, d)); p.push([g, i % 4 ? BLUSH : PEARL, u.x * 5.4, u.y * 4.8, u.z * 6]); }
  return merge(p);
}
function maw() { // 130 m of whale-shell with a ring of teeth in front
  const rib = []; for (let i = 0; i <= 60; i++) { const t = i / 60, z = -58 + t * 122, w = Math.sin(PI * Math.min(1, 0.16 + t * 0.84)) ** 0.75; rib.push([Math.max(0.2, 25 * w * (1 + 0.045 * Math.sin(t * 58))), z]); }
  const p = [[spun([[14, -52], [17.5, -61], [16, -66], [12.6, -63], [11, -52], [9, -40]], 48), BLUSH], [spun([[10.5, -44], [0.1, -40]], 32), INK]], hull = spun(rib, 56); hull.scale(1, 0.94, 1); p.unshift([hull, PEARL]);
  for (let i = 0; i < 14; i++) { const a = i / 14 * 2 * PI, g = new THREE.ConeGeometry(1.7, 13, 8); g.rotateX(-PI / 2); g.rotateY(0.16); p.push([g, INK, Math.cos(a) * 14.6, Math.sin(a) * 14.6, -70]); }
  for (const s of [-1, 1]) { const f = valve(58, 17, 3.6); p.push([f, BLUSH, s * 27, -3, 10, 0, s * 0.42, -s * 0.22]); p.push([feeler([[s * 5, 0, 58], [s * 16, 6, 78], [s * 9, -4, 98], [s * 20, 2, 122]], 3.4, 0.3, 30), PLUM]); } p.push([feeler([[0, 4, 58], [4, 12, 82], [-5, 4, 108]], 3.8, 0.3, 30), PLUM]);
  for (const [x, y, z] of [[0, 26, -20], [0, -26, -10], [23, 6, 14], [-23, 6, 14]]) p.push([ball(5, 1, 1, 1, 20), PLUM, x, y, z], [cyl(3.2, 2.6, 18, 4.4), INK, x * 1.12, y * 1.12, z, 0, 0, Math.atan2(-x, y)]);
  return merge(p);
}
const LAMPS = { skitter: [[0, 0.15, -4.7, 1.0], [-1.7, 0.1, -2.6, 0.55], [1.7, 0.1, -2.6, 0.55], [0, 0.2, 5.6, 1.35]], burr: [[0, 0, -7.0, 1.6], ...[0, 1, 2, 3, 4, 5].map((i) => [Math.cos(i * PI / 3) * 4.4, Math.sin(i * PI / 3) * 4.0, -5.3, 0.6]), [0, 0, 7.4, 1.9]],
  maw: [[0, 0, -45, 8.5], [0, 28.8, -20, 2.4], [0, -28.8, -10, 2.4], [25.6, 6.7, 14, 2.4], [-25.6, 6.7, 14, 2.4], ...[-34, -14, 6, 26, 44].flatMap((z) => [1, -1].map((s) => [s * (z > 30 ? 16 : 23.6), -4.5, z, 1.3])), [0, 0, 63, 5]] };
const SHAPES = { skitter, burr, maw };

const BUBBLE_VS = 'varying vec3 vN, vV, vP; void main(){ vP = position; vec4 v = modelViewMatrix * vec4( position, 1. ); vN = normalize( normalMatrix * normal ); vV = normalize( -v.xyz ); gl_Position = projectionMatrix * v; }';
const BUBBLE_FS = `uniform vec4 uHit[4]; uniform float uGain, uT, uMilk; uniform vec3 uCol; varying vec3 vN, vV, vP;
void main(){ vec3 p = normalize( vP ); float rim = pow( 1. - abs( dot( normalize( vN ), normalize( vV ) ) ), 2. ), core = 0., milk = 0., ring = 0., all = 0.;
  for ( int i = 0; i < 4; i++ ) { float k = uHit[i].w; if ( k < .01 ) continue; float d = distance( p, uHit[i].xyz ), w = ( 1. - k ) * 2.1; core += exp( -d * d * 9. ) * k * k; milk += exp( -d * d * 1.7 ) * k; ring += exp( -pow( ( d - w ) * 6.5, 2. ) ) * k; all = max( all, k ); }
  vec3 g = p * 15. + vec3( 0., uT * .7, 0. ); float veil = .5 + .5 * sin( g.x + 1.7 * sin( g.y * .8 ) ) * sin( g.y + 1.3 * sin( g.z * .9 ) ) * sin( g.z + 1.1 * sin( g.x * .7 ) ); veil = mix( .72, 1.15, veil );
  float a = clamp( ( milk * .62 + ring * .45 ) * veil + core * .9 + rim * all * .55, 0., .93 ); vec3 c = mix( uCol, vec3( 1. ), clamp( core * 1.4 + milk * .8 + ring * .5, 0., 1. ) );
  gl_FragColor = vec4( c * a * uGain * ( 1. + core * 1.6 ), a * uMilk ); }`;
/** A shield that shows only where and when it is hit: it clouds over white at the spot, and rings run out from there. Up to four hits at a time. */
export function bubble(col) {
  const u = { uHit: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 1, 0)) }, uGain: { value: 1 }, uMilk: { value: 0.75 }, uT: { value: 0 }, uCol: { value: new THREE.Color(col) } };
  const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: BUBBLE_VS, fragmentShader: BUBBLE_FS, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }), o = new THREE.Mesh(once('bubble', () => new THREE.SphereGeometry(1, 40, 28)), m); o.renderOrder = 8; o.visible = false; o.u = u; return o;
}
export function prepareAliens() { for (const k in SHAPES) once(k, SHAPES[k]); once('bubble', () => new THREE.SphereGeometry(1, 40, 28)); }
const _q = new THREE.Quaternion(), _v = new THREE.Vector3();
export function createAlien(o) {
  const g = new THREE.Group(), m = paint(0.24, 0.25), k = o.kind, body = new THREE.Mesh(once(k, SHAPES[k]), m); g.add(body); const lamp = new THREE.MeshBasicMaterial({ toneMapped: false }), glow = [];
  for (const [x, y, z, r] of LAMPS[k]) { const e = new THREE.Mesh(once('lamp', () => new THREE.SphereGeometry(1, 14, 10)), lamp); e.position.set(x, y, z); e.scale.setScalar(r); g.add(e); glow.push(e); }
  const sh = bubble('#46ffd0'); sh.scale.set(...(k === 'maw' ? [44, 38, 82] : k === 'burr' ? [15, 14, 16] : [11, 8, 13])); g.add(sh);
  return { object: g, update(dt, exposure) {
    const E = Math.min(1.1, Math.max(0.18, 1 / (exposure || 1))), b = o.in < 1 ? Math.max(0, o.in) : 1, z = o.in < 1 ? 1 + (1 - b) * 7 : 1; g.visible = o.in > 0; g.position.copy(o.pos); g.quaternion.copy(o.quat); g.scale.set(b, b, b * z);      // arriving: stretched out of nowhere
    m.hot.value = o.hot; m.at.value.set(o.mark.x, o.mark.y, o.mark.z, o.K.big ? 13 : o.r * 0.4); const f = (0.75 + 0.25 * Math.sin(o.t * 3.1 + o.seed)) * (o.left > 0 ? 1.6 : 1); lamp.color.setRGB(0.3 * f * E * 3, 3.4 * f * E * 3, 2.5 * f * E * 3);
    sh.visible = o.flash > 0.02; sh.u.uGain.value = E * 2.4; sh.u.uT.value = o.t; _v.copy(o.dir).applyQuaternion(_q.copy(o.quat).invert()).divide(sh.scale).normalize(); sh.u.uHit.value[0].set(_v.x, _v.y, _v.z, o.flash);
  }, dispose() { m.dispose(); lamp.dispose(); sh.material.dispose(); g.removeFromParent(); } };
}

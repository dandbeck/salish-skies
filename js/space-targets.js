// Models of the things to shoot at in orbit, see sim-orbital.js. Drones and dishes face +Z; everything spins about its own middle.
import * as THREE from 'three';
import { merge, box, cyl } from './targets.js';

const PI = Math.PI, geo = new Map(), once = (k, f) => { if (!geo.has(k)) geo.set(k, f()); return geo.get(k); };
const rng = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;

/** A lumpy, cratered rock of about unit size, normals taken from the shape function so that it needs few triangles. */
function rock(n) {
  const r = rng(977 + n * 131), W = Array.from({ length: 9 }, (_, i) => { const f = 1.3 + i * 0.75; return [(r() - 0.5) * 2 * f, (r() - 0.5) * 2 * f, (r() - 0.5) * 2 * f, r() * 6.28, 0.24 / (1 + i * 0.95)]; });
  const K = Array.from({ length: 11 }, () => { const u = r() * 2 - 1, a = r() * 6.28, q = Math.sqrt(1 - u * u); return [Math.cos(a) * q, u, Math.sin(a) * q, 0.16 + r() * 0.34]; }), S = [1.18, 0.82 + r() * 0.15, 0.95];
  const pit = (x, y, z) => { let d = 0; for (const c of K) { const t = Math.acos(Math.min(1, x * c[0] + y * c[1] + z * c[2])) / c[3]; if (t < 1.35) d += (t < 1 ? (t * t - 1) * 0.42 + 0.10 : 0.10 * (1.35 - t) / 0.35) * c[3]; } return d; };
  const at = (x, y, z, o) => { const l = 1 / Math.hypot(x, y, z); x *= l; y *= l; z *= l; let h = 0.9 + pit(x, y, z); for (const w of W) h += Math.sin(x * w[0] * 2 + y * w[1] * 2 + z * w[2] * 2 + w[3]) * w[4] * 0.5; return o.set(x * h * S[0], y * h * S[1], z * h * S[2]); };
  const g = new THREE.IcosahedronGeometry(1, 11), P = g.attributes.position, N = g.attributes.normal, C = new Float32Array(P.count * 3), a = new THREE.Vector3(), b = a.clone(), c = a.clone(), t = a.clone(), s = a.clone(), d = a.clone();
  for (let i = 0; i < P.count; i++) {
    d.fromBufferAttribute(P, i).normalize(); t.set(d.y, -d.x, 0); if (t.lengthSq() < 0.01) t.set(0, d.z, -d.y); t.normalize(); s.crossVectors(d, t); const e = 0.015;
    at(d.x, d.y, d.z, a); at(d.x + t.x * e, d.y + t.y * e, d.z + t.z * e, b).sub(a); at(d.x + s.x * e, d.y + s.y * e, d.z + s.z * e, c).sub(a); b.cross(c).normalize(); if (b.dot(d) < 0) b.negate();
    P.setXYZ(i, a.x, a.y, a.z); N.setXYZ(i, b.x, b.y, b.z); const k = 0.15 + pit(d.x, d.y, d.z) * 0.75 + (r() - 0.5) * 0.03 + Math.sin(d.x * 7 + d.y * 5 + n) * 0.025; C[i * 3] = k * 1.12; C[i * 3 + 1] = k; C[i * 3 + 2] = k * 0.88;
  }
  g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.computeBoundingSphere(); return g;
}
function satellite() {
  const G = '#c9912e', W = '#dfe3e6', M = '#8d9499', B = '#16306e', p = [[box(4.4, 4.4, 5.6), G], [box(4.7, 0.5, 5.9), '#8a5f1c', 0, 1.2, 0], [box(4.7, 0.5, 5.9), '#8a5f1c', 0, -1.2, 0], [box(3.4, 3.4, 0.5), W, 0, 0, -3]];
  for (const s of [-1, 1]) {
    p.push([cyl(0.16, 3, 8), M, s * 3.4, 0, 0, 0, 0, PI / 2]);
    for (let i = 0; i < 3; i++) { const x = s * (6.0 + i * 3.5), a = s * (i & 1 ? 0.10 : -0.06), y = i === 1 ? 0.12 : 0; p.push([box(3.3, 0.14, 5.0), B, x, y, 0, 0, 0, a], [box(3.42, 0.09, 5.12), W, x, y, 0, 0, 0, a]); for (let j = -2; j <= 2; j++) p.push([box(3.32, 0.17, 0.07), '#93a7cf', x, y, j * 0.95, 0, 0, a]); for (let j = -1; j <= 1; j++) p.push([box(0.07, 0.17, 5.02), '#93a7cf', x + j * 0.85, y + j * 0.85 * Math.sin(a), 0, 0, 0, a]); }
  }
  const dish = new THREE.LatheGeometry([[0.05, 0], [0.9, 0.12], [1.8, 0.5], [2.5, 1.1], [2.42, 1.14], [1.75, 0.62], [0.85, 0.24], [0.05, 0.14]].map(([x, y]) => new THREE.Vector2(x, y)), 26); dish.rotateX(PI / 2);
  p.push([dish, W, 0, 0, 3.3], [cyl(0.4, 0.8, 10), M, 0, 0, 3, PI / 2], [cyl(0.05, 2.2, 6), M, 0, 0, 4.4, PI / 2], [new THREE.SphereGeometry(0.22, 10, 8), '#ffffff', 0, 0, 5.5], [cyl(0.05, 5, 6), M, 1.7, 4.2, 1.6], [cyl(0.05, 3.6, 6), M, -1.6, -3.8, -1.6]);
  return merge(p);
}
/** A flying bullseye on a strutted frame with four little engines. */
function drone() {
  const p = [[cyl(6.6, 0.7, 44), '#23272b', 0, 0, -0.45, PI / 2]]; [[6.2, '#b3100a'], [4.7, '#d9d9d4'], [3.3, '#b3100a'], [2.0, '#d9d9d4'], [0.9, '#b3100a']].forEach(([r, c], i) => p.push([cyl(r, 0.12, 44), c, 0, 0, 0.02 + i * 0.07, PI / 2]));
  p.push([box(2.6, 2.6, 2.6), '#ffc21a', 0, 0, -2], [cyl(1.0, 1.8, 14, 0.6), '#3a3f45', 0, 0, -3.9, -PI / 2]);
  for (let i = 0; i < 4; i++) { const a = PI / 4 + i * PI / 2, x = Math.cos(a), y = Math.sin(a); p.push([box(8.6, 0.45, 0.45), '#4b5258', x * 4.2, y * 4.2, -1.2, 0, 0, a], [cyl(0.85, 2.6, 14), '#ff6a1a', x * 8.1, y * 8.1, -0.8, PI / 2], [cyl(0.6, 0.5, 14, 0.8), '#1a1c1f', x * 8.1, y * 8.1, -2.3, -PI / 2]); }
  return merge(p);
}
function saucer() {
  const L = (P, n = 56) => new THREE.LatheGeometry(P.map(([x, y]) => new THREE.Vector2(x, y)), n), p = [[L([[0.02, -2.5], [3, -2.45], [5.2, -1.9], [12.6, -0.45], [14, 0]]), '#7e8b92'], [L([[14, 0], [12.6, 0.5], [6.4, 1.7], [4.6, 2.15]]), '#aab7bd'], [L([[14.05, -0.16], [14.3, 0], [14.05, 0.16]]), '#e4ecef']];
  for (let i = 0; i < 24; i++) { const a = i / 24 * 2 * PI; p.push([box(0.1, 0.1, 6.2), '#56636a', Math.cos(a) * 9.5, 1.08, Math.sin(a) * 9.5, 0.19, PI / 2 - a, 0]); } return merge(p);
}
const dome = () => { const g = new THREE.SphereGeometry(4.7, 32, 14, 0, 2 * PI, 0, PI / 2); g.scale(1, 0.8, 1); g.translate(0, 2, 0); return g; };
const pilot = () => merge([[new THREE.SphereGeometry(1.35, 18, 14), '#58d13a', 0, 3.7, 0], [cyl(0.7, 1.6, 12, 1.0), '#3f9e2a', 0, 2.3, 0], ...[-1, 1].flatMap((s) => [[new THREE.SphereGeometry(0.42, 12, 10), '#0a0d0a', s * 0.55, 3.9, 1.05], [cyl(0.06, 1.1, 6), '#3f9e2a', s * 0.6, 5.1, 0, 0, 0, -s * 0.3], [new THREE.SphereGeometry(0.2, 8, 6), '#ffe45e', s * 0.77, 5.6, 0]])]);

/** Lit by the sun, plus a little light of its own so that nothing vanishes on the night side, and a molten patch where a bolt landed. */
export function paint(rough, metal) {
  const m = new THREE.MeshStandardMaterial({ color: '#b4b4b4', vertexColors: true, roughness: rough, metalness: metal }), hot = { value: 0 }, at = { value: new THREE.Vector4(0, 0, 0, 1) };
  m.onBeforeCompile = (s) => { s.uniforms.uHot = hot; s.uniforms.uAt = at; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOff;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOff = mat3( modelMatrix ) * position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uHot; uniform vec4 uAt; varying vec3 vOff;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * .10 + ( vec3( 14., 2.2, .5 ) * exp( -dot( vOff - uAt.xyz, vOff - uAt.xyz ) / ( uAt.w * uAt.w ) ) * uHot + vec3( 16., 9., 4. ) * exp( -dot( vOff - uAt.xyz, vOff - uAt.xyz ) / ( uAt.w * uAt.w * .16 ) ) * uHot * uHot );'); }; m.customProgramCacheKey = () => 'orbital'; m.hot = hot; m.at = at; return m;
}
function create(o) {
  const g = new THREE.Group(), k = o.kind, m = paint(...({ sat: [0.38, 0.35], drone: [0.5, 0.05], saucer: [0.26, 0.75] }[k] || [0.95, 0])), own = [m], add = (ge, ma) => { const e = new THREE.Mesh(ge, ma); g.add(e); return e; }; let tick = null;
  if (k === 'sat') add(once(k, satellite), m).scale.setScalar(1.25); else if (k === 'drone') add(once(k, drone), m).scale.setScalar(1.35);
  else if (k === 'saucer') {
    g.scale.setScalar(1.6);
    add(once(k, saucer), m); add(once('pilot', pilot), m); const gl = new THREE.MeshStandardMaterial({ color: '#8fe8ff', roughness: 0.08, transparent: true, opacity: 0.28, depthWrite: false }); own.push(gl); add(once('dome', dome), gl); const L = [];
    for (let i = 0; i < 12; i++) { const a = i / 12 * 2 * PI, b = new THREE.MeshBasicMaterial({ toneMapped: false }); own.push(b); const e = add(once('lamp', () => new THREE.SphereGeometry(0.95, 10, 8)), b); e.position.set(Math.cos(a) * 11.6, -0.72, Math.sin(a) * 11.6); L.push(b); }
    tick = (t) => L.forEach((b, i) => { const v = 0.4 + 7 * Math.max(0, Math.sin(t * 7 - i * PI / 3)) ** 3; b.color.setRGB(v * (i & 1 ? 1 : 0.15), v * 0.85, v * (i & 1 ? 0.2 : 1)); });
  } else add(once('rock' + o.seed % 3, () => rock(o.seed % 3)), m).scale.setScalar(o.r * 0.95);
  return { object: g, update() { g.position.copy(o.pos); g.quaternion.copy(o.quat); m.hot.value = o.hot; m.at.value.set(o.mark.x, o.mark.y, o.mark.z, o.r * 0.42); tick?.(o.t); }, dispose() { for (const x of own) x.dispose(); g.removeFromParent(); } };
}
/** Keeps one model per live target. */
export class SpaceTargets {
  constructor() { this.m = new Map(); }
  /** Shapes that take a moment to work out, made while loading instead of in the middle of a fight. */
  prepare() { for (let i = 0; i < 3; i++) once('rock' + i, () => rock(i)); for (const [k, f] of [['sat', satellite], ['drone', drone], ['saucer', saucer], ['pilot', pilot], ['dome', dome]]) once(k, f); }
  sync(parent, orbital) {
    for (const [o, m] of this.m) if (!orbital || !orbital.items.includes(o)) { m.dispose(); this.m.delete(o); }
    if (orbital) for (const o of orbital.items) { let m = this.m.get(o); if (!m) { m = create(o); this.m.set(o, m); parent.add(m.object); } m.update(); }
  }
  clear() { for (const m of this.m.values()) m.dispose(); this.m.clear(); }
}

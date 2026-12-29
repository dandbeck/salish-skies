// Models for things on the surface: monster trucks and practice barges. Nose = -Z, origin = the sim's reference point (5 m above the ground for trucks).
import * as THREE from 'three';

const C = (h) => new THREE.Color(h);
/** Join geometries into one with vertex colours. parts: [geometry, colour, x, y, z, rx, ry, rz] */
export function merge(parts) {
  const P = [], N = [], K = []; const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
  for (const [g0, col, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0] of parts) {
    const g = (g0.index ? g0.toNonIndexed() : g0.clone()).applyMatrix4(m.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), one)), c = C(col), p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i++) { P.push(p[i]); N.push(n[i]); } for (let i = 0; i < p.length / 3; i++) K.push(c.r, c.g, c.b); g.dispose();
  }
  const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); o.setAttribute('color', new THREE.Float32BufferAttribute(K, 3)); o.computeBoundingSphere(); return o;
}
export const box = (w, h, d) => new THREE.BoxGeometry(w, h, d), cyl = (r, h, n = 16, r2 = r) => new THREE.CylinderGeometry(r, r2, h, n);
/** Side profile [z, y] extruded across the width with rounded edges, centred on x = 0. */
function slab(pts, w, bevel = 0.22) {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y))), g = new THREE.ExtrudeGeometry(s, { depth: w - 2 * bevel, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 4, steps: 1 });
  g.translate(0, 0, -w / 2 + bevel); g.rotateY(-Math.PI / 2); return g;      // shape x -> +z, extrusion -> -x
}
const PAINT = [['#d8231c', '#ffc21a'], ['#1658d6', '#7fe3ff'], ['#29a329', '#f4f23c'], ['#7a26c9', '#ff6fd0'], ['#f07a10', '#fff2c8'], ['#141619', '#ff4a1a']];
const FLAME = [[-7.4, 1.2], [-7.2, 2.35], [-4.6, 2.4], [-2.4, 3.0], [-3.2, 2.2], [0.4, 2.7], [-1.2, 1.9], [3.2, 2.0], [-0.4, 1.35], [-2.6, 1.5], [-1.6, 0.95], [-4.6, 1.05]];
let wheelGeo = null; const bodies = new Map(); let bargeGeo = null;

function wheel() {
  if (wheelGeo) return wheelGeo; const R = 3.2, W = 2.9, T = '#17181a', p = [], prof = [[1.7, -W / 2 + 0.25], [2.5, -W / 2], [3.0, -W / 2 + 0.3], [R - 0.12, -W / 2 + 0.75], [R - 0.12, W / 2 - 0.75], [3.0, W / 2 - 0.3], [2.5, W / 2], [1.7, W / 2 - 0.25]].map(([r, y]) => new THREE.Vector2(r, y));
  p.push([new THREE.LatheGeometry(prof, 32), T, 0, 0, 0, 0, 0, Math.PI / 2]);
  for (let i = 0; i < 22; i++) for (const s of [-1, 1]) { const a = (i + (s > 0 ? 0.5 : 0)) / 22 * Math.PI * 2, g = box(1.35, 0.34, 0.42); g.rotateY(s * 0.42); g.translate(s * 0.72, R - 0.05, 0); g.rotateX(a); p.push([g, '#202225']); }
  p.push([cyl(1.72, W - 0.7, 24), '#c9ced2', 0, 0, 0, 0, 0, Math.PI / 2], [cyl(0.62, W + 0.1, 12), '#e8b21c', 0, 0, 0, 0, 0, Math.PI / 2]);
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const g = box(0.25, 1.5, 0.5); g.translate(s * (W / 2 - 0.28), 1.0, 0); g.rotateX(i / 6 * Math.PI * 2); p.push([g, '#8f979d']); }
  return (wheelGeo = merge(p));
}
function body(k) {
  if (bodies.has(k)) return bodies.get(k); const [A, B] = PAINT[k], D = '#1b1d20', M = '#aab1b6', p = [];
  // frame, axles, shocks
  for (const s of [-1, 1]) p.push([box(0.5, 0.6, 13), D, s * 1.7, -0.5, 0]); for (const z of [-5.1, 5.1]) { p.push([cyl(0.42, 7.4, 12), M, 0, -1.8, z, 0, 0, Math.PI / 2], [new THREE.SphereGeometry(0.95, 14, 10), D, 0, -1.8, z]); for (const s of [-1, 1]) for (const f of [-0.8, 0.8]) p.push([cyl(0.24, 3.1, 10), '#ffce2e', s * 2.3, -0.35, z + f, f * 0.28, 0, s * -0.12]); }
  for (const s of [-1, 1]) p.push([box(0.3, 0.3, 5.4), M, s * 1.3, -1.35, -2.6, 0.18, 0, 0], [box(0.3, 0.3, 5.4), M, s * 1.3, -1.35, 2.6, -0.18, 0, 0]);
  // body: bonnet, cab, bed
  p.push([slab([[-7.6, 0.6], [-7.7, 1.9], [-7.2, 2.65], [-2.9, 3.05], [2.6, 3.05], [7.4, 3.0], [7.6, 0.8], [6.9, 0.35], [-6.9, 0.2]], 6.0, 0.35), A]);
  p.push([slab([[-3.1, 2.9], [-1.7, 5.0], [-1.1, 5.35], [2.0, 5.35], [2.5, 5.0], [2.9, 2.9]], 5.3, 0.3), A], [slab([[-2.75, 3.1], [-1.6, 4.8], [-0.1, 4.85], [-0.1, 3.1]], 5.46, 0.05), '#0c151c'], [slab([[0.15, 3.1], [0.15, 4.85], [1.9, 4.85], [2.4, 3.1]], 5.46, 0.05), '#0c151c'], [box(4.5, 1.95, 0.12), '#0c151c', 0, 3.98, -2.66, -0.6, 0, 0], [box(4.4, 1.5, 0.12), '#0c151c', 0, 4.05, 2.84, 0.22, 0, 0]);
  p.push([box(4.9, 0.5, 4.2), '#0f1113', 0, 2.95, 5.1]);                                                       // open bed
  for (const s of [-1, 1]) { const f = slab(FLAME, 0.06, 0); f.translate(s * 3.06, 0, 0); p.push([f, B], [box(0.55, 0.45, 3.4), D, s * 3.1, 0.55, 0]); for (const z of [-5.1, 5.1]) { const a = new THREE.TorusGeometry(3.25, 0.3, 6, 18, Math.PI); a.rotateY(Math.PI / 2); a.scale(2.2, 0.55, 1); p.push([a, B, s * 3.35, 0.95, z]); } }
  // face: grille, teeth, bumper, lights
  p.push([box(4.4, 1.15, 0.3), '#0a0b0c', 0, 1.5, -7.78], [box(6.6, 0.55, 0.7), M, 0, 0.35, -8.0], [box(6.2, 0.5, 0.6), M, 0, 0.5, 7.9]);
  for (let i = 0; i < 7; i++) for (const s of [0, 1]) { const g = new THREE.ConeGeometry(0.3, 0.55, 4); if (!s) g.rotateX(Math.PI); g.translate(-1.8 + i * 0.6, s ? 1.2 : 1.82, -7.98); p.push([g, '#ffffff']); }
  for (const s of [-1, 1]) { p.push([new THREE.SphereGeometry(0.62, 14, 10), '#fffbe0', s * 2.45, 2.05, -7.5], [new THREE.SphereGeometry(0.27, 10, 8), '#0a0a0a', s * 2.35, 2.1, -8.0], [box(0.9, 0.45, 0.2), '#ff2a1c', s * 2.4, 2.1, 7.72]); p.push([cyl(0.28, 4.2, 12), '#dfe5e9', s * 2.6, 4.6, 3.35], [cyl(0.34, 0.5, 12), D, s * 2.6, 6.8, 3.35]); }
  // roll bar, lamps, flag
  p.push([cyl(0.18, 5.2, 8), D, 0, 5.75, 3.9, 0, 0, Math.PI / 2]); for (const s of [-1, 1]) p.push([cyl(0.18, 2.8, 8), D, s * 2.5, 4.4, 3.9], [cyl(0.16, 4.2, 8), D, s * 2.5, 4.4, 5.4, -0.82, 0, 0]);
  for (let i = 0; i < 5; i++) p.push([cyl(0.42, 0.45, 12), '#ffe98a', -1.8 + i * 0.9, 5.85, -0.6, Math.PI / 2, 0, 0]); p.push([box(4.6, 0.2, 0.4), D, 0, 5.45, -0.4], [cyl(0.07, 5, 6), M, 2.6, 5.4, 7.2], [box(0.06, 1.5, 2.4), B, 2.6, 7.1, 8.4]);
  const g = merge(p); bodies.set(k, g); return g;
}
const mat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.12 });

export function createTruck() {
  const g = new THREE.Group(), m = mat(), b = new THREE.Mesh(body(0), m), w = []; g.add(b);
  for (const [x, z] of [[-4.5, -5.1], [4.5, -5.1], [-4.5, 5.1], [4.5, 5.1]]) { const s = new THREE.Group(), t = new THREE.Mesh(wheel(), m); s.position.set(x, -1.8, z); s.add(t); g.add(s); w.push([s, t]); }
  let col = 0; return { object: g, update(dt, o) { g.scale.setScalar(o.scale); if (o.color !== col) { col = o.color; b.geometry = body(col); } const air = o.state === 'air' || o.state === 'fall'; if (air) o.wheel += dt * 9; for (let i = 0; i < 4; i++) { w[i][1].rotation.x = -o.wheel; if (i < 2) w[i][0].rotation.y = -Math.max(-0.45, Math.min(0.45, (o.steer || 0) * 0.5)); w[i][0].position.y = air ? -2.7 : -1.8 + Math.sin(o.t * 9 + i * 2) * 0.16; } }, dispose() { m.dispose(); g.removeFromParent(); } };
}
export function createBarge() {
  if (!bargeGeo) {
    const p = [[box(13, 4, 30), '#4b5258', 0, -1.4, 0], [box(13.6, 0.7, 30.6), '#e0581c', 0, 0.5, 0], [box(12, 0.2, 28.6), '#d9dcd8', 0, 0.9, 0]]; for (const [r, c, y] of [[5.4, '#d8231c', 1.02], [3.9, '#f6f6f2', 1.06], [2.5, '#d8231c', 1.1], [1.1, '#f6f6f2', 1.14]]) p.push([cyl(r, 0.06, 40), c, 0, y, 0]);
    for (const [x, z, c] of [[-3.4, 11.4, '#1f6fb8'], [3.4, 11.4, '#c93b2b'], [-3.4, -11.4, '#e2b32a'], [3.4, -11.4, '#2f8f55']]) p.push([box(5, 3, 3), c, x, 2.5, z]); p.push([cyl(0.18, 9, 8), '#e8e8e4', 0, 5.4, 11.4], [box(0.1, 1.8, 3), '#ff6a1a', 0, 9, 12.9]); bargeGeo = merge(p);
  }
  const m = mat(), o = new THREE.Mesh(bargeGeo, m); return { object: o, update() {}, dispose() { m.dispose(); o.removeFromParent(); } };
}

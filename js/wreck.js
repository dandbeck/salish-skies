// The Puffin in pieces: wings, beak, tail, engines and panels that fly on, skip off the water, tumble and end up bobbing in it.
import * as THREE from 'three';
const { sin, cos, max, min, random, PI, hypot } = Math, K = '#17191d', V = '#f5f5f1', O = '#ff6a13', Y = '#ffc62e', G = '#3a3f45';
const mats = new Map(), mat = (c, m = 0) => { const k = c + m; let x = mats.get(k); if (!x) mats.set(k, x = new THREE.MeshStandardMaterial({ color: c, roughness: m ? 0.4 : 0.5, metalness: m, side: THREE.DoubleSide })); return x; };
/** Flat torn plate: outline in x, z; ragged where it broke. */
function plate(pts, th, c) { const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z))), g = new THREE.ExtrudeGeometry(s, { depth: th, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1, steps: 1 }); g.rotateX(PI / 2); g.center(); return new THREE.Mesh(g, mat(c)); }
function tube(r0, r1, l, c, open = true, arc = PI * 2) { const g = new THREE.CylinderGeometry(r0, r1, l, 18, 3, open, 0, arc), p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > l * 0.49) p.setY(i, p.getY(i) + (random() - 0.5) * 0.45); g.rotateX(PI / 2); g.computeVertexNormals(); return new THREE.Mesh(g, mat(c)); }
const grp = (...m) => { const g = new THREE.Group(); g.add(...m); return g; }, at = (m, x, y, z) => { m.position.set(x, y, z); return m; };
const PARTS = [
  ...[1, -1].map((s) => () => [grp(plate([[0, -1.3], [0.25, -0.7], [-0.1, -0.2], [0.2, 0.4], [0, 1.3], [2.5, 1.0], [2.5, -0.35]], 0.16, K), at(plate([[0, -0.68], [0, 0.68], [1, 0.5], [1, -0.42]], 0.13, O), 1.75, 0, 0.33), at(plate([[0, -0.68], [0, 0.68], [0.16, 0.66], [0.16, -0.66]], 0.17, V), 1.2, 0, 0.33)), [s * 2.6, 0, 0], 1.6]),
  () => { const b = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.15, 20), mat(O)); b.rotation.x = -PI / 2; const y = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.1, 20, 1, true), mat(Y)); y.rotation.x = PI / 2; y.position.z = 0.55; return [grp(b, y), [0, -0.1, -3.7], 0.6]; },
  () => [tube(0.86, 0.72, 1.9, V), [0, 0, -1.6], 1.0], () => [tube(0.80, 0.42, 2.4, K), [0, 0, 1.6], 1.1],
  () => [grp(plate([[0, 0], [1.7, 0], [2.1, 1.5], [1.2, 1.5]], 0.1, O)), [0, 1.1, 2.6], 0.9], ...[1, -1].map((s) => () => [plate([[0, 0], [1.5, 0.3], [1.5, 0.95], [0, 1.1]], 0.08, O), [s, 0.2, 2.8], 0.7]),
  ...[1, -1].map((s) => () => [grp(tube(0.42, 0.34, 2.2, V), at(tube(0.30, 0.27, 0.7, O), 0, 0, 1.2), at(tube(0.24, 0.2, 1.2, G, false), 0, 0, 0.1)), [s, 0.1, 1], 1.0]),
  ...Array.from({ length: 9 }, (_, i) => () => [plate([[0, 0], [0.5 + random() * 0.6, 0.1], [0.4 + random() * 0.5, 0.5 + random() * 0.5], [0.05, 0.4 + random() * 0.3]], 0.03, [V, K, O, G][i % 4]), [(random() - 0.5) * 3, random() * 0.6, (random() - 0.5) * 4], 0.4]),
];
export class Wreck {
  constructor(engine) { this.e = engine; this.l = []; this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); }
  clear() { for (const p of this.l) { this.e.objects.remove(p.m); p.m.traverse((o) => o.geometry?.dispose()); } this.l.length = 0; }
  spawn(p, splash) {
    this.clear(); const V = p.speed; for (const f of PARTS) { const [m, o, r] = f(); m.position.set(...o).applyQuaternion(p.quat).add(p.pos); m.position.y = max(m.position.y, 0.4); m.quaternion.copy(p.quat); this.e.objects.add(m); const k = 0.25 + random() * 0.6; this.l.push({ m, r, vx: p.vel.x * k + (random() - 0.5) * V * 0.30, vy: V * (0.07 + random() * 0.17), vz: p.vel.z * k + (random() - 0.5) * V * 0.30, ax: (random() - 0.5) * 16, ay: (random() - 0.5) * 9, az: (random() - 0.5) * 16, t: random() * 9, wet: 0, hits: 0 }); }
    this.s = splash;
  }
  update(dt) {
    if (!dt) return; for (const p of this.l) {
      const o = p.m.position; p.t += dt; o.x += p.vx * dt; o.z += p.vz * dt; if (!p.wet) { p.vy -= 9.8 * dt; o.y += p.vy * dt; if (o.y < 0.1 && p.vy < 0) { const v = hypot(p.vx, p.vz); this.s.crown(o.x, o.z, 2.5 + min(-p.vy * 0.5 + v * 0.05, 6) * p.r, p.r * 0.7, 1.0, 0, 1, 0.35 * p.r, p.r * 0.5); if (v > 11 && p.hits < 4) { p.vy *= -0.42; p.vx *= 0.66; p.vz *= 0.66; p.hits++; p.ax *= -0.8; } else { p.wet = 1e-3; p.vy = 0; } } }
      else { p.wet += dt; const k = Math.exp(-dt * 1.9), f = Math.exp(-dt * 1.6); p.vx *= k; p.vz *= k; p.ax *= f; p.ay *= f; p.az *= f; p.vy += ((0.02 + sin(p.t * 1.5) * 0.10 - max(0, p.wet - 6) * 0.05 - o.y) * 14 - p.vy * 3) * dt; o.y += p.vy * dt; }
      const a = hypot(p.ax, p.ay, p.az); if (a > 0.01) p.m.quaternion.premultiply(this.q.setFromAxisAngle(this.v.set(p.ax / a, p.ay / a, p.az / a), a * dt));
    }
  }
}

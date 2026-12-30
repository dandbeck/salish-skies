// Procedural aircraft. Every aircraft is ONE rigidly skinned opaque mesh (all moving parts are bones evaluated in
// local space, so there is no world-space precision loss), plus decals, glass, lights and plume: 4 to 6 draw calls.
import * as THREE from 'three';

/** Distance from aircraft origin down to the bottom of the (extended) wheels, metres. */
export const GEAR_HEIGHT = { puffin: 1.35, tutor: 1.25, zoom: 1.9, raven: 2.0, jet: 2.1, bandit: 2.35, cessna: 1.3, bear: 4.6 };
/** Useful body-frame attachment points (metres; nose = -Z). Lateral ones are for the right side. */
export const MOUNTS = {
  puffin: { tip: [4.3, 0.1, 1.2], engines: [[1.0, 0.12, 3.5], [-1.0, 0.12, 3.5]], gun: [0, 0, -4], lerx: [0.9, 0, -0.5], cockpit: [0, 0.86, -1.6] },
  tutor: { tip: [5.5, -0.2, -0.2], engines: [[0, 0.07, 4.8]], gun: [0, 0, -4], lerx: [0.8, 0, -0.5], cockpit: [-0.27, 0.72, -1.55] },
  zoom: { tip: [3.45, -0.25, 1.9], engines: [[0, 0.02, 7.5]], gun: [-0.5, -0.1, -4], lerx: [0.7, 0.1, -0.2], cockpit: [0, 0.94, -3.55] },
  raven: { tip: [5.6, -0.42, 4.6], engines: [[0.95, -0.12, 7.2], [-0.95, -0.12, 7.2]], gun: [0, 0, -6], lerx: [1.6, -0.4, -2.0], cockpit: [0, 1.28, -6.3] },
  jet: { tip: [6.0, 0, 3.4], engines: [[0.53, -0.06, 7.6], [-0.53, -0.06, 7.6]], gun: [0, 0.3, -7.4], lerx: [1.3, 0.35, -1.6], cockpit: [0, 0.98, -4.35] },
  bandit: { tip: [7.3, 0, 5.0], engines: [[1.2, -0.22, 8.4], [-1.2, -0.22, 8.4]], gun: [1.1, 0.3, -4.0], lerx: [1.6, 0.4, -2.2], cockpit: [0, 1.15, -5.6] },
  cessna: { tip: [5.5, 1.1, 0.4], engines: [], gun: [0, 0, -3], lerx: [1, 1, 0], cockpit: [-0.27, 0.66, -0.1] },
  bear: { tip: [25, -0.4, 13], engines: [[6.4, 0.1, 9], [-6.4, 0.1, 9], [12.6, -0.05, 6.5], [-12.6, -0.05, 6.5]], gun: [0, 0.7, 24.5], lerx: [3, 1, 0], cockpit: [0, 1.6, -16.6] },
};

const TAU = Math.PI * 2, { min, max, abs, sin, cos, pow, sqrt, PI } = Math;
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const srgb = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const range = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const num = (x, d = 0) => (typeof x === 'number' && x === x ? x : d);

/** Monotone cubic interpolation of table rows [x, y0, y1, ...]; returns f(x, column). */
function spline(rows) {
  const n = rows.length, m = rows[0].length, T = rows.map(() => new Float64Array(m));
  for (let c = 1; c < m; c++) {
    const d = [];
    for (let i = 0; i < n - 1; i++) d.push((rows[i + 1][c] - rows[i][c]) / (rows[i + 1][0] - rows[i][0]));
    T[0][c] = d[0]; T[n - 1][c] = d[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) T[i][c] = 0;
      else { const h0 = rows[i][0] - rows[i - 1][0], h1 = rows[i + 1][0] - rows[i][0], a = 2 * h1 + h0, b = h1 + 2 * h0; T[i][c] = (a + b) / (a / d[i - 1] + b / d[i]); }
    }
  }
  return (x, c) => {
    if (c >= m) return 0;
    if (x <= rows[0][0]) return rows[0][c];
    if (x >= rows[n - 1][0]) return rows[n - 1][c];
    let i = 0; while (x > rows[i + 1][0]) i++;
    const h = rows[i + 1][0] - rows[i][0], t = (x - rows[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return rows[i][c] * (2 * t3 - 3 * t2 + 1) + T[i][c] * h * (t3 - 2 * t2 + t) + rows[i + 1][c] * (3 * t2 - 2 * t3) + T[i + 1][c] * h * (t3 - t2);
  };
}

// ------------------------------------------------------------------------------------------------ geometry builder
class Builder {
  constructor(atlas, parts) {
    this.p = []; this.n = []; this.uv = []; this.c = []; this.m = []; this.b = []; this.w = []; this.i = [];
    this.atlas = atlas; this.names = parts.map((q) => q.name); this.blend = null; this.paint(); this.B = 0;
  }
  bone(name) { this.B = typeof name === 'number' ? name : this.names.indexOf(name); if (this.B < 0) throw new Error('bone ' + name); return this; }
  /** textured paint; region: auto | tb | t | b | s */
  paint(region = 'auto', rough = 0.5, tint = [1, 1, 1], metal = 0) { this.region = region; this.col = tint; this.rough = rough; this.metal = metal; return this; }
  /** untextured flat colour */
  flat(hex, rough = 0.6, metal = 0) { this.region = 'w'; this.col = srgb(hex); this.rough = rough; this.metal = metal; return this; }
  vert(x, y, z, nx, ny, nz, reg) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(this.col[0], this.col[1], this.col[2]); this.m.push(this.rough, this.metal, 1);
    if (this.blend) { const [b2, w1] = this.blend(x, y, z); this.b.push(this.B, b2); this.w.push(w1); } else { this.b.push(this.B, 0); this.w.push(1); }
    const uv = this.atlas ? this.atlas.uv(reg, x, y, z) : [0.5, 0.9965]; this.uv.push(uv[0], uv[1]);
    return this.p.length / 3 - 1;
  }
  regionOf(ny) { const r = this.region; return r === 'auto' ? (ny > 0.68 ? 't' : ny < -0.68 ? 'b' : 's') : r === 'tb' ? (ny >= 0 ? 't' : 'b') : r; }
  /** P: rows x cols of [x,y,z], smooth normals. closed: last col coincides with first. orient: 'out' (from centroid) or +-1 */
  grid(P, { closed = false, orient = 'out', skip = null } = {}) {
    const R = P.length, C = P[0].length, N = new Float64Array(R * C * 3), fn = []; let ox = 0, oy = 0, oz = 0, vote = 0;
    for (const r of P) for (const q of r) { ox += q[0]; oy += q[1]; oz += q[2]; }
    ox /= R * C; oy /= R * C; oz /= R * C;
    for (let r = 0; r < R - 1; r++) for (let c = 0; c < C - 1; c++) {
      const a = P[r][c], b = P[r][c + 1], d = P[r + 1][c], e = P[r + 1][c + 1];
      const ux = e[0] - a[0], uy = e[1] - a[1], uz = e[2] - a[2], vx = d[0] - b[0], vy = d[1] - b[1], vz = d[2] - b[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; fn.push([nx, ny, nz]);
      vote += nx * ((a[0] + e[0]) / 2 - ox) + ny * ((a[1] + e[1]) / 2 - oy) + nz * ((a[2] + e[2]) / 2 - oz);
      for (const j of [r * C + c, r * C + c + 1, r * C + C + c, r * C + C + c + 1]) { N[j * 3] += nx; N[j * 3 + 1] += ny; N[j * 3 + 2] += nz; }
    }
    if (closed) for (let r = 0; r < R; r++) for (let a = 0; a < 3; a++) { const i0 = r * C * 3 + a, i1 = (r * C + C - 1) * 3 + a, s = N[i0] + N[i1]; N[i0] = N[i1] = s; }
    const eq = (A, B) => abs(A[0] - B[0]) + abs(A[1] - B[1]) + abs(A[2] - B[2]) < 1e-6;
    for (const r of [0, R - 1]) if (C > 3 && eq(P[r][0], P[r][C >> 1]) && eq(P[r][0], P[r][C >> 2])) { // pole
      const s = [0, 0, 0]; for (let c = 0; c < C; c++) for (let j = 0; j < 3; j++) s[j] += N[(r * C + c) * 3 + j];
      for (let c = 0; c < C; c++) for (let j = 0; j < 3; j++) N[(r * C + c) * 3 + j] = s[j];
    }
    const sg = orient === 'out' ? (vote >= 0 ? 1 : -1) : orient, map = new Map();
    const get = (r, c, reg) => {
      const key = (r * C + c) * 128 + reg.charCodeAt(0); let v = map.get(key);
      if (v === undefined) {
        const j = (r * C + c) * 3, x = N[j] * sg, y = N[j + 1] * sg, z = N[j + 2] * sg, l = Math.hypot(x, y, z) || 1, q = P[r][c];
        v = this.vert(q[0], q[1], q[2], x / l, y / l, z / l, reg); map.set(key, v);
      }
      return v;
    };
    for (let r = 0, f = 0; r < R - 1; r++) for (let c = 0; c < C - 1; c++, f++) {
      if (skip && skip(r, c)) continue;
      const n = fn[f], l = Math.hypot(n[0], n[1], n[2]); if (l < 1e-11) continue;
      const reg = this.regionOf((n[1] / l) * sg), pa = P[r][c], pb = P[r][c + 1], pd = P[r + 1][c], pe = P[r + 1][c + 1];
      const a = get(r, c, reg), b = get(r, c + 1, reg), d = get(r + 1, c, reg), e = get(r + 1, c + 1, reg);
      const t1 = !eq(pa, pb) && !eq(pb, pe), t2 = !eq(pa, pd) && !eq(pd, pe);
      if (sg > 0) { if (t1) this.i.push(a, b, e); if (t2) this.i.push(a, e, d); } else { if (t1) this.i.push(a, e, b); if (t2) this.i.push(a, d, e); }
    }
    return this;
  }
  /** Flat convex polygon with a hard normal facing dir. */
  poly(pts, dir) {
    const a = pts[0], b = pts[1], c = pts[2];
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz); if (l < 1e-9) return this; nx /= l; ny /= l; nz /= l;
    const f = nx * dir[0] + ny * dir[1] + nz * dir[2] < 0 ? -1 : 1, reg = this.regionOf(ny * f);
    const v = pts.map((q) => this.vert(q[0], q[1], q[2], nx * f, ny * f, nz * f, reg));
    for (let i = 1; i < v.length - 1; i++) f > 0 ? this.i.push(v[0], v[i], v[i + 1]) : this.i.push(v[0], v[i + 1], v[i]);
    return this;
  }
  /** Thin double-sided plate */
  plate(pts, n, th = 0.02) {
    const A = pts.map((p) => p.map((q, i) => q + (n[i] * th) / 2)), B = pts.map((p) => p.map((q, i) => q - (n[i] * th) / 2)), c = [0, 1, 2].map((i) => pts.reduce((s, p) => s + p[i], 0) / pts.length);
    this.poly(A, n).poly(B, n.map((q) => -q));
    for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; this.poly([A[i], A[j], B[j], B[i]], [0, 1, 2].map((k) => (pts[i][k] + pts[j][k]) / 2 - c[k])); }
    return this;
  }
  box(cx, cy, cz, sx, sy, sz, rx = 0, taper = 1) {
    const h = [sx / 2, sy / 2, sz / 2], q = (x, y, z) => { const t = y > 0 ? taper : 1, Y = y * h[1], Z = z * h[2] * t; return [cx + x * h[0] * t, cy + Y * cos(rx) - Z * sin(rx), cz + Y * sin(rx) + Z * cos(rx)]; };
    for (const [ax, s] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]) {
      const f = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const a = [0, 0, 0]; a[ax] = s; a[(ax + 1) % 3] = u; a[(ax + 2) % 3] = v; return q(a[0], a[1], a[2]); });
      this.poly(f, [(f[0][0] + f[2][0]) / 2 - cx, (f[0][1] + f[2][1]) / 2 - cy, (f[0][2] + f[2][2]) / 2 - cz]);
    }
    return this;
  }
  /** Surface of revolution along dir from p0; prof = [[dist, r], ...]; orient +1 = outward when dist increases */
  lathe(p0, dir, prof, seg = 12, orient = 1) {
    const d = new THREE.Vector3(...dir).normalize(), u = new THREE.Vector3(abs(d.y) > 0.9 ? 1 : 0, abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize(), v = d.clone().cross(u);
    return this.grid(prof.map(([t, r]) => range(0, TAU, seg).map((a) => { const c = cos(a) * r, s = sin(a) * r; return [p0[0] + d.x * t + u.x * c + v.x * s, p0[1] + d.y * t + u.y * c + v.y * s, p0[2] + d.z * t + u.z * c + v.z * s]; })), { closed: true, orient });
  }
  cyl(a, b, r0, r1 = r0, seg = 8, caps = true) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(d[0], d[1], d[2]);
    this.lathe(a, d, [[0, r0], [L, r1]], seg);
    if (caps) { if (r0 > 0.001) this.lathe(a, d, [[0, 0], [0, r0]], seg); if (r1 > 0.001) this.lathe(a, d, [[L, r1], [L, 0]], seg); }
    return this;
  }
  /** Bent tube through points */
  tube(pts, r, seg = 8) { for (let i = 0; i < pts.length - 1; i++) this.cyl(pts[i], pts[i + 1], Array.isArray(r) ? r[i] : r, Array.isArray(r) ? r[i + 1] : r, seg, i === 0 || i === pts.length - 2); return this; }
  ellipsoid(cx, cy, cz, rx, ry, rz, nu = 10, nv = 7, v0 = 0, v1 = PI) { return this.grid(range(v0, v1, nv).map((t) => range(0, TAU, nu).map((a) => [cx + rx * sin(t) * cos(a), cy + ry * cos(t), cz + rz * sin(t) * sin(a)])), { closed: true }); }
  wheel(x, y, z, r, w, seg = 16) {
    this.flat('#17181a', 0.9).lathe([x - w / 2, y, z], [1, 0, 0], [[0, r * 0.62], [0, r * 0.86], [w * 0.2, r * 0.98], [w * 0.5, r], [w * 0.8, r * 0.98], [w, r * 0.86], [w, r * 0.62]], seg);
    const h = max(8, seg - 6); this.flat('#c9ccce', 0.45, 0.3).lathe([x - w * 0.45, y, z], [1, 0, 0], [[0, 0], [0, r * 0.2], [w * 0.14, r * 0.45], [0, r * 0.64]], h).lathe([x + w * 0.45, y, z], [-1, 0, 0], [[0, 0], [0, r * 0.2], [w * 0.14, r * 0.45], [0, r * 0.64]], h);
    return this;
  }
  /** Superellipse body loft. table rows [s, halfW, top, bottom, centreY, nUpper, nLower, centreX?]. */
  loft(f, ss, seg, z0, { skip = null, shear = 0, orient = 1, inflate = 0, a0 = 0, a1 = TAU } = {}) {
    return this.grid(ss.map((s) => range(a0, a1, seg).map((a) => sect(f, s, a, z0, shear, inflate))), { closed: a1 - a0 > 6.28, skip: skip && ((r, c) => skip((ss[r] + ss[r + 1]) / 2, lerp(a0, a1, (c + 0.5) / seg))), orient });
  }
  /** Aerofoil patch. le0/le1 leading edge ends, chords along +Z, n = thickness direction; [u0,u1] span, [v0,v1] chord. */
  wing({ le0, le1, c0, c1, t0 = 0.05, t1 = t0, n = [0, 1, 0], u0 = 0, u1 = 1, v0 = 0, v1 = 1, nu = 4, nv = 7, camber = 0, tip = 0, caps = true, us = null }) {
    const foil = (x, t) => 5 * t * (0.2969 * sqrt(max(x, 0)) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4) + 0.0012;
    const vs = range(0, 1, nv).map((q) => (v0 === 0 ? v1 * q * q * (1.6 - 0.6 * q) : lerp(v0, v1, q)));
    const d = [le1[0] - le0[0], le1[1] - le0[1]], dl = Math.hypot(d[0], d[1]) || 1;
    const at = (u, x, side, k = 1, off = 0) => {
      const c = lerp(c0, c1, u), h = (camber * 4 * x * (1 - x) + side * foil(x, lerp(t0, t1, u)) * k) * c;
      return [lerp(le0[0], le1[0], u) + n[0] * h + (d[0] / dl) * off, lerp(le0[1], le1[1], u) + n[1] * h + (d[1] / dl) * off, lerp(le0[2], le1[2], u) + x * c + n[2] * h];
    };
    const ring = (u, k = 1, off = 0) => {
      const r = []; for (let i = nv; i >= 0; i--) r.push(at(u, vs[i], 1, k, off));
      if (v0 > 0) { const a = at(u, v0, 1, k, off), b = at(u, v0, -1, k, off), h = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 0.45; r.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 - h]); }
      for (let i = v0 === 0 ? 1 : 0; i <= nv; i++) r.push(at(u, vs[i], -1, k, off));
      return r;
    };
    const U = us || range(u0, u1, nu), P = U.map((u) => ring(u));
    if (tip) { const h = t1 * c1 * tip; P.push(ring(1, 0.8, h * 0.45), ring(1, 0.35, h * 0.85), ring(1, 0, h)); }
    this.grid(P);
    if (v1 < 0.999) for (let j = 0; j < U.length - 1; j++) this.poly([at(U[j], v1, 1), at(U[j + 1], v1, 1), at(U[j + 1], v1, -1), at(U[j], v1, -1)], [0, 0, 1]);
    if (caps) for (const [u, s] of tip ? [[U[0], -1]] : [[U[0], -1], [U[U.length - 1], 1]]) {
      const r = ring(u), dir = [d[0] * s, d[1] * s, 0], L = r.length - 1;
      for (let i = 0; i < r.length >> 1; i++) i + 1 < L - 1 - i ? this.poly([r[i], r[i + 1], r[L - 1 - i], r[L - i]], dir) : i + 1 < L - i && this.poly([r[i], r[i + 1], r[L - i]], dir);
    }
    return this;
  }
  /** Runs fn, then adds the mirror image, mapping bones named *R to *L. */
  mirror(fn) {
    const v0 = this.p.length / 3, i0 = this.i.length; fn();
    const v1 = this.p.length / 3, i1 = this.i.length, d = v1 - v0, mb = (b) => { const nm = this.names[b]; return nm.endsWith('R') ? this.names.indexOf(nm.slice(0, -1) + 'L') : b; };
    for (let v = v0; v < v1; v++) {
      this.p.push(-this.p[v * 3], this.p[v * 3 + 1], this.p[v * 3 + 2]); this.n.push(-this.n[v * 3], this.n[v * 3 + 1], this.n[v * 3 + 2]);
      for (let j = 0; j < 3; j++) { this.c.push(this.c[v * 3 + j]); this.m.push(this.m[v * 3 + j]); }
      this.uv.push(this.uv[v * 2], this.uv[v * 2 + 1]); this.b.push(mb(this.b[v * 2]), mb(this.b[v * 2 + 1])); this.w.push(this.w[v]);
    }
    for (let i = i0; i < i1; i += 3) this.i.push(this.i[i] + d, this.i[i + 2] + d, this.i[i + 1] + d);
    return this;
  }
  /** Conforming decal: projects a grid onto existing triangles. right x up faces the viewer. rect in 0..1 atlas units. */
  decal(out, rect, center, right, up, w, h, { nx = 6, ny = 4, off = 0.01, reach = 3 } = {}) {
    const R = new THREE.Vector3(...right).normalize(), U = new THREE.Vector3(...up).normalize(), D = R.clone().cross(U).normalize(), p = this.p, n = this.n, ix = this.i, C = new THREE.Vector3(...center), O = new THREE.Vector3(), H = [], cand = [];
    U.copy(D).cross(R);
    for (let i = 0; i < ix.length; i += 3) {
      let lx = 1e9, hx = -1e9, ly = 1e9, hy = -1e9;
      for (let k = 0; k < 3; k++) { const v = ix[i + k] * 3, a = p[v] - C.x, b = p[v + 1] - C.y, c = p[v + 2] - C.z, X = a * R.x + b * R.y + c * R.z, Y = a * U.x + b * U.y + c * U.z; lx = min(lx, X); hx = max(hx, X); ly = min(ly, Y); hy = max(hy, Y); }
      if (lx < w && hx > -w && ly < h && hy > -h) cand.push(ix[i] * 3, ix[i + 1] * 3, ix[i + 2] * 3);
    }
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const s = i / nx, t = j / ny; O.copy(C).addScaledVector(R, (s - 0.5) * w).addScaledVector(U, (0.5 - t) * h).addScaledVector(D, reach / 2);
      let best = reach, bn = null, bb = 0; const dx = -D.x, dy = -D.y, dz = -D.z;
      for (let q = 0; q < cand.length; q += 3) {
        const a = cand[q], b = cand[q + 1], c = cand[q + 2], e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2], e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz; if (det < 1e-9) continue;
        const tx = O.x - p[a], ty = O.y - p[a + 1], tz = O.z - p[a + 2], u = (tx * px + ty * py + tz * pz) / det; if (u < -0.002 || u > 1.002) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dy * qy + dz * qz) / det; if (v < -0.002 || u + v > 1.002) continue;
        const T = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (T > 0 && T < best) { best = T; bb = this.b[(a / 3) * 2]; bn = [0, 1, 2].map((k) => n[a + k] * (1 - u - v) + n[b + k] * u + n[c + k] * v); }
      }
      H.push(bn && { x: O.x - D.x * (best - off), y: O.y - D.y * (best - off), z: O.z - D.z * (best - off), n: bn, b: bb, s, t, d: best });
    }
    const id = H.map((q) => { if (!q) return -1; const l = Math.hypot(...q.n) || 1; out.B = q.b; const v = out.vert(q.x, q.y, q.z, q.n[0] / l, q.n[1] / l, q.n[2] / l, 'w'); out.uv[v * 2] = rect[0] + q.s * rect[2]; out.uv[v * 2 + 1] = rect[1] + q.t * rect[3]; return v; });
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = [j * (nx + 1) + i, j * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i, (j + 1) * (nx + 1) + i + 1], q = k.map((e) => H[e]);
      if (q.some((e) => !e) || max(q[0].d, q[1].d, q[2].d, q[3].d) - min(q[0].d, q[1].d, q[2].d, q[3].d) > 0.3) continue;
      out.i.push(id[k[0]], id[k[2]], id[k[1]], id[k[1]], id[k[2]], id[k[3]]);
    }
    return this;
  }
  /** Approximate per-vertex ambient occlusion through a coarse occupancy grid. skip(boneName) = not an occluder */
  bakeAO(skip = () => false, cell = 0.2) {
    const p = this.p, n = this.n, ix = this.i, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], sk = this.names.map(skip);
    for (let i = 0; i < p.length; i++) { lo[i % 3] = min(lo[i % 3], p[i]); hi[i % 3] = max(hi[i % 3], p[i]); }
    const D = lo.map((l, i) => Math.ceil((hi[i] - l) / cell) + 3), G = new Uint8Array(D[0] * D[1] * D[2]);
    const at = (x, y, z) => { const a = Math.floor((x - lo[0]) / cell + 1), b = Math.floor((y - lo[1]) / cell + 1), c = Math.floor((z - lo[2]) / cell + 1); return a < 0 || b < 0 || c < 0 || a >= D[0] || b >= D[1] || c >= D[2] ? -1 : a + D[0] * (b + D[1] * c); };
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3; if (sk[this.b[ix[i] * 2]]) continue;
      const L = max(Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]), Math.hypot(p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2])), k = min(60, Math.ceil(L / (cell * 0.6)));
      for (let u = 0; u <= k; u++) for (let v = 0; v <= k - u; v++) { const s = u / k, t = v / k, g = at(p[a] + (p[b] - p[a]) * s + (p[c] - p[a]) * t, p[a + 1] + (p[b + 1] - p[a + 1]) * s + (p[c + 1] - p[a + 1]) * t, p[a + 2] + (p[b + 2] - p[a + 2]) * s + (p[c + 2] - p[a + 2]) * t); if (g >= 0) G[g] = 1; }
    }
    const dirs = range(0, 21, 21).map((i) => { const y = 1 - (2 * (i + 0.5)) / 22, r = sqrt(1 - y * y), a = i * 2.39996; return [cos(a) * r, y, sin(a) * r]; });
    for (let j = 0; j < p.length; j += 3) {
      let occ = 0, tot = 0; const o = cell * 1.7;
      for (const d of dirs) {
        const c = d[0] * n[j] + d[1] * n[j + 1] + d[2] * n[j + 2]; if (c < 0.12) continue; tot += c;
        for (let s = 0; s < 8; s++) { const t = s * cell * 1.05, g = at(p[j] + n[j] * o + d[0] * t, p[j + 1] + n[j + 1] * o + d[1] * t, p[j + 2] + n[j + 2] * o + d[2] * t); if (g < 0) break; if (G[g]) { occ += c * (1 - s / 9); break; } }
      }
      this.m[j + 2] *= tot ? 1 - 0.85 * (occ / tot) : 1;
    }
    return this;
  }
  geometry() {
    const g = new THREE.BufferGeometry(), nv = this.p.length / 3, si = new Uint8Array(nv * 4), sw = new Uint8Array(nv * 4), mt = new Uint8Array(nv * 4), nn = new Int16Array(nv * 4);
    for (let i = 0; i < nv; i++) {
      si[i * 4] = this.b[i * 2]; si[i * 4 + 1] = this.b[i * 2 + 1]; const w = Math.round(this.w[i] * 255); sw[i * 4] = w; sw[i * 4 + 1] = 255 - w;
      for (let j = 0; j < 3; j++) { mt[i * 4 + j] = clamp(this.m[i * 3 + j]) * 255 + 0.5; nn[i * 4 + j] = Math.round(clamp(this.n[i * 3 + j], -1, 1) * 32767); }
    }
    const A = (k, b) => g.setAttribute(k, b);
    A('position', new THREE.Float32BufferAttribute(this.p, 3)); A('normal', new THREE.BufferAttribute(nn, 4, true)); A('uv', new THREE.Float32BufferAttribute(this.uv, 2)); A('color', new THREE.Float32BufferAttribute(this.c, 3));
    A('aMat', new THREE.BufferAttribute(mt, 4, true)); A('skinIndex', new THREE.BufferAttribute(si, 4)); A('skinWeight', new THREE.BufferAttribute(sw, 4, true));
    g.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    return g;
  }
}
/** Superellipse section point; a = 0 at the right side (+X), PI/2 top, PI left, 3PI/2 bottom. */
function sect(f, s, a, z0, shear = 0, inf = 0) {
  const c = cos(a), q = sin(a), up = q >= 0, cy = f(s, 4), n = f(s, up ? 5 : 6), h = (up ? f(s, 2) - cy : cy - f(s, 3)) + inf, y = cy + Math.sign(q) * h * pow(abs(q), 2 / n);
  return [f(s, 7) + Math.sign(c) * (f(s, 1) + inf) * pow(abs(c), 2 / n), y, s - z0 - shear * (y - cy)];
}

// ------------------------------------------------------------------------------------------------ rig
/** Rigid part transforms in aircraft space, fed straight to the bone texture (three's world-space path is bypassed). */
class Rig extends THREE.Skeleton {
  constructor(parts) {
    super(parts.map(() => new THREE.Bone()));
    this.parts = parts; this.idx = {}; this.init(); parts.forEach((q, i) => { this.idx[q.name] = i; new THREE.Matrix4().toArray(this.boneMatrices, i * 16); });
    this.computeBoneTexture(); this.update = () => {};
  }
  /** Rotate a part about its axis by ang and scale it by sx,sy,sz about its pivot, optional translation. */
  set(name, ang, sx = 1, sy = sx, sz = sx, dx = 0, dy = 0, dz = 0) {
    const i = this.idx[name]; if (i === undefined) return;
    const { pivot: p, axis: a } = this.parts[i], m = this.boneMatrices, o = i * 16, c = cos(ang), s = sin(ang), t = 1 - c, x = a[0], y = a[1], z = a[2];
    const r0 = (t * x * x + c) * sx, r1 = (t * x * y + s * z) * sx, r2 = (t * x * z - s * y) * sx, r4 = (t * x * y - s * z) * sy, r5 = (t * y * y + c) * sy, r6 = (t * y * z + s * x) * sy, r8 = (t * x * z + s * y) * sz, r9 = (t * y * z - s * x) * sz, r10 = (t * z * z + c) * sz;
    m[o] = r0; m[o + 1] = r1; m[o + 2] = r2; m[o + 4] = r4; m[o + 5] = r5; m[o + 6] = r6; m[o + 8] = r8; m[o + 9] = r9; m[o + 10] = r10;
    m[o + 12] = p[0] + dx - (r0 * p[0] + r4 * p[1] + r8 * p[2]); m[o + 13] = p[1] + dy - (r1 * p[0] + r5 * p[1] + r9 * p[2]); m[o + 14] = p[2] + dz - (r2 * p[0] + r6 * p[1] + r10 * p[2]);
  }
  /** Compose with a parent part (child was set first). */
  under(name, parent) {
    const A = this.boneMatrices, a = this.idx[parent] * 16, b = this.idx[name] * 16, r = Rig.tmp;
    for (let c = 0; c < 4; c++) for (let q = 0; q < 4; q++) r[c * 4 + q] = A[a + q] * A[b + c * 4] + A[a + 4 + q] * A[b + c * 4 + 1] + A[a + 8 + q] * A[b + c * 4 + 2] + A[a + 12 + q] * A[b + c * 4 + 3];
    for (let q = 0; q < 16; q++) A[b + q] = r[q];
  }
  flush() { this.boneTexture.needsUpdate = true; }
}
Rig.tmp = new Float64Array(16);
/** def: {name:[pivot, axis]}; names ending R get a mirrored L twin (same angle = mirrored motion). */
function makeParts(def) {
  const out = [{ name: 'body', pivot: [0, 0, 0], axis: [1, 0, 0] }];
  for (const k in def) {
    const [p, a = [1, 0, 0]] = def[k], l = Math.hypot(...a), ax = a.map((q) => q / l); out.push({ name: k, pivot: p, axis: ax });
    if (k.endsWith('R')) out.push({ name: k.slice(0, -1) + 'L', pivot: [-p[0], p[1], p[2]], axis: [ax[0], -ax[1], -ax[2]] });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ textures
let noiseC = null;
function noiseCanvas() {
  if (noiseC) return noiseC;
  const N = 256, c = mkCanvas(N), g = c.getContext('2d'), im = g.createImageData(N, N), acc = new Float32Array(N * N); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let o = 4, amp = 1; o <= 128; o *= 2, amp *= 0.62) {
    const L = Float32Array.from({ length: o * o }, rnd);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = (x / N) * o, fy = (y / N) * o, x0 = fx | 0, y0 = fy | 0, tx = smooth(0, 1, fx - x0), ty = smooth(0, 1, fy - y0), x1 = (x0 + 1) % o, y1 = (y0 + 1) % o;
      acc[y * N + x] += amp * (lerp(lerp(L[y0 * o + x0], L[y0 * o + x1], tx), lerp(L[y1 * o + x0], L[y1 * o + x1], tx), ty) - 0.5);
    }
  }
  for (let i = 0; i < N * N; i++) { const v = clamp(0.5 + acc[i] * 0.55) * 255; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  g.putImageData(im, 0, 0); return (noiseC = c);
}
function mkCanvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/** Planar atlas: regions t (top, mirrored), b (bottom, mirrored), s (side), w (white texel). Drawing is done in metres. */
class Atlas {
  /** reg: {t:[a0,a1,row0,row1], ...} rows in 1/1024 units */
  constructor(size, z0, z1, reg) { this.size = size; this.z0 = z0; this.z1 = z1; this.reg = reg; }
  uv(r, x, y, z) {
    if (r === 'w') return [0.5, 0.9965];
    const R = this.reg[r], a = r === 's' ? y : abs(x), u = (z - this.z0) / (this.z1 - this.z0), f = clamp((a - R[0]) / (R[1] - R[0]), 0.004, 0.996);
    return [clamp(u, 0.001, 0.999), lerp(R[2], R[3], r === 's' ? 1 - f : f) / 1024];
  }
  begin(withHeight) {
    const S = this.size; this.C = mkCanvas(S); this.c = this.C.getContext('2d'); this.withHeight = withHeight; this.list = [this.c];
    this.c.fillStyle = '#fff'; this.c.fillRect(0, 0, S, S);
    if (withHeight) { this.H = mkCanvas(S); this.h = this.H.getContext('2d', { willReadFrequently: true }); this.h.fillStyle = '#808080'; this.h.fillRect(0, 0, S, S); this.list.push(this.h); }
    return this;
  }
  /** fn(ctx, isHeight, px) with ctx in metres: X = z, Y = |x| (t,b) or y (s, up is +). px = metres per texel. */
  in(r, fn) {
    const S = this.size, R = this.reg[r], sx = S / (this.z1 - this.z0), y0 = (R[2] / 1024) * S, y1 = (R[3] / 1024) * S, sy = (y1 - y0) / (R[1] - R[0]);
    for (const g of this.list) {
      g.save(); g.beginPath(); g.rect(0, y0, S, y1 - y0); g.clip();
      if (r === 's') g.setTransform(sx, 0, 0, -sy, -this.z0 * sx, y1 + R[0] * sy); else g.setTransform(sx, 0, 0, sy, -this.z0 * sx, y0 - R[0] * sy);
      fn(g, g === this.h, 1 / sx); g.restore();
    }
    return this;
  }
  noise(mode, alpha, sx, sy) {
    const g = this.c, S = this.size, k = S / 1024; g.save(); g.globalCompositeOperation = mode; g.globalAlpha = alpha;
    for (let x = 0; x < S; x += 256 * sx * k) for (let y = 0; y < S; y += 256 * sy * k) g.drawImage(noiseCanvas(), x, y, 256 * sx * k, 256 * sy * k);
    g.restore(); return this;
  }
  textures(aniso = 4) {
    const S = this.size; this.c.fillStyle = '#fff'; this.c.fillRect(0, S * 0.99, S, S * 0.01);
    const map = new THREE.CanvasTexture(this.C); map.flipY = false; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = aniso; let normalMap = null;
    if (this.withHeight) {
      const src = this.h.getImageData(0, 0, S, S).data, out = new Uint8Array(S * S * 2), k = 1.7;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const l = src[(y * S + max(x - 1, 0)) * 4], r = src[(y * S + min(x + 1, S - 1)) * 4], u = src[(max(y - 1, 0) * S + x) * 4], d = src[(min(y + 1, S - 1) * S + x) * 4];
        const nx = ((l - r) / 255) * k, ny = ((u - d) / 255) * k, q = 1 / sqrt(nx * nx + ny * ny + 1); out[(y * S + x) * 2] = (nx * q * 0.5 + 0.5) * 255 + 0.5; out[(y * S + x) * 2 + 1] = (ny * q * 0.5 + 0.5) * 255 + 0.5;
      }
      normalMap = new THREE.DataTexture(out, S, S, THREE.RGFormat); normalMap.minFilter = THREE.LinearMipmapLinearFilter; normalMap.magFilter = THREE.LinearFilter; normalMap.generateMipmaps = true; normalMap.anisotropy = aniso; normalMap.needsUpdate = true;
      this.H.width = this.H.height = 1;
    }
    this.C = this.c = this.H = this.h = this.list = null; return { map, normalMap };
  }
}
/** Panel lines (polylines in metres). */
function lines(g, isH, px, list, a = 0.3, w = 1) {
  g.strokeStyle = isH ? 'rgba(40,40,40,1)' : `rgba(22,26,30,${a})`; g.lineWidth = px * w * (isH ? 1.6 : 1.15); g.lineJoin = 'round';
  for (const l of list) { g.beginPath(); l.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.stroke(); }
}
function hatch(g, isH, px, x, y, w, h, tone = 'rgba(30,34,38,.10)') { if (!isH && tone) { g.fillStyle = tone; g.fillRect(x, y, w, h); } lines(g, isH, px, [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]], 0.36); }
function rivets(g, isH, px, x0, y0, x1, y1, step = 0.1) {
  const n = (Math.hypot(x1 - x0, y1 - y0) / step) | 0; g.fillStyle = isH ? 'rgba(170,170,170,.7)' : 'rgba(20,24,28,.18)'; for (let i = 0; i <= n; i++) g.fillRect(lerp(x0, x1, i / n) - px * 0.5, lerp(y0, y1, i / n) - px * 0.5, px, px);
}
function streak(g, x, y, len, w, col, a) { const l = g.createLinearGradient(x, 0, x + len, 0); l.addColorStop(0, `rgba(${col},${a})`); l.addColorStop(1, `rgba(${col},0)`); g.fillStyle = l; g.fillRect(x, y - w / 2, len, w); }
function blob(g, pts, col, blur = 0) { // smooth closed curve
  g.fillStyle = col; g.beginPath(); const n = pts.length, mid = (i) => [(pts[i % n][0] + pts[(i + 1) % n][0]) / 2, (pts[i % n][1] + pts[(i + 1) % n][1]) / 2]; g.moveTo(...mid(n - 1)); for (let i = 0; i < n; i++) g.quadraticCurveTo(pts[i][0], pts[i][1], ...mid(i)); g.fill();
}
const LEAF = 'm-90 2030 45-863a95 95 0 0 0-111-98l-859 151 116-320a65 65 0 0 0-20-73l-941-762 212-99a65 65 0 0 0 34-79l-186-572 542 115a65 65 0 0 0 73-38l105-247 423 454a65 65 0 0 0 111-57l-204-1052 327 189a65 65 0 0 0 91-27l332-652 332 652a65 65 0 0 0 91 27l327-189-204 1052a65 65 0 0 0 111 57l423-454 105 247a65 65 0 0 0 73 38l542-115-186 572a65 65 0 0 0 34 79l212 99-941 762a65 65 0 0 0-20 73l116 320-859-151a95 95 0 0 0-111 98l45 863z';
function leaf(g, x, y, r, col) { g.save(); g.translate(x, y); g.scale(r / 2030, r / 2030); g.fillStyle = col; g.fill(new Path2D(LEAF)); g.restore(); }
function star(g, x, y, r, col) { g.fillStyle = col; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -PI / 2 + (i * PI) / 5, q = i % 2 ? r * 0.382 : r; g.lineTo(x + cos(a) * q, y + sin(a) * q); } g.closePath(); g.fill(); }
/** 512-unit decal sheet; R = helper that converts px rects to uv */
function decalTexture(size, draw) {
  const C = mkCanvas(size), g = C.getContext('2d'); g.scale(size / 512, size / 512); draw(g);
  const t = new THREE.CanvasTexture(C); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.premultiplyAlpha = true; return t;
}
const rc = (x, y, w, h) => [x / 512, y / 512, w / 512, h / 512];

// ------------------------------------------------------------------------------------------------ materials
const KEY = 'aircraft-2';
function patchVaryings(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aMat; varying vec3 vMat;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat.xyz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vMat;')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( vMat.x + ( 0.25 - dot( diffuseColor.rgb, vec3( 0.333 ) ) ) * 0.22 * ( 1.0 - vMat.y ), 0.05, 1.0 );')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y;')
    .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= vMat.z; reflectedLight.indirectSpecular *= vMat.z; reflectedLight.directDiffuse *= mix( 1.0, vMat.z, 0.35 );');
}
function paintMaterial(tex, side) {
  const m = new THREE.MeshStandardMaterial({ map: tex ? tex.map : null, vertexColors: true, roughness: 1, metalness: 1 }), nm = tex && tex.normalMap; if (side) m.side = side;
  if (nm) { m.normalMap = nm; m.normalScale.set(0.5, 0.5); }
  m.onBeforeCompile = (sh) => {
    patchVaryings(sh);
    if (nm) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', 'vec3 mapN; mapN.xy = ( texture2D( normalMap, vNormalMapUv ).xy * 2.0 - 1.0 ) * normalScale; mapN.z = sqrt( max( 1.0 - dot( mapN.xy, mapN.xy ), 0.05 ) ); normal = normalize( tbn * mapN );');
  };
  m.customProgramCacheKey = () => KEY + (nm ? 'n' : ''); return m;
}
function decalMaterial(tex) {
  const m = new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 1, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.onBeforeCompile = (sh) => { patchVaryings(sh); sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', 'vec4 dt = texture2D( map, vMapUv ); if ( dt.a < 0.02 ) discard; diffuseColor = vec4( dt.rgb / max( dt.a, 0.02 ), dt.a * 0.94 );'); };
  m.customProgramCacheKey = () => KEY + 'd'; return m;
}
/** Glass: tinted absorbing base plus full-strength reflections (not scaled by opacity). No transmission pass. */
function glassMaterial({ color, opacity, edge, specular = '#ffffff', envMapIntensity = 1, rough = 0.03, side = THREE.FrontSide }) {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: rough, metalness: 0, ior: 1.6, specularColor: new THREE.Color(specular), envMapIntensity, transparent: true, opacity, depthWrite: false, side });
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.OneFactor; m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `float gf = pow( 1.0 - abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) ), 3.0 );
      float ga = mix( opacity, ${edge.toFixed(2)}, gf ); gl_FragColor = vec4( totalDiffuse * ga + min( totalSpecular, vec3( 40.0 ) ), ga );`).replace('#include <premultiplied_alpha_fragment>', '');
  };
  m.customProgramCacheKey = () => KEY + 'g' + edge; return m;
}
/** Emissive scale following scene brightness, since the host raises exposure at dusk. */
const emScale = (env) => (env && env.sunColor && env.ambient ? clamp(Math.pow((env.sunColor.g * 0.3 + env.ambient.g * 0.5) / 4, 0.8), 0.05, 1.2) : 1);
const ADD = { transparent: true, depthWrite: false, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };

const PLUME_VS = `precision highp float;
attribute vec4 aEng; varying vec3 vP; flat varying vec3 vCam; flat varying vec4 vE; uniform float uLen, uRad, uOpen;
void main(){
  vec3 q = position; vE = aEng; // aEng: engine centre, kind (0 plume box, 1 glow disc)
  if ( aEng.w < 0.5 ) q = vec3( q.xy * uRad * 1.75, q.z * uLen ); else q.xy *= uOpen;
  vP = q; q += aEng.xyz; vCam = ( inverse( modelViewMatrix ) * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz - aEng.xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( q, 1.0 );
}`;
const PLUME_FS = `precision highp float; precision highp int;
varying vec3 vP; flat varying vec3 vCam; flat varying vec4 vE;
uniform float uLen, uRad, uAb, uGlow, uTime, uGain; uniform vec3 uCore, uMid, uEdge;
float h31( vec3 p ){ p = fract( p * vec3( .1031, .1030, .0973 ) ); p += dot( p, p.yxz + 33.33 ); return fract( ( p.x + p.y ) * p.z ); }
float n3( vec3 p ){ vec3 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f );
  return mix( mix( mix( h31( i ), h31( i + vec3( 1, 0, 0 ) ), f.x ), mix( h31( i + vec3( 0, 1, 0 ) ), h31( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( h31( i + vec3( 0, 0, 1 ) ), h31( i + vec3( 1, 0, 1 ) ), f.x ), mix( h31( i + vec3( 0, 1, 1 ) ), h31( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z ); }
vec3 emit( vec3 p ){
  float q = clamp( p.z / uLen, 0., 1. ), rr = length( p.xy ) / uRad;
  float n = n3( vec3( p.xy * 5., p.z * 2.2 - uTime * 26. ) + vE.xyz * 7. );
  float w = mix( .94, .60, smoothstep( 0., .5, q ) ) * ( 1. + q * .35 ); // contracts, then feathers out
  float r = rr / w + ( n - .5 ) * ( .10 + q * .7 );
  float body = exp( -r * r * 2.6 ) * pow( 1. - q, 1.5 );
  float shell = exp( -pow( ( r - .86 ) * 4.2, 2. ) ) * pow( 1. - q, 1.2 ) * smoothstep( 0., .06, q ) * exp( -q * 7. ); // blue only at the nozzle lip
  float d = uRad * 2.15, c = p.z / d - .18, k = floor( c + .5 ), f = c - k; // shock diamonds
  float dia = ( k >= 0. ) ? smoothstep( .36, .0, abs( f ) * .85 + rr * ( .72 + k * .1 ) ) * exp( -k * .42 ) * clamp( ( 1. - q ) * 2.2, 0., 1. ) : 0.;
  float train = smoothstep( .5, .0, rr ) * pow( 1. - q, 2. );
  vec3 e = uMid * body * 1.15 + uEdge * shell * .16 + uCore * ( dia * 3.4 + train * .55 );
  e += uCore * exp( -p.z * 3.2 ) * exp( -rr * rr * 2.2 ) * 1.6;
  return e * ( .75 + .5 * n );
}
void main(){
  if ( vE.w > .5 ) { // hot turbine face / flame holder seen down the pipe
    float r = length( vP.xy ) / uRad, a = atan( vP.y, vP.x );
    float ring = exp( -pow( ( r - .55 ) * 7., 2. ) ) + .6 * exp( -r * r * 14. );
    vec3 g = mix( vec3( 1., .22, .04 ), vec3( 1., .62, .28 ), uAb ) * ( ring * ( .75 + .25 * cos( a * 16. ) ) + .35 ) * smoothstep( 1.05, .8, r );
    gl_FragColor = vec4( g * uGlow, 0. ); return;
  }
  if ( uAb < .004 ) discard;
  vec3 ro = vCam, rd = normalize( vP - vCam ); float R = uRad * 1.72;
  float tz0 = ( 0. - ro.z ) / ( abs( rd.z ) < 1e-5 ? 1e-5 : rd.z ), tz1 = ( uLen - ro.z ) / ( abs( rd.z ) < 1e-5 ? 1e-5 : rd.z );
  float tn = max( min( tz0, tz1 ), 0. ), tf = max( tz0, tz1 );
  float A = max( dot( rd.xy, rd.xy ), 1e-6 ), B = dot( ro.xy, rd.xy ), D = B * B - A * ( dot( ro.xy, ro.xy ) - R * R );
  if ( D < 0. ) discard; D = sqrt( D ); tn = max( tn, ( -B - D ) / A ); tf = min( tf, ( -B + D ) / A ); if ( tf <= tn ) discard;
  float dt = ( tf - tn ) / float( STEPS ), j = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) );
  vec3 s = vec3( 0. ); for ( int i = 0; i < STEPS; i ++ ) s += emit( ro + rd * ( tn + ( float( i ) + mix( .25, .75, j ) ) * dt ) );
  gl_FragColor = vec4( s * min( dt, .35 ) / uRad * uAb * uGain, 0. );
}`;
/** Volumetric (short ray march inside a box) afterburner + hot nozzle interior, all engines in one additive draw. */
function makePlume(engines, rad, { steps = 14, core = '#ffd9a0', mid = '#ff9a3c', edge = '#58a0ff', gain = 2.6, glowDepth = -0.75, len = 6 } = {}) {
  const pos = [], eng = [], idx = [];
  for (const e of engines) {
    const o = pos.length / 3; for (const z of [0, 1]) for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(x, y, z); eng.push(...e, 0); }
    for (const q of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]]) idx.push(o + q[0], o + q[1], o + q[2], o + q[0], o + q[2], o + q[3]);
    if (glowDepth) { const c = pos.length / 3; pos.push(0, 0, glowDepth); eng.push(...e, 1); for (let i = 0; i <= 20; i++) { pos.push(cos((i / 20) * TAU) * rad, sin((i / 20) * TAU) * rad, glowDepth); eng.push(...e, 1); if (i) idx.push(c, c + i, c + i + 1); } }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aEng', new THREE.Float32BufferAttribute(eng, 4)); g.setIndex(idx); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, engines[0][2] + len / 2), len);
  const u = { uLen: { value: len }, uRad: { value: rad }, uOpen: { value: 1 }, uAb: { value: 0 }, uGlow: { value: 0 }, uTime: { value: 0 }, uGain: { value: gain }, uCore: { value: new THREE.Color(core) }, uMid: { value: new THREE.Color(mid) }, uEdge: { value: new THREE.Color(edge) } };
  const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: PLUME_VS, fragmentShader: PLUME_FS, defines: { STEPS: steps }, ...ADD }), mesh = new THREE.Mesh(g, m); mesh.name = 'plume'; mesh.renderOrder = 6; let time = Math.random() * 50;
  return { mesh, set(dt, ab, throttle, open, env) {
    time = (time + dt) % 97; const fl = (0.93 + 0.07 * sin(time * 71) * sin(time * 47 + 1.3)) * emScale(env); u.uTime.value = time; u.uAb.value = ab; u.uGain.value = gain * fl; u.uLen.value = len * (0.45 + 0.55 * ab) * (0.97 + 0.03 * sin(time * 53)); u.uOpen.value = open;
    u.uGlow.value = 0.9 * smooth(0.55, 1, throttle) * emScale(env) + 9 * ab * fl; mesh.visible = u.uGlow.value > 0.02;
  }, dispose() { g.dispose(); m.dispose(); } };
}
/** Nav / strobe / landing lights as one Points draw. list: [x,y,z,hex,sizeMetres]; intensities set per frame. */
function makeLights(list) {
  const g = new THREE.BufferGeometry(), I = new Float32Array(list.length), ia = new THREE.BufferAttribute(I, 1), F = (k, a, n) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n)); ia.setUsage(THREE.DynamicDrawUsage);
  F('position', list.flatMap((l) => l.slice(0, 3)), 3); F('aCol', list.flatMap((l) => srgb(l[3])), 3); F('aSize', list.map((l) => l[4]), 1); g.setAttribute('aI', ia); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 28);
  const m = new THREE.ShaderMaterial({ ...ADD, uniforms: { uH: { value: 800 } },
    vertexShader: `precision highp float; attribute vec3 aCol; attribute float aSize, aI; varying vec3 vC; uniform float uH;
      void main(){ vec4 v = modelViewMatrix * vec4( position, 1. ); float d = max( -v.z, .1 ); v.xyz *= 1. - min( .25 / d, .5 ); gl_Position = projectionMatrix * v;
      float s = aSize * uH * projectionMatrix[1][1] * .5 / d; gl_PointSize = clamp( s, 3., 90. ); vC = aCol * aI * clamp( s * s / 9., .12, 1. ); if ( aI <= 0. ) gl_Position = vec4( 2., 2., 2., 1. ); }`,
    fragmentShader: 'precision highp float; varying vec3 vC; void main(){ float f = 1. - length( gl_PointCoord * 2. - 1. ); if ( f < 0. ) discard; gl_FragColor = vec4( vC * ( pow( f, 6. ) * 1.4 + pow( f, 2.5 ) * .03 ), 0. ); }' });
  const mesh = new THREE.Points(g, m), v2 = new THREE.Vector2(); mesh.name = 'lights'; mesh.renderOrder = 7;
  mesh.onBeforeRender = (r) => { const t = r.getRenderTarget(); m.uniforms.uH.value = t ? t.height : r.getDrawingBufferSize(v2).y; m.uniformsNeedUpdate = true; };
  return { mesh, I, flush(env) { const k = emScale(env); for (let i = 0; i < I.length; i++) I[i] *= k; ia.needsUpdate = true; }, dispose() { g.dispose(); m.dispose(); } };
}
/** Propeller blur discs. discs: [x,y,z,r,blades,dir]. alpha driven by rpm. */
function makeDiscs(discs, color = '#1c1e20', tipColor = '#d9b23a') {
  const pos = [], uv = [], idx = [], inf = []; for (const d of discs) { const o = pos.length / 3; for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(d[0] + x * d[3], d[1] + y * d[3], d[2]); uv.push(x, y); inf.push(d[4], d[5]); } idx.push(o, o + 1, o + 2, o, o + 2, o + 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aInf', new THREE.Float32BufferAttribute(inf, 2)); g.setIndex(idx); g.computeBoundingSphere();
  const u = { uA: { value: 0 }, uPh: { value: 0 }, uSun: { value: new THREE.Color(3, 3, 3) }, uDir: { value: new THREE.Vector3(0, 1, 0) }, uC: { value: new THREE.Color(color) }, uT: { value: new THREE.Color(tipColor) } };
  const m = new THREE.ShaderMaterial({ uniforms: u, side: THREE.DoubleSide, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    vertexShader: 'precision highp float; attribute vec2 aInf; varying vec2 vU; flat varying vec2 vI; varying vec3 vW; void main(){ vU = uv; vI = aInf; vec4 w = modelViewMatrix * vec4( position, 1. ); vW = -w.xyz; gl_Position = projectionMatrix * w; }',
    fragmentShader: `precision highp float; varying vec2 vU; flat varying vec2 vI; varying vec3 vW; uniform float uA, uPh; uniform vec3 uSun, uC, uT;
      void main(){ float r = length( vU ); if ( r > 1. ) discard; float a = atan( vU.y, vU.x );
        float blade = .11 / ( .28 + r ) * ( 1. - smoothstep( .96, 1., r ) ) * smoothstep( .1, .22, r ); // time-averaged coverage
        float ph = fract( ( a + uPh * vI.y ) * vI.x / 6.2831853 ), gh = pow( max( 1. - ph, 0. ), 5. ) * .55; // faint aliased ghost blade
        float al = clamp( ( blade * 1.05 + gh * blade * 2.2 ) * uA, 0., 1. ); vec3 c = mix( uC, uT, smoothstep( .90, .92, r ) * .35 ) * uSun * .32 + uSun * .012 * ( 1. + gh * 2. );
        gl_FragColor = vec4( c * al, al ); }` });
  const mesh = new THREE.Mesh(g, m); mesh.name = 'propDisc'; mesh.renderOrder = 4;
  return { mesh, set(a, ph, env) { u.uA.value = a; u.uPh.value = ph; if (env && env.sunColor) u.uSun.value.copy(env.sunColor); mesh.visible = a > 0.01; }, dispose() { g.dispose(); m.dispose(); } };
}

// ------------------------------------------------------------------------------------------------ shared assets
const cache = new Map();
/** Ref-counted shared geometry/materials per aircraft type and quality. */
function shared(key, make) {
  let e = cache.get(key); if (!e) { e = { v: make(), n: 0 }; cache.set(key, e); } e.n++; let done = false;
  return { v: e.v, release() { if (done) return; done = true; if (--e.n <= 0) { cache.delete(key); for (const k in e.v) { const o = e.v[k]; if (o && o.isMaterial) { if (o.map) o.map.dispose(); if (o.normalMap) o.normalMap.dispose(); } if (o && o.dispose) o.dispose(); } } } };
}
function skinned(geo, mat, rig, radius, name) {
  const m = new THREE.SkinnedMesh(geo, mat); m.name = name; m.bindMode = THREE.DetachedBindMode; m.bind(rig, new THREE.Matrix4());
  m.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius); m.boundingBox = new THREE.Box3(new THREE.Vector3(-radius, -radius, -radius), new THREE.Vector3(radius, radius, radius)); return m;
}
/** Assemble bones + opaque + decals + glass into a group. */
function assemble(sh, radius, name) {
  const g = new THREE.Group(), rig = new Rig(sh.v.parts), transparents = [], add = (geo, mat, nm, ro) => { if (!geo) return null; const d = skinned(geo, mat, rig, radius, nm); d.renderOrder = ro; g.add(d); if (ro) transparents.push(d); return d; };
  g.name = name; const body = add(sh.v.geo, sh.v.mat, 'body', 0); body.castShadow = body.receiveShadow = true;
  const dec = add(sh.v.decGeo, sh.v.decMat, 'decals', 1); if (dec) dec.receiveShadow = true; add(sh.v.glassGeo, sh.v.glassMat, 'glass', 5);
  return { g, rig, body, transparents };
}
const Q = (o) => (o && o.quality) || 'high';

/** Air-to-air missile along Z centred at (x,y,z); len, radius; kind 'ir' | 'radar' */
function addMissile(b, x, y, z, L, r, { seg = 10, body = '#c3c8ca', seeker = '#2b2d30', fin = '#9ea4a8', kind = 'ir' } = {}) {
  const z0 = z - L / 2, ogive = kind === 'ir' ? [[0, 0], [r * 0.5, r * 0.62], [r * 1.3, r * 0.95], [r * 2, r]] : [[0, 0], [r * 1.2, r * 0.38], [r * 3, r * 0.76], [r * 5, r]], n = ogive[ogive.length - 1][0];
  b.flat(kind === 'ir' ? seeker : '#dcdad2', 0.25).lathe([x, y, z0], [0, 0, 1], ogive, seg);
  b.flat(body, 0.42).lathe([x, y, z0], [0, 0, 1], [[n, r], [L * 0.32, r]], seg).lathe([x, y, z0], [0, 0, 1], [[L * 0.36, r], [L * 0.985, r], [L, r * 0.8]], seg);
  b.flat('#8a7a2a', 0.5).lathe([x, y, z0], [0, 0, 1], [[L * 0.32, r * 1.01], [L * 0.335, r * 1.01]], seg); b.flat('#5b4a3c', 0.5).lathe([x, y, z0], [0, 0, 1], [[L * 0.335, r * 1.01], [L * 0.36, r * 1.01]], seg);
  b.flat('#141414', 0.8).lathe([x, y, z0], [0, 0, 1], [[L, r * 0.8], [L * 0.985, 0]], seg);
  b.flat(fin, 0.45, 0.2);
  for (let k = 0; k < 4; k++) {
    const a = PI / 4 + (k * PI) / 2, c = cos(a), s = sin(a), f = (zz, h) => [x + c * (r * 0.8 + h), y + s * (r * 0.8 + h), z0 + zz], nn = [-s, c, 0];
    if (kind === 'ir') { b.plate([f(L * 0.1, 0), f(L * 0.16, r * 2.2), f(L * 0.175, r * 2.2), f(L * 0.19, 0)], nn, 0.012); b.plate([f(L * 0.8, 0), f(L * 0.9, r * 2.7), f(L * 0.985, r * 2.7), f(L * 0.985, 0)], nn, 0.012); }
    else { b.plate([f(L * 0.42, 0), f(L * 0.52, r * 1.9), f(L * 0.54, r * 1.9), f(L * 0.54, 0)], nn, 0.012); b.plate([f(L * 0.86, 0), f(L * 0.92, r * 2), f(L * 0.97, r * 2), f(L * 0.97, 0)], nn, 0.012); }
  }
}
/** Seated pilot + ejection seat; eye point p */
function addPilot(b, p, { seat = true, suit = '#4d5540', helmet = '#c4c8c8', lod = 0 } = {}) {
  const [x, y, z] = p, nu = lod ? 8 : 14, nv = lod ? 5 : 9;
  b.flat(helmet, 0.35).ellipsoid(x, y + 0.03, z + 0.03, 0.135, 0.15, 0.16, nu, nv); b.flat('#0c0e12', 0.08).ellipsoid(x, y + 0.045, z - 0.012, 0.128, 0.078, 0.142, nu, nv); // visor
  b.flat('#23262a', 0.6).ellipsoid(x, y - 0.07, z - 0.085, 0.06, 0.062, 0.06, 8, 5); // oxygen mask
  b.flat(suit, 0.85).ellipsoid(x, y - 0.4, z + 0.05, 0.235, 0.27, 0.15, nu, nv); b.flat('#20231f', 0.8).ellipsoid(x, y - 0.17, z + 0.05, 0.09, 0.09, 0.09, 8, 4); b.flat('#34382c', 0.85).box(x, y - 0.38, z - 0.07, 0.26, 0.26, 0.1);
  b.flat(suit, 0.85); for (const s of [-1, 1]) b.cyl([x + s * 0.21, y - 0.27, z + 0.05], [x + s * 0.25, y - 0.5, z - 0.12], 0.065, 0.055, 7).cyl([x + s * 0.25, y - 0.5, z - 0.12], [x + s * 0.2, y - 0.56, z - 0.36], 0.055, 0.045, 7);
  if (seat) { b.flat('#24272a', 0.7).box(x, y - 0.3, z + 0.24, 0.42, 0.95, 0.12, 0.2).box(x, y + 0.13, z + 0.27, 0.3, 0.26, 0.14, 0.2); b.flat('#8c3a22', 0.7).box(x, y + 0.13, z + 0.19, 0.22, 0.14, 0.03, 0.2); b.flat('#d8b72a', 0.5).box(x, y + 0.29, z + 0.24, 0.12, 0.025, 0.04); }
}

// ================================================================================================ CF-18 HORNET
const JZ = 9.2; // station (metres from nose) of the origin
const JB = spline([ // s, halfW, top, bottom, centreY, nUpper, nLower
  [0, 0.012, -0.262, -0.288, -0.275, 2, 2], [0.12, 0.075, -0.195, -0.36, -0.275, 2, 2], [0.5, 0.2, -0.07, -0.49, -0.275, 2, 2], [1.2, 0.36, 0.09, -0.64, -0.26, 2, 2.1], [2.1, 0.49, 0.25, -0.75, -0.22, 2, 2.2], [3.1, 0.575, 0.385, -0.82, -0.17, 2.1, 2.3],
  [3.8, 0.61, 0.43, -0.86, -0.13, 2.3, 2.4], [5, 0.63, 0.44, -0.88, -0.1, 2.5, 2.5], [6.2, 0.64, 0.46, -0.9, -0.08, 2.4, 2.6], [6.55, 0.64, 0.82, -0.9, -0.08, 1.7, 2.7], [6.95, 0.65, 0.97, -0.91, -0.08, 1.55, 2.8], [7.6, 0.68, 0.99, -0.92, -0.06, 1.5, 3],
  [9, 0.75, 0.93, -0.93, -0.02, 1.5, 3.2], [10.5, 0.85, 0.83, -0.92, 0.02, 1.6, 3.4], [12, 0.95, 0.72, -0.88, 0.04, 1.8, 3.6], [13.5, 0.98, 0.62, -0.8, 0.03, 2, 3.6], [14.8, 0.85, 0.52, -0.66, 0, 2.2, 3], [15.8, 0.5, 0.4, -0.45, -0.02, 2.2, 2.4], [16.3, 0.22, 0.24, -0.22, 0, 2, 2], [16.6, 0.05, 0.06, -0.04, 0.01, 2, 2]]);
const JC = spline([[3.28, 0.02, 0.4, 0.36, 0.36, 2, 2], [3.4, 0.19, 0.49, 0.34, 0.34, 2, 2], [3.75, 0.36, 0.71, 0.28, 0.28, 2.05, 2], [4.15, 0.455, 0.93, 0.25, 0.25, 2.1, 2], [4.5, 0.5, 1.07, 0.24, 0.24, 2.1, 2], [5, 0.525, 1.17, 0.24, 0.24, 2.1, 2], [5.6, 0.52, 1.19, 0.25, 0.25, 2.1, 2], [6.2, 0.47, 1.13, 0.3, 0.3, 2.05, 2], [6.7, 0.37, 1.03, 0.45, 0.45, 2, 2], [7, 0.26, 0.985, 0.6, 0.6, 2, 2]]);
const JN = spline([ // nacelle (right): + centreX col 7
  [7.75, 0.35, 0.14, -0.72, -0.28, 3.2, 3.2, 1.05], [8.4, 0.37, 0.15, -0.76, -0.3, 3.3, 3.3, 1.05], [9.5, 0.41, 0.17, -0.8, -0.3, 3.4, 3.4, 1.03], [11, 0.47, 0.24, -0.81, -0.28, 3.3, 3.4, 0.97], [12.5, 0.52, 0.34, -0.78, -0.22, 3, 3.2, 0.86], [13.8, 0.55, 0.42, -0.7, -0.14, 2.6, 2.8, 0.72], [15, 0.535, 0.44, -0.58, -0.07, 2.2, 2.2, 0.6], [15.7, 0.51, 0.435, -0.55, -0.06, 2, 2, 0.55], [16, 0.495, 0.43, -0.55, -0.06, 2, 2, 0.53]]);
const JLX = spline([[3.7, 0.5], [4.2, 0.665], [5, 0.8], [6, 0.93], [7, 1.09], [7.8, 1.29], [8.4, 1.52], [8.9, 1.82], [9.25, 2.08], [9.5, 2.26], [10.3, 2.3]]);
const JWING = { le0: [1.15, 0.2, 9.0 - JZ], le1: [5.72, -0.02, 11.25 - JZ], c0: 4.15, c1: 1.75, t0: 0.05, t1: 0.036, camber: 0.004 };
const wingPt = (W, u, v, h = 0) => { const c = lerp(W.c0, W.c1, u); return [lerp(W.le0[0], W.le1[0], u), lerp(W.le0[1], W.le1[1], u) + h, lerp(W.le0[2], W.le1[2], u) + v * c]; };
const FCANT = 0.349, JFIN = { le0: [1.06, 0.12, 11.35 - JZ], le1: [1.06 + sin(FCANT) * 2.72, 0.12 + cos(FCANT) * 2.72, 13.55 - JZ], c0: 3.0, c1: 1.35, t0: 0.045, t1: 0.035, n: [cos(FCANT), -sin(FCANT), 0] };
const JST = { le0: [1.02, -0.06, 13.85 - JZ], le1: [3.3, -0.12, 15.75 - JZ], c0: 2.5, c1: 1.15, t0: 0.04, t1: 0.03 };
const sub = (a, b) => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
const JPARTS = makeParts({
  ailR: [wingPt(JWING, 0.52, 0.76), sub(wingPt(JWING, 0.52, 0.76), wingPt(JWING, 1, 0.76))], flapR: [wingPt(JWING, 0.1, 0.76), sub(wingPt(JWING, 0.1, 0.76), wingPt(JWING, 0.5, 0.76))], slatR: [wingPt(JWING, 0.25, 0.1), sub(wingPt(JWING, 0.25, 0.1), wingPt(JWING, 1, 0.1))],
  stabR: [[1.1, -0.06, 15.45 - JZ], [1, -0.03, 0.12]], rudR: [wingPt(JFIN, 0.05, 0.72), sub(wingPt(JFIN, 0.05, 0.72), wingPt(JFIN, 0.62, 0.72))], brake: [[0, 0.72, 12.2 - JZ]], nozR: [[0.53, -0.06, 16.6 - JZ]], canopy: [[0, 0.9, 6.95 - JZ]], pit: [[0, 0.4, 5 - JZ]],
  gearN: [[0, -0.72, 5.35 - JZ]], gearR: [[1.05, -0.6, 10.75 - JZ]], gdoorR: [[0.86, -0.82, 11.4 - JZ], [0, 0, 1]], gdoorN: [[0.24, -0.86, 4.8 - JZ], [0, 0, 1]], bay: [[0, -0.9, 0]],
  m0R: [[6, 0, 0]], m1R: [[4.5, 0, 0]], m2R: [[3.2, 0, 0]], m3R: [[1.3, 0, 0]],
});
const prng = (q) => () => ((q = (q * 16807) % 2147483647) / 2147483647);

function paintJet(size, withH) {
  const A = new Atlas(size, -9.35, 7.75, { t: [0, 6.25, 0, 372], b: [0, 6.25, 372, 744], s: [-1.45, 3.05, 744, 1014] }).begin(withH);
  const DK = '#515b65', LT = '#929ca3', S = (s) => s - JZ;
  const wingLines = (g, H, px) => {
    const L = [], pt = (u, v, W = JWING) => { const q = wingPt(W, u, v); return [q[2], q[0]]; };
    for (const v of [0.12, 0.3, 0.5, 0.64, 0.755]) L.push([pt(0.02, v), pt(1, v)]); for (const u of [0.18, 0.34, 0.51, 0.68, 0.84]) L.push([pt(u, 0), pt(u, 1)]); lines(g, H, px, L, 0.33);
    for (const v of [0.14, 0.32, 0.485, 0.66]) { const a = pt(0.03, v), b = pt(0.99, v); rivets(g, H, px, a[0], a[1], b[0], b[1], 0.09); }
    for (const [u, v] of [[0.25, 0.2], [0.42, 0.38], [0.6, 0.2], [0.76, 0.36], [0.3, 0.55], [0.58, 0.56]]) { const q = pt(u, v); hatch(g, H, px, q[0], q[1], 0.42, 0.28); }
    const T = JST; lines(g, H, px, [[pt(0, 0.12, T), pt(1, 0.14, T)], [pt(0, 0.8, T), pt(1, 0.8, T)], [pt(0.35, 0, T), pt(0.35, 1, T)], [pt(0.7, 0, T), pt(0.7, 1, T)], [pt(0, 0.45, T), pt(1, 0.45, T)]], 0.3);
  };
  const spineLines = (g, H, px, top) => {
    lines(g, H, px, [2.05, 3.2, 7.35, 8.2, 9.1, 10.4, 11.5, 12.3, 13.9, 15, 15.7].map((s) => [[S(s), 0], [S(s), s < 7 ? 1 : 1.45]]), 0.34);
    lines(g, H, px, [[[S(7), 0.34], [S(15.6), 0.42]], [[S(7), 0.82], [S(14.6), 0.95]], [[S(9), 1.36], [S(14.5), 1.36]], [[S(4), 0.66], [S(7), 0.95]]], 0.26);
    for (const s of [7.6, 8.5, 9.4, 10.8, 11.8, 13, 14.2]) hatch(g, H, px, S(s), 0.44, 0.5, 0.26, s % 1 > 0.4 ? 'rgba(200,210,216,.10)' : undefined);
    for (const s of [7.45, 9.2, 11.6, 14]) rivets(g, H, px, S(s), 0, S(s), 1.4, 0.07);
    if (!top) { hatch(g, H, px, S(9.9), 0.72, 2, 0.5); hatch(g, H, px, S(4.1), 0, 1.7, 0.24); hatch(g, H, px, S(12.6), 0.1, 1.2, 0.5); }
  };
  A.in('t', (g, H, px) => {
    if (!H) {
      g.fillStyle = DK; g.fillRect(-10, 0, 20, 7);
      const soft = (p, c) => { g.save(); g.filter = 'blur(5px)'; blob(g, p, c); g.restore(); }; // two-tone: lighter outer wings, tail tips and nose
      soft([[S(10.6), 4.3], [S(11.9), 3.9], [S(13.4), 4.4], [S(14), 6.6], [S(10.5), 6.6]], LT); soft([[S(9.6), 1.9], [S(10.5), 2.0], [S(11.0), 2.9], [S(10.3), 3.5], [S(9.4), 2.7]], '#6c767f'); soft([[S(15.2), 2.1], [S(16.6), 2.0], [S(17.5), 3.6], [S(15.4), 3.6]], LT); soft([[-10, 0], [S(1.7), 0], [S(1.9), 0.5], [S(1.7), 1], [-10, 1]], '#878f95');
      soft([[S(11.6), 0.1], [S(13.4), 0.2], [S(14.4), 0.9], [S(13), 1.5], [S(11.8), 1.2]], '#5d6770');
      g.fillStyle = '#3c4247'; g.beginPath(); g.moveTo(S(2.05), 0); g.lineTo(S(2.05), 0.13); g.lineTo(S(3.5), 0.36); g.lineTo(S(4.2), 0.4); g.lineTo(S(4.2), 0); g.fill(); // anti-glare
      g.fillStyle = 'rgba(54,60,66,.75)'; g.beginPath(); g.moveTo(S(6.1), 0.7); g.lineTo(S(9), 0.75); g.lineTo(S(9), 1.5); g.lineTo(S(7.6), 1.05); g.fill(); // walkway
      g.fillStyle = '#4a3f38'; g.fillRect(S(15.72), 0, 2, 1.05); g.fillStyle = 'rgba(48,40,36,.35)'; g.fillRect(S(15.1), 0.1, 0.7, 0.95);
      g.fillStyle = 'rgba(20,20,20,.55)'; g.fillRect(S(0.62), 0.05, 0.5, 0.05); // gun ports
    }
    wingLines(g, H, px); spineLines(g, H, px, true); lines(g, H, px, [[[S(0.95), 0], [S(0.95), 0.4]], [[S(2.05), 0], [S(2.05), 0.6]]], 0.55, 1.2);
    if (!H) { const rnd = prng(3); for (let i = 0; i < 150; i++) { const x = rnd() < 0.5 ? 0.1 + rnd() * 1.3 : 1.3 + rnd() * 4.3; streak(g, S(7 + rnd() * 8), x, 0.4 + rnd() * 1.4, 0.015 + rnd() * 0.06, rnd() < 0.6 ? '30,32,34' : '175,182,186', 0.05 + rnd() * 0.12); } }
  });
  A.in('b', (g, H, px) => {
    if (!H) { g.fillStyle = LT; g.fillRect(-10, 0, 20, 7); g.fillStyle = '#7d868d'; g.beginPath(); g.moveTo(S(3.5), 0); g.quadraticCurveTo(S(4), 0.34, S(4.8), 0.36); g.lineTo(S(6), 0.34); g.quadraticCurveTo(S(6.6), 0.2, S(6.7), 0); g.fill(); g.fillStyle = '#4a3f38'; g.fillRect(S(15.72), 0, 2, 1.05); }
    wingLines(g, H, px); spineLines(g, H, px, false);
    if (!H) { const rnd = prng(9); for (let i = 0; i < 150; i++) streak(g, S(7.5 + rnd() * 7), rnd() * 1.4, 0.5 + rnd() * 1.8, 0.02 + rnd() * 0.07, '44,38,32', 0.05 + rnd() * 0.16); }
  });
  A.in('s', (g, H, px) => {
    if (!H) {
      const l = g.createLinearGradient(0, -0.35, 0, 0.35); l.addColorStop(0, LT); l.addColorStop(1, DK); g.fillStyle = l; g.fillRect(-10, -2, 20, 6);
      g.fillStyle = '#878f95'; g.fillRect(-10, -2, 2.85, 4); g.fillStyle = LT; g.fillRect(-10, -2, 2.85, 1.55);
      const f = g.createLinearGradient(0, 0.5, 0, 2.9); f.addColorStop(0, DK); f.addColorStop(0.55, '#727c85'); f.addColorStop(1, '#868f96'); g.fillStyle = f; g.fillRect(S(11.4), 0.75, 6, 3); // fins
      g.fillStyle = '#4a3f38'; g.fillRect(S(15.72), -1, 2, 1.8);
    }
    lines(g, H, px, [2.05, 3.15, 4.2, 5.3, 6.6, 7.5, 8.9, 10.2, 11.3, 12.6, 13.8, 14.9, 15.7].map((s) => [[S(s), -1.2], [S(s), 0.75]]), 0.36); lines(g, H, px, [[[S(2.05), -0.3], [S(7.4), -0.42]], [[S(8), -0.5], [S(15.5), -0.42]], [[S(8), 0.02], [S(12), 0.12]]], 0.28);
    for (const s of [2.4, 3.4, 4.5, 5.6, 9.2, 10.5, 12, 13]) hatch(g, H, px, S(s), -0.28, 0.6, 0.26); hatch(g, H, px, S(11), -0.68, 1.5, 0.24);
    const p = (u, v) => { const q = wingPt(JFIN, u, v); return [q[2], q[1]]; }; lines(g, H, px, [[p(0, 0.13), p(1, 0.15)], [p(0.02, 0.715), p(0.63, 0.715)], [p(0.63, 0), p(0.63, 1)], [p(0.82, 0), p(0.82, 1)], [p(0.32, 0), p(0.32, 0.7)], [p(0.05, 0.42), p(0.8, 0.42)]], 0.36);
    { const a = p(0.05, 0.4), b = p(0.95, 0.4); rivets(g, H, px, a[0], a[1], b[0], b[1], 0.08); }
    if (!H) { const rnd = prng(5); for (let i = 0; i < 130; i++) streak(g, S(3 + rnd() * 12), -0.9 + rnd() * 1.6, 0.4 + rnd() * 1.4, 0.015 + rnd() * 0.05, '34,34,34', 0.05 + rnd() * 0.12); }
  });
  return A.noise('overlay', 0.1, 1.9, 0.7).noise('overlay', 0.1, 0.45, 0.45);
}
const jetDecals = (size) => decalTexture(size, (g) => {
  g.save(); g.translate(64, 64); g.fillStyle = '#31486b'; g.beginPath(); g.arc(0, 0, 60, 0, TAU); g.fill(); g.fillStyle = '#ccd1d2'; g.beginPath(); g.arc(0, 0, 45, 0, TAU); g.fill(); leaf(g, 0, 0, 40, '#a52a2c'); g.restore();
  g.fillStyle = '#a52a2c'; g.fillRect(140, 8, 30, 60); g.fillRect(230, 8, 30, 60); g.fillStyle = '#ccd1d2'; g.fillRect(170, 8, 60, 60); leaf(g, 200, 38, 26, '#a52a2c');
  g.fillStyle = 'rgba(38,43,49,.95)'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.font = '700 60px "Arial Narrow",Arial,sans-serif'; g.fillText('188777', 130, 168, 240); g.font = '700 46px Arial,sans-serif'; g.fillText('CANADA', 384, 168, 236); g.font = '700 28px Arial,sans-serif'; g.fillText('ROYAL CANADIAN AIR FORCE', 256, 222, 500);
  g.fillStyle = '#a8322c'; g.beginPath(); g.moveTo(300, 12); g.lineTo(360, 12); g.lineTo(330, 64); g.fill(); g.fillStyle = '#ccd1d2'; g.font = '700 11px Arial'; g.fillText('DANGER', 330, 24);
  g.fillStyle = 'rgba(38,43,49,.85)'; g.font = '600 11px Arial,sans-serif'; ['NO STEP', 'GROUND HERE', 'LIFT POINT', 'FUEL JP-8', 'PUSH TO OPEN', 'EXTERNAL PWR 115V'].forEach((t, i) => g.fillText(t, 440, 14 + i * 13));
  g.fillStyle = '#c9cf86'; g.fillRect(4, 250, 200, 22); g.strokeStyle = 'rgba(50,54,50,.8)'; g.lineWidth = 3; g.strokeRect(5, 251, 198, 20); // formation strip
  g.fillStyle = '#8e2628'; g.beginPath(); g.moveTo(230, 300); g.lineTo(500, 250); g.lineTo(500, 282); g.lineTo(230, 334); g.fill(); g.fillStyle = '#23282e'; g.beginPath(); g.moveTo(230, 340); g.lineTo(500, 288); g.lineTo(500, 298); g.lineTo(230, 351); g.fill();
});

function buildJet(q) {
  const lo = q === 'low', size = lo ? 512 : 1024, A = paintJet(size, !lo), b = new Builder(A, JPARTS), S = (s) => s - JZ, SG = lo ? 20 : 32;
  // --- fuselage, nacelles, LERX
  b.paint('auto', 0.52).loft(JB, [0, 0.05, 0.12, 0.28, 0.5, 0.85, 1.3, 1.8, 2.4, 3, 3.5, 4.1, 5, 5.8, 6.2, 6.38, 6.55, 6.75, 6.95, 7.4, 8.2, 9.2, 10.4, 11.6, 12.8, 13.8, 14.6, 15.2, 15.8, 16.1, 16.35, 16.6], SG, JZ);
  b.flat('#b9b4a8', 0.4, 0.5).cyl([0, -0.275, S(0.02)], [0, -0.275, S(-0.35)], 0.012, 0.005, 6);
  b.mirror(() => {
    const seg = lo ? 16 : 24, ring = (s, k, dz = 0) => range(0, TAU, seg).map((a) => { const p = sect(JN, s, a, JZ, 0.42 * clamp((9 - s) / 1.25)), cx = JN(s, 7), cy = JN(s, 4); return [cx + (p[0] - cx) * k, cy + (p[1] - cy) * k, p[2] + dz]; });
    b.paint('auto', 0.52).grid([ring(7.75, 0.965), ring(7.79, 1), ...[8.1, 8.5, 9, 9.8, 10.8, 11.8, 12.8, 13.6, 14.4, 15.1, 15.7].map((s) => ring(s, 1))], { closed: true, orient: 1 });
    b.flat('#8d969d', 0.5).grid([ring(7.75, 0.965), ring(7.76, 0.93, 0.02), ring(7.9, 0.9)], { closed: true, orient: -1 }); b.flat('#3a3f43', 0.7).grid([ring(7.9, 0.9), ring(8.5, 0.88)], { closed: true, orient: -1 });
    b.flat('#0a0b0c', 0.9).grid([ring(8.5, 0.88), ring(9.4, 0.8), ring(9.4, 0.01)], { closed: true, orient: -1 });
    b.paint('auto', 0.52, [0.95, 0.95, 0.95]).plate([[0.665, 0.12, S(7.15)], [0.665, 0.12, S(8.6)], [0.665, -0.66, S(8.6)], [0.665, -0.62, S(7.6)]], [1, 0, 0], 0.025); b.flat('#26292c', 0.8).box(0.66, -0.25, S(8.2), 0.1, 0.7, 0.8); // splitter
    // LERX: thin blended strake sitting on the shoulder, runs into the wing
    const ls = [3.7, 4.0, 4.4, 5, 5.7, 6.4, 7.1, 7.7, 8.2, 8.6, 8.95, 9.25, 9.5, 10, 10.6], ts = [0, 0.2, 0.45, 0.7, 0.88, 0.97, 1];
    b.paint('tb', 0.52).grid(ls.map((s) => { const X = JLX(s, 1), k = clamp((s - 3.7) / 1.4), P = (t, y) => [lerp(0.42, X, t), 0.21 + (t < 1 ? y : 0), S(s)]; return [...ts.map((t) => P(t, 0.02 + 0.19 * k * (1 - t) ** 1.5)), ...ts.slice(0, -1).reverse().map((t) => P(t, -0.015 - 0.17 * k * (1 - t) ** 0.8))]; }));
    b.paint('s', 0.52).plate([[1.03, 0.24, S(8.55)], [1.06, 0.62, S(8.95)], [1.06, 0.62, S(9.35)], [1.03, 0.24, S(9.6)]], [1, 0, 0], 0.02); // LEX fence
    // --- wing
    const W = JWING; b.paint('tb', 0.5).wing({ ...W, v0: 0.1, v1: 0.75, nu: 5, nv: lo ? 5 : 7 }).wing({ ...W, u0: 0, u1: 0.23, v0: 0, v1: 0.1, nu: 1, nv: 3 });
    b.bone('slatR').wing({ ...W, u0: 0.235, u1: 1, v0: 0, v1: 0.098, nu: 3, nv: 4 }); b.bone('flapR').wing({ ...W, u0: 0.07, u1: 0.505, v0: 0.758, v1: 1, nu: 2, nv: 4 }); b.bone('ailR').wing({ ...W, u0: 0.515, u1: 0.99, v0: 0.758, v1: 1, nu: 2, nv: 4 }); b.bone(0).wing({ ...W, u0: 0, u1: 0.065, v0: 0.75, v1: 1, nu: 1, nv: 3 });
    for (const u of [0.28, 0.62]) { const p = wingPt(W, u, 0.72, -0.1); b.paint('b', 0.5).lathe([p[0], p[1], p[2] - 0.5], [0, 0, 1], [[0, 0], [0.2, 0.05], [0.7, 0.065], [1.15, 0.04], [1.35, 0]], 8); }
    b.flat('#7e878e', 0.5).lathe([5.8, -0.02, S(10.75)], [0, 0, 1], [[0, 0], [0.18, 0.05], [0.4, 0.075], [2.3, 0.075], [2.65, 0.03], [2.65, 0]], 8); // tip rail
    for (const [x, s] of [[3.35, 10.35], [4.45, 10.95]]) b.paint('s', 0.5, [1.15, 1.15, 1.15]).wing({ le0: [x, -0.42, S(s) - 0.05], le1: [x, 0.08, S(s) + 0.1], c0: 1.9, c1: 2.2, t0: 0.05, t1: 0.05, n: [1, 0, 0], nu: 1, nv: 5 }).flat('#8f989f', 0.5).box(x, -0.45, S(s) + 0.9, 0.09, 0.09, 1.9);
    // --- fins and stabilators
    const F = JFIN; b.paint('s', 0.5).wing({ ...F, v0: 0, v1: 0.71, nu: 5, nv: lo ? 5 : 7 }).wing({ ...F, u0: 0.635, v0: 0.71, v1: 1, nu: 2, nv: 3 }).wing({ ...F, u0: 0, u1: 0.035, v0: 0.71, v1: 1, nu: 1, nv: 3 });
    b.bone('rudR').wing({ ...F, u0: 0.04, u1: 0.63, v0: 0.72, v1: 1, nu: 2, nv: 4 }).bone(0); const tp = wingPt(F, 0.83, 0.96); b.flat('#6e777e', 0.5).lathe([tp[0], tp[1], tp[2] - 0.45], [0, 0, 1], [[0, 0], [0.1, 0.035], [0.55, 0.045], [0.62, 0]], 7);
    b.bone('stabR').paint('tb', 0.5).wing({ ...JST, nu: 4, nv: lo ? 6 : 9 }).bone(0); b.paint('auto', 0.52).lathe([1.02, -0.05, S(13.2)], [0, 0, 1], [[0, 0.02], [0.5, 0.16], [1.8, 0.17], [2.7, 0.1], [2.9, 0]], 10);
    // --- nozzle: 16 petals, exit scaled by the noz bone
    const cx = 0.53, cy = -0.06, NP = lo ? 24 : 48, noz = b.names.indexOf('nozR'), rg = (s, r, f = 0) => range(0, TAU, NP).map((a, i) => { const k = i % 3 === 0 ? 1 - f : 1; return [cx + cos(a) * r * k, cy + sin(a) * r * k, S(s)]; });
    b.flat('#5a5048', 0.42, 0.75).grid([rg(15.68, 0.512), rg(15.8, 0.515), rg(15.95, 0.5)], { closed: true, orient: 1 }); b.blend = (x, y, z) => [noz, 1 - clamp((z - S(15.95)) / 0.75)];
    b.flat('#6b625a', 0.38, 0.8).grid([rg(15.95, 0.488, 0.02), rg(16.2, 0.475, 0.035), rg(16.45, 0.45, 0.04), rg(16.7, 0.412, 0.045)], { closed: true, orient: 1 });
    b.flat('#4a3c33', 0.5, 0.6).grid([rg(16.7, 0.412, 0.045), rg(16.69, 0.385, 0.02), rg(16.4, 0.385, 0.03)], { closed: true, orient: 1 }); b.flat('#1c1815', 0.7, 0.3).grid([rg(16.4, 0.385, 0.03), rg(16, 0.37)], { closed: true, orient: 1 }); b.blend = null;
    b.flat('#0d0b0a', 0.9).grid([rg(16, 0.37), rg(15.3, 0.4), rg(15.3, 0.001)], { closed: true, orient: 1 });
    // --- main gear
    b.bone('gearR').flat('#d5d8d8', 0.45).cyl([1.05, -0.55, S(10.75)], [1.38, -1.35, S(10.95)], 0.085, 0.075, 10).cyl([1.38, -1.35, S(10.9)], [1.42, -1.72, S(11.45)], 0.075, 0.06, 9).cyl([1.2, -0.95, S(11.6)], [1.42, -1.62, S(11.3)], 0.045, 0.045, 7).cyl([1.42, -1.72, S(11.45)], [1.6, -1.72, S(11.45)], 0.05, 0.05, 8); b.wheel(1.6, -1.72, S(11.45), 0.38, 0.26, lo ? 14 : 22);
    b.bone('gdoorR').paint('s', 0.5, [1.1, 1.1, 1.1]).plate([[0.86, -0.82, S(10.2)], [0.86, -0.82, S(12)], [0.88, -1.32, S(11.9)], [0.88, -1.32, S(10.35)]], [1, 0, 0], 0.025); b.bone('gdoorN').plate([[0.24, -0.86, S(4)], [0.24, -0.86, S(5.6)], [0.25, -1.16, S(5.5)], [0.25, -1.16, S(4.1)]], [1, 0, 0], 0.02);
    b.bone('bay').flat('#23221f', 0.9).poly([[0.9, -0.935, S(10.2)], [0.9, -0.935, S(12)], [0.5, -0.94, S(12)], [0.5, -0.94, S(10.2)]], [0, -1, 0]).poly([[0, -0.905, S(4)], [0, -0.92, S(5.6)], [0.23, -0.9, S(5.6)], [0.23, -0.885, S(4)]], [0, -1, 0]);
    // --- stores
    const ms = lo ? 7 : 12, rd = { kind: 'radar', seg: ms, body: '#a9b0b4' }; b.bone('m0R'); addMissile(b, 5.98, -0.02, S(11.9), 2.95, 0.064, { seg: ms }); b.bone('m1R'); addMissile(b, 4.45, -0.6, S(11.9), 3.65, 0.089, rd); b.bone('m2R'); addMissile(b, 3.35, -0.6, S(11.35), 3.65, 0.089, rd); b.bone('m3R'); addMissile(b, 1.3, -0.84, S(11.3), 3.65, 0.089, rd); b.bone(0);
    b.paint('auto', 0.5).ellipsoid(0.47, 0.05, S(2.75), 0.09, 0.05, 0.24, 8, 6);
  });
  // --- blade aerials, speed brake, nose gear
  b.paint('s', 0.5).plate([[0, 0.93, S(8.0)], [0, 1.2, S(8.18)], [0, 1.2, S(8.34)], [0, 0.93, S(8.45)]], [1, 0, 0], 0.02).plate([[0, -0.85, S(6.9)], [0, -1.1, S(7.08)], [0, -1.1, S(7.24)], [0, -0.85, S(7.36)]], [1, 0, 0], 0.02);
  const bp = (ss, y) => ss.map((s) => range(-1, 1, 6).map((t) => { const x = t * 0.4 * (1 - 0.15 * (s - 12.2)); return [x, y - (s - 12.2) * 0.066 - x * x * 0.32, S(s)]; }));
  b.bone('brake').paint('t', 0.5).grid(bp([12.2, 12.6, 13, 13.4, 13.75], 0.735), { orient: -1 }); b.flat('#b8bcbc', 0.6).grid(bp([12.2, 13, 13.75], 0.715), { orient: 1 });
  b.bone('gearN').flat('#d5d8d8', 0.45).cyl([0, -0.7, S(5.35)], [0, -1.55, S(5.2)], 0.07, 0.06, 10).cyl([0, -1.0, S(5.3)], [0, -0.75, S(4.4)], 0.035, 0.035, 7).cyl([-0.2, -1.8, S(5.15)], [0.2, -1.8, S(5.15)], 0.035, 0.035, 7).cyl([0, -1.5, S(5.2)], [0, -1.82, S(5.15)], 0.045, 0.045, 8).flat('#c8cccc', 0.5).box(0, -1.35, S(5.08), 0.2, 0.14, 0.06); b.wheel(0.17, -1.8, S(5.15), 0.29, 0.15, lo ? 12 : 18); b.wheel(-0.17, -1.8, S(5.15), 0.29, 0.15, lo ? 12 : 18); b.bone(0);
  // --- cockpit ('pit' bone is hidden when cockpit.js reuses this airframe for the first-person view)
  b.bone('pit').flat('#17191b', 0.85).grid([3.5, 4.0, 4.6, 5.4, 6.3].map((s) => range(-1, 1, 6).map((t) => [t * JC(s, 1) * 0.93, max(JB(s, 2) + 0.012, JC(s, 3) + 0.05) - t * t * 0.09, S(s)])), { orient: -1 });
  b.flat('#1d2022', 0.9).ellipsoid(0, 0.47, S(4.1), 0.36, 0.17, 0.42, 14, 6).flat('#2a2e30', 0.6).box(0, 0.68, S(4.02), 0.2, 0.09, 0.26); addPilot(b, [0, 0.86, S(4.95)], { lod: lo ? 1 : 0 });
  const strip = (s0, s1, a0, a1, n, k = 0.012) => b.loft(JC, range(s0, s1, s1 - s0 > 0.5 ? 10 : 1), n, JZ, { a0, a1, inflate: k, orient: 1 }), fc = '#59626a'; // frames
  b.flat(fc, 0.5); strip(4.22, 4.3, 0, PI, 16); strip(3.4, 4.22, 0, 0.14, 1); strip(3.4, 4.22, PI - 0.14, PI, 1);
  b.bone('canopy').flat(fc, 0.5); strip(4.31, 4.39, 0, PI, 16); strip(4.39, 6.9, 0, 0.13, 1); strip(4.39, 6.9, PI - 0.13, PI, 1); strip(6.55, 6.98, 0, PI, 12); b.bone(0);
  const gl = new Builder(null, JPARTS); gl.bone('pit').flat('#ffffff').loft(JC, [3.28, 3.34, 3.42, 3.55, 3.75, 4, 4.25], lo ? 16 : 28, JZ, { a0: 0, a1: PI }); gl.bone('canopy').loft(JC, [4.33, 4.6, 4.9, 5.2, 5.5, 5.8, 6.1, 6.4, 6.7], lo ? 16 : 28, JZ, { a0: 0, a1: PI });
  // --- decals
  const d = new Builder(null, JPARTS); d.flat('#ffffff', 0.55); const RND = rc(3, 3, 122, 122), wp = wingPt(JWING, 0.7, 0.36);
  for (const sx of [-1, 1]) b.decal(d, RND, [sx * wp[0], 0.3, wp[2]], [1, 0, 0], [0, 0, -1], 1.05, 1.05); b.decal(d, RND, [wp[0], -0.3, wp[2]], [-1, 0, 0], [0, 0, -1], 1.05, 1.05, { reach: 0.9 });
  for (const sd of [1, -1]) {
    const R = [0, 0, -sd], fp = (u, v) => { const p = wingPt(JFIN, u, v); return [sd * p[0], p[1], p[2]]; }, U = [sd * sin(FCANT), cos(FCANT), 0], Y = [0, 1, 0], o = { reach: 1.2, nx: 4, ny: 2 };
    b.decal(d, rc(140, 6, 120, 64), fp(0.76, 0.42), R, U, 0.72, 0.4, o); b.decal(d, rc(4, 136, 252, 64), fp(0.2, 0.36), R, U, 1.05, 0.27, o); b.decal(d, RND, [sd * 0.62, 0.02, S(3.0)], R, Y, 0.42, 0.42, { reach: 1 });
    b.decal(d, rc(262, 140, 246, 56), [sd * 1.4, -0.12, S(10.7)], R, Y, 1.25, 0.3, { reach: 1.2 }); b.decal(d, rc(298, 8, 64, 60), [sd * 1.4, -0.3, S(8.5)], R, Y, 0.3, 0.28, { reach: 1 }); b.decal(d, rc(6, 208, 500, 28), [sd * 0.62, -0.24, S(5.3)], R, Y, 1.9, 0.105, { nx: 10, reach: 1 });
    b.decal(d, rc(4, 250, 200, 22), [sd * 0.6, -0.1, S(2.3)], R, Y, 0.55, 0.06, { reach: 1 }); b.decal(d, rc(4, 250, 200, 22), fp(0.55, 0.3), R, U, 0.6, 0.06, o); b.decal(d, rc(230, 252, 270, 98), fp(0.92, 0.5), R, U, 1.35, 0.32, { ...o, nx: 8 });
    for (const [i, x, y, s, w] of [[0, 1.5, 0.05, 9.2, 0.35], [1, 0.62, -0.5, 6.2, 0.3], [3, 1.4, -0.5, 12.3, 0.3], [4, 0.62, -0.02, 4.3, 0.3], [5, 1.4, -0.52, 9.6, 0.4]]) b.decal(d, rc(382, 8 + i * 13, 116, 12), [sd * x, y, S(s)], R, Y, w, w * 0.11, { reach: 1.2, nx: 2, ny: 1 });
  }
  b.bakeAO((n) => /^(m\d|gear|gdoor|bay)/.test(n), 0.2);
  return { parts: JPARTS, geo: b.geometry(), mat: paintMaterial(A.textures(8)), decGeo: d.geometry(), decMat: decalMaterial(jetDecals(lo ? 256 : 512)), glassGeo: gl.geometry(), glassMat: glassMaterial({ color: '#1a1206', opacity: 0.4, edge: 0.8, specular: '#ffd9a0' }) };
}

/** Shared fighter animation. Left parts have mirrored axes: same angle = mirrored motion. */
function fighterAnim(rig, dt, p, st, cfg) {
  const s = p.surf || st.zero, k = 14, air = p.P && p.P.space ? clamp(num(p.grip, 1)) : 1; st.ail = damp(st.ail, num(s.ail), k, dt); st.ele = damp(st.ele, num(s.ele), k, dt); st.rud = damp(st.rud, num(s.rud), k, dt); st.brake = damp(st.brake, num(p.brake) * air, 5, dt); st.flaps = damp(st.flaps, num(p.flaps) * air, 4, dt);
  const ab = clamp(num(p.ab)); st.noz = damp(st.noz, ab > 0.05 ? lerp(0.95, 1.06, ab) : lerp(1.0, 0.74, smooth(0.1, 0.85, num(p.throttle))), 4, dt);
  const fl = st.flaps * 0.6, al = st.ail * 0.4, sl = -clamp(num(p.aoa) * 1.2 + st.flaps * 0.3, 0, 0.5) * air;
  rig.set('ailR', -al + fl * 0.5); rig.set('ailL', al + fl * 0.5); rig.set('flapR', fl - al * 0.3); rig.set('flapL', fl + al * 0.3); rig.set('slatR', sl); rig.set('slatL', sl);
  rig.set('stabR', -st.ele * 0.36 - st.ail * 0.13); rig.set('stabL', -st.ele * 0.36 + st.ail * 0.13); rig.set('rudR', st.rud * 0.45); rig.set('rudL', -st.rud * 0.45); rig.set('brake', -st.brake * 0.95);
  rig.set('nozR', 0, st.noz, st.noz, 1); rig.set('nozL', 0, st.noz, st.noz, 1);
  const g = clamp(num(p.gear)), on = g > 0.01 ? 1 : 0, sw = 1 - smooth(0.15, 1, g), dr = 1 - smooth(0, 0.35, g);
  rig.set('gearN', sw * 1.65 * (cfg.noseDir || 1), on); rig.set('gearR', -sw * 1.6, on); rig.set('gearL', -sw * 1.6, on); rig.set('gdoorR', dr * 1.5, on); rig.set('gdoorL', dr * 1.5, on); rig.set('gdoorN', dr * 1.5, on); rig.set('bay', 0, on);
  const n = typeof p.hung === 'number' ? p.hung : typeof p.missiles === 'number' ? p.missiles : 99; for (let i = 0; i < cfg.stores; i++) rig.set(STORES[i], 0, n > i ? 1 : 0);
}
const STORES = ['m0R', 'm0L', 'm1R', 'm1L', 'm2R', 'm2L', 'm3R', 'm3L'], EMPTY = {};
const newState = () => ({ zero: { ail: 0, ele: 0, rud: 0 }, ail: 0, ele: 0, rud: 0, brake: 0, flaps: 0, noz: 1, t: Math.random() * 3, prop: 0 });

/** CF-18 Hornet, RCAF. Extra API: `canopy` (0 open..1 closed; plane.canopy wins if present). */
export function createJet(opts) {
  const q = Q(opts), sh = shared('jet' + (q === 'low' ? 'l' : 'h'), () => buildJet(q)), { g, rig, transparents } = assemble(sh, 10, 'CF-18'), S = (s) => s - JZ;
  const plume = makePlume(MOUNTS.jet.engines.map((e) => [e[0], e[1], S(16.68)]), 0.4, { steps: q === 'low' ? 8 : q === 'med' ? 11 : 16, len: 4.5 }); g.add(plume.mesh);
  const lights = makeLights([[6.02, 0.02, S(12.3), '#19ff6a', 0.7], [-6.02, 0.02, S(12.3), '#ff1c14', 0.7], [1.98, 2.35, S(15.1), '#ffffff', 0.35], [1.95, 2.2, S(14.95), '#ff2014', 1.2], [-1.95, 2.2, S(14.95), '#ff2014', 1.2], [0, -1.35, S(5.02), '#fff3da', 1.6]]); g.add(lights.mesh); transparents.push(plume.mesh, lights.mesh);
  const st = newState(), cfg = { stores: 8 }, api = { object: g, canopy: 1, pit: 1, plume: plume.mesh, transparents, gearHeight: GEAR_HEIGHT.jet, update(dt, p, env) {
    p = p || EMPTY; dt = min(dt || 0, 0.1); st.t += dt; fighterAnim(rig, dt, p, st, cfg); rig.set('canopy', (1 - (p.canopy !== undefined ? p.canopy : api.canopy)) * 0.72, api.pit); rig.set('pit', 0, api.pit); rig.flush(); plume.set(dt, clamp(num(p.ab)), num(p.throttle), st.noz * 0.95, env);
    const I = lights.I; I[0] = I[1] = 3.5; I[2] = 2; I[3] = I[4] = st.t % 1.25 < 0.07 ? 14 : 0; I[5] = num(p.gear) > 0.9 ? 9 : 0; lights.flush(env);
  }, dispose() { plume.dispose(); lights.dispose(); rig.dispose(); sh.release(); g.removeFromParent(); } };
  api.update(0, null, null); return api;
}

// ================================================================================================ Su-35 FLANKER (hostile)
const BZ = 10.9;
const BB = spline([[0, 0.015, -0.5, -0.54, -0.52, 2, 2], [0.5, 0.25, -0.26, -0.77, -0.52, 2, 2], [1.5, 0.49, 0.0, -1.0, -0.5, 2, 2], [3, 0.67, 0.27, -1.14, -0.42, 2, 2.1], [4.2, 0.74, 0.45, -1.14, -0.3, 2.2, 2.2], [5.2, 0.77, 0.52, -1.1, -0.2, 2.3, 2.3], [6.9, 0.8, 0.56, -1.04, -0.1, 2.2, 2.4], [7.3, 0.82, 1.02, -1.02, -0.1, 1.7, 2.4], [7.8, 0.86, 1.24, -1, -0.05, 1.6, 2.4], [9, 0.98, 1.26, -0.95, 0, 1.55, 2.4], [11, 1.05, 1.05, -0.85, 0.05, 1.6, 2.5], [13, 0.92, 0.8, -0.6, 0.1, 1.7, 2.4], [15, 0.62, 0.6, -0.35, 0.12, 1.9, 2.2], [17, 0.4, 0.44, -0.24, 0.1, 2, 2], [19, 0.3, 0.38, -0.2, 0.09, 2, 2], [20.7, 0.2, 0.28, -0.1, 0.09, 2, 2], [21.2, 0.04, 0.12, 0.06, 0.09, 2, 2]]);
const BC = spline([[4.25, 0.02, 0.45, 0.42, 0.42, 2, 2], [4.45, 0.22, 0.58, 0.38, 0.38, 2, 2], [5, 0.43, 0.96, 0.3, 0.3, 2.1, 2], [5.6, 0.53, 1.3, 0.28, 0.28, 2.1, 2], [6.3, 0.55, 1.46, 0.3, 0.3, 2.1, 2], [7, 0.5, 1.42, 0.36, 0.36, 2, 2], [7.6, 0.38, 1.3, 0.6, 0.6, 2, 2], [7.9, 0.28, 1.23, 0.8, 0.8, 2, 2]]);
const BN = spline([[8.9, 0.5, 0.05, -1.28, -0.6, 5, 5, 1.38], [10, 0.54, 0.1, -1.3, -0.6, 5, 5, 1.38], [12, 0.6, 0.24, -1.18, -0.5, 3.6, 4, 1.36], [14, 0.63, 0.4, -0.98, -0.32, 2.5, 2.8, 1.3], [16, 0.63, 0.43, -0.86, -0.22, 2.1, 2.1, 1.23], [18, 0.57, 0.35, -0.79, -0.22, 2, 2, 1.2]]);
const BLX = spline([[4.7, 0.7], [5.4, 0.92], [6.4, 1.12], [7.4, 1.42], [8.4, 1.82], [9.2, 2.25], [9.9, 2.75], [11, 2.9], [13, 2.75], [15.5, 2.45], [17.2, 2.35]]);
const BWING = { le0: [2.1, 0.12, 9.75 - BZ], le1: [7.2, 0.02, 14.3 - BZ], c0: 5.6, c1: 1.75, t0: 0.05, t1: 0.04 }, BFIN = { le0: [2.12, 0.15, 13.9 - BZ], le1: [2.2, 3.55, 16.4 - BZ], c0: 3.5, c1: 1.6, t0: 0.045, t1: 0.035, n: [1, 0, 0] }, BST = { le0: [2.1, -0.08, 16.3 - BZ], le1: [4.95, -0.14, 18.75 - BZ], c0: 3.1, c1: 1.15, t0: 0.04, t1: 0.035 };
const BPARTS = makeParts({
  ailR: [wingPt(BWING, 0.62, 0.76), sub(wingPt(BWING, 0.62, 0.76), wingPt(BWING, 1, 0.76))], flapR: [wingPt(BWING, 0.15, 0.76), sub(wingPt(BWING, 0.15, 0.76), wingPt(BWING, 0.6, 0.76))], stabR: [[2.2, -0.08, 18 - BZ], [1, -0.02, 0.1]], rudR: [wingPt(BFIN, 0.05, 0.72), sub(wingPt(BFIN, 0.05, 0.72), wingPt(BFIN, 0.8, 0.72))], brake: [[0, 1.1, 8.6 - BZ]], nozR: [[1.2, -0.22, 19.3 - BZ]],
  gearN: [[0, -0.95, 7 - BZ]], gearR: [[2.0, -0.4, 11.6 - BZ]], m0R: [[7.3, 0, 0]], m1R: [[5.9, 0, 0]], m2R: [[4.6, 0, 0]], m3R: [[0, 0, 0]],
});
function paintBandit(size) {
  const A = new Atlas(size, -11, 10.4, { t: [0, 7.4, 0, 400], b: [0, 7.4, 400, 740], s: [-1.45, 3.65, 740, 1014] }).begin(false), S = (s) => s - BZ, L = '#7f99ad', M = '#4d6b86', D = '#26384c', U = '#93a9b8';
  const poly = (g, c, ...p) => { g.fillStyle = c; g.beginPath(); p.forEach((q) => g.lineTo(S(q[0]), q[1])); g.closePath(); g.fill(); };
  const wl = (g, px) => { const pt = (W, u, v) => { const q = wingPt(W, u, v); return [q[2], q[0]]; }, l = []; for (const v of [0.13, 0.32, 0.55, 0.755]) l.push([pt(BWING, 0, v), pt(BWING, 1, v)]); for (const u of [0.2, 0.4, 0.61, 0.8]) l.push([pt(BWING, u, 0), pt(BWING, u, 1)]); for (const v of [0.15, 0.5, 0.85]) l.push([pt(BST, 0, v), pt(BST, 1, v)]); for (const s of [2.6, 4.2, 7.3, 9, 11, 13, 15, 16.8, 18]) l.push([[S(s), 0], [S(s), s < 8 ? 1 : 2.2]]); l.push([[S(8), 0.7], [S(18), 0.75]], [[S(9), 1.9], [S(17), 1.9]]); lines(g, false, px, l, 0.42); };
  A.in('t', (g, H, px) => {
    g.fillStyle = M; g.fillRect(-12, 0, 24, 8);
    poly(g, L, [2.6, 0], [5.4, 0], [6.6, 1.4], [2.6, 1.4]); poly(g, D, [6.4, 0.5], [8.8, 0], [10.6, 0], [9.6, 1.6], [8.6, 2.4], [7, 1.5]); poly(g, L, [10.6, 0], [12.4, 0], [13.6, 1.5], [11.8, 3.3], [9.6, 2.7], [9.9, 1.4]); poly(g, D, [12.8, 0.9], [14.8, 0], [16.4, 0], [15.4, 1.8], [16.4, 3], [14.2, 3.4]);
    poly(g, D, [11.4, 3.6], [12.9, 3.1], [13.8, 4.6], [16.4, 5.0], [16.4, 5.7], [13, 5.5]); poly(g, L, [13.4, 5.7], [16.4, 5.9], [16.4, 8], [14, 8]); poly(g, L, [16.6, 0], [19, 0], [18.6, 1.4], [17, 1.8]); poly(g, D, [17.2, 2.6], [19.2, 2.2], [20.5, 3.2], [18.6, 3.9]); poly(g, L, [18.8, 4.1], [20.6, 3.8], [20.6, 5.2], [18.8, 5.2]);
    g.fillStyle = '#b9c1c4'; g.fillRect(-12, 0, S(2.6) + 12, 3); g.fillStyle = '#2f3438'; g.fillRect(S(2.8), 0, 1.6, 0.3); g.fillStyle = '#5c544c'; g.fillRect(S(16.9), 0.62, 5, 1.2); g.fillStyle = 'rgba(40,34,30,.5)'; g.fillRect(S(16.2), 0.7, 0.9, 1.05); wl(g, px);
    const rnd = prng(5); for (let i = 0; i < 120; i++) streak(g, S(8 + rnd() * 9), rnd() * 6, 0.5 + rnd() * 1.6, 0.02 + rnd() * 0.07, '18,22,28', 0.06 + rnd() * 0.14);
  });
  A.in('b', (g, H, px) => { g.fillStyle = U; g.fillRect(-12, 0, 24, 8); g.fillStyle = '#b9c1c4'; g.fillRect(-12, 0, S(2.6) + 12, 3); g.fillStyle = '#5c544c'; g.fillRect(S(16.9), 0.62, 5, 1.2); wl(g, px); const rnd = prng(11); for (let i = 0; i < 90; i++) streak(g, S(9 + rnd() * 8), rnd() * 2, 0.5 + rnd() * 1.6, 0.02 + rnd() * 0.07, '30,26,22', 0.06 + rnd() * 0.16); });
  A.in('s', (g, H, px) => {
    g.fillStyle = U; g.fillRect(-12, -2, 24, 7); g.fillStyle = M; g.fillRect(-12, 0.0, 24, 5); poly(g, L, [2.6, -0.25], [5.6, -0.3], [6.6, 0.8], [2.6, 0.8]); poly(g, D, [6.6, 0.9], [6.2, -0.2], [9, -0.45], [10.4, 0.2], [9.8, 1.5], [7, 1.5]); poly(g, D, [12, 0.3], [13, -0.5], [15, -0.4], [15.4, 0.35]);
    poly(g, D, [13, 0.45], [16.6, 0.45], [17.8, 1.7], [15.2, 1.5]); poly(g, L, [15.6, 2.1], [18.4, 1.9], [18.6, 2.9], [16.1, 2.7]); g.fillStyle = '#c3cacc'; g.fillRect(S(15.8), 3.36, 4, 0.4);
    g.fillStyle = '#b9c1c4'; g.fillRect(-12, -2, S(2.6) + 12, 5); g.fillStyle = '#5c544c'; g.fillRect(S(16.9), -1.2, 5, 1.62);
    const p = (u, v) => { const q = wingPt(BFIN, u, v); return [q[2], q[1]]; }; lines(g, false, px, [...[2.6, 4.2, 5.6, 7, 8.6, 10, 11.6, 13.4, 15, 16.8].map((s) => [[S(s), -1.4], [S(s), 0.7]]), [[S(2.6), -0.45], [S(9), -0.5]], [p(0.02, 0.715), p(0.85, 0.715)], [p(0.4, 0), p(0.4, 0.7)], [p(0.85, 0), p(0.85, 1)], [p(0, 0.15), p(1, 0.15)]], 0.42);
  });
  return A.noise('overlay', 0.12, 1.7, 0.7);
}
const redStarDecals = (size, num) => decalTexture(size, (g) => {
  star(g, 100, 106, 98, '#b01e1c'); star(g, 100, 106, 82, '#f0efe8'); star(g, 100, 106, 70, '#b01e1c'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 150px "Arial Narrow",Arial,sans-serif'; g.lineJoin = 'round'; g.lineWidth = 14; g.strokeStyle = '#f0efe8'; g.strokeText(num, 340, 104, 220); g.fillStyle = '#b01e1c'; g.fillText(num, 340, 104, 220);
  g.fillStyle = '#1b2530'; g.font = '700 54px Arial,sans-serif'; g.fillText('ВКС РОССИИ', 256, 250, 480); g.fillStyle = '#f0f2f2'; g.fillRect(10, 300, 300, 40); g.fillStyle = '#2546a0'; g.fillRect(10, 340, 300, 40); g.fillStyle = '#b8201e'; g.fillRect(10, 380, 300, 40);
});
function buildBandit(q) {
  const A = paintBandit(q === 'low' ? 512 : 1024), b = new Builder(A, BPARTS), S = (s) => s - BZ, lo = q === 'low';
  b.paint('auto', 0.5).loft(BB, [0, 0.1, 0.4, 1, 1.9, 3, 4.2, 5.4, 6.8, 7.1, 7.4, 7.8, 9, 11, 13, 15, 17, 19, 20.7, 21.2], lo ? 14 : 20, BZ); b.flat('#aab0b2', 0.4, 0.4).cyl([0, -0.52, S(0.05)], [0, -0.52, S(-0.9)], 0.022, 0.008, 5, false);
  b.mirror(() => {
    const seg = lo ? 12 : 16, ring = (s, k) => range(0, TAU, seg).map((a) => { const p = sect(BN, s, a, BZ, 0.45 * clamp((10.2 - s) / 1.3)), cx = BN(s, 7), cy = BN(s, 4); return [cx + (p[0] - cx) * k, cy + (p[1] - cy) * k, p[2]]; });
    b.paint('auto', 0.5).grid([8.9, 9.6, 10.6, 12, 14, 16, 17.2, 18].map((s) => ring(s, 1)), { closed: true, orient: 1 }); b.flat('#30363c', 0.7).grid([ring(8.9, 1), ring(8.95, 0.93), ring(9.7, 0.9)], { closed: true, orient: -1 }); b.flat('#08090a', 0.9).grid([ring(9.7, 0.9), ring(10.6, 0.8), ring(10.6, 0.01)], { closed: true, orient: -1 });
    const ts = [0, 0.4, 0.8, 1], ls = [4.7, 5.4, 6.4, 7.4, 8.4, 9.2, 9.9, 11, 13, 15.5, 17.2]; // blended strake + lifting body
    b.paint('tb', 0.5).grid(ls.map((s) => { const X = BLX(s, 1), k = clamp((s - 4.7) / 2) * (s > 13 ? clamp((17.6 - s) / 4.6, 0.12, 1) : 1), P = (t, y) => [lerp(0.35, X, t), 0.12 + (t < 1 ? y : 0), S(s)]; return [...ts.map((t) => P(t, 0.02 + 0.42 * k * (1 - t) ** 1.3)), ...ts.slice(0, -1).reverse().map((t) => P(t, -0.02 - 0.2 * k * (1 - t)))]; }));
    const W = BWING; b.paint('tb', 0.48).wing({ ...W, v0: 0, v1: 0.75, nu: 3, nv: lo ? 4 : 5 }).wing({ ...W, u0: 0, u1: 0.14, v0: 0.75, v1: 1, nu: 1, nv: 2 }); b.bone('flapR').wing({ ...W, u0: 0.145, u1: 0.605, v0: 0.758, v1: 1, nu: 1, nv: 2 }); b.bone('ailR').wing({ ...W, u0: 0.615, u1: 0.99, v0: 0.758, v1: 1, nu: 1, nv: 2 }); b.bone(0);
    b.flat('#5b7186', 0.5).lathe([7.28, 0, S(13.9)], [0, 0, 1], [[0, 0], [0.4, 0.07], [2.4, 0.07], [2.7, 0]], 6); for (const [x, s] of [[4.7, 12.4], [5.9, 13.5]]) b.flat('#6b8296', 0.5).box(x, -0.16, S(s) + 1, 0.08, 0.36, 1.9);
    const F = BFIN; b.paint('s', 0.48).wing({ ...F, v1: 0.71, nu: 3, nv: lo ? 4 : 5 }).wing({ ...F, u0: 0.86, v0: 0.71, nu: 1, nv: 2 }); b.bone('rudR').wing({ ...F, u0: 0.04, u1: 0.855, v0: 0.72, v1: 1, nu: 1, nv: 2 }); b.bone('stabR').paint('tb', 0.48).wing({ ...BST, nu: 2, nv: 5 }).bone(0);
    b.paint('s', 0.48).wing({ le0: [2.25, -0.2, S(14.6)], le1: [2.4, -1.3, S(15.7)], c0: 1.8, c1: 0.8, t0: 0.04, n: [1, 0, 0], nu: 1, nv: 4 }); b.paint('auto', 0.5).lathe([2.15, -0.02, S(12.8)], [0, 0, 1], [[0, 0.02], [1.2, 0.24], [4, 0.24], [5.6, 0.1], [5.8, 0]], 8); // ventral fin, tail boom
    const NP = lo ? 16 : 24, noz = b.names.indexOf('nozR'), rg = (s, r) => range(0, TAU, NP).map((a) => [1.2 + cos(a) * r, -0.22 + sin(a) * r, S(s)]); b.flat('#6a6058', 0.4, 0.75).grid([rg(17.95, 0.575), rg(18.4, 0.56)], { closed: true, orient: 1 }); b.blend = (x, y, z) => [noz, 1 - clamp((z - S(18.4)) / 0.9)];
    b.flat('#7a6f66', 0.35, 0.8).grid([rg(18.4, 0.545), rg(18.85, 0.53), rg(19.35, 0.45)], { closed: true, orient: 1 }); b.flat('#2c241f', 0.6, 0.3).grid([rg(19.35, 0.45), rg(18.6, 0.42)], { closed: true, orient: 1 }); b.blend = null; b.flat('#0d0b0a', 0.9).grid([rg(18.6, 0.42), rg(17.9, 0.42), rg(17.9, 0.001)], { closed: true, orient: 1 });
    b.bone('gearR').flat('#c9cfd0', 0.5).cyl([2.0, -0.4, S(11.6)], [2.1, -1.9, S(11.9)], 0.09, 0.08, 6); b.wheel(2.28, -1.85, S(11.9), 0.5, 0.32, 12); b.bone(0);
    const m = { seg: 6, body: '#d5d9da' }; b.bone('m0R'); addMissile(b, 7.45, -0.02, S(15.1), 2.9, 0.085, m); b.bone('m1R'); addMissile(b, 5.9, -0.44, S(14.6), 3.6, 0.1, { ...m, kind: 'radar' }); b.bone('m2R'); addMissile(b, 4.7, -0.44, S(13.5), 3.6, 0.1, { ...m, kind: 'radar' }); b.bone(0);
  });
  b.bone('brake').paint('t', 0.5).grid([8.6, 9.6, 10.6].map((s) => range(-1, 1, 4).map((t) => [t * 0.42, BB(s, 2) + 0.012 - t * t * 0.09, S(s)])), { orient: -1 }).bone('gearN').flat('#c9cfd0', 0.5).cyl([0, -0.95, S(7)], [0, -2.0, S(6.8)], 0.08, 0.06, 6); b.wheel(0.12, -2, S(6.8), 0.35, 0.18, 10); b.wheel(-0.12, -2, S(6.8), 0.35, 0.18, 10); b.bone(0);
  b.flat('#141618', 0.85).grid([4.5, 5.3, 6.2, 7.2].map((s) => range(-1, 1, 4).map((t) => [t * BC(s, 1) * 0.93, max(BB(s, 2) + 0.012, BC(s, 3) + 0.05) - t * t * 0.09, S(s)])), { orient: -1 }).ellipsoid(0, 0.58, S(5), 0.36, 0.17, 0.4, 8, 4); addPilot(b, [0, 1.12, S(6)], { lod: 1, helmet: '#e4e6e4', suit: '#5a6a78' });
  b.flat('#0d1114', 0.08).ellipsoid(0.2, 0.46, S(4.2), 0.12, 0.12, 0.15, 8, 5); // IRST ball
  const strip = (s0, s1) => b.loft(BC, [s0, s1], 10, BZ, { a0: 0, a1: PI, inflate: 0.012 }); b.flat('#43586c', 0.5); strip(5.2, 5.3); strip(7.35, 7.9);
  const gl = new Builder(null, BPARTS); gl.flat('#ffffff').loft(BC, [4.25, 4.45, 4.8, 5.2, 5.7, 6.3, 6.9, 7.4], 14, BZ, { a0: 0, a1: PI });
  const d = new Builder(null, BPARTS); d.flat('#ffffff', 0.5); const ST = rc(2, 2, 196, 196), wp = wingPt(BWING, 0.56, 0.42), o = { nx: 2, ny: 2 };
  for (const sd of [1, -1]) {
    const R = [0, 0, -sd], Y = [0, 1, 0], F = (u, v) => { const p = wingPt(BFIN, u, v); return [sd * (p[0] + 0.1), p[1], p[2]]; }; b.decal(d, ST, [sd * wp[0], 0.4, wp[2]], [1, 0, 0], [0, 0, -1], 1.5, 1.5, o); b.decal(d, ST, [sd * wp[0], -0.4, wp[2]], [-1, 0, 0], [0, 0, -1], 1.5, 1.5, { ...o, reach: 0.9 });
    b.decal(d, ST, F(0.55, 0.36), R, Y, 1.15, 1.15, { ...o, reach: 1 }); b.decal(d, rc(226, 20, 230, 170), [sd * 0.8, -0.35, S(4.6)], R, Y, 1.0, 0.74, { nx: 3, ny: 3, reach: 1 }); b.decal(d, rc(10, 300, 300, 120), F(0.9, 0.35), R, Y, 0.62, 0.26, { ...o, reach: 1 }); b.decal(d, rc(10, 215, 492, 70), [sd * 2, -0.35, S(12)], R, Y, 1.9, 0.27, { nx: 3, ny: 2, reach: 1.2 });
  }
  b.bakeAO((n) => /^(m\d|gear)/.test(n), 0.25);
  return { parts: BPARTS, geo: b.geometry(), mat: paintMaterial(A.textures(4)), decGeo: d.geometry(), decMat: decalMaterial(redStarDecals(256, '04')), glassGeo: gl.geometry(), glassMat: glassMaterial({ color: '#141a1e', opacity: 0.45, edge: 0.85, specular: '#fff0d8' }) };
}
/** Su-35 Flanker in blue splinter camouflage with red stars. */
export function createBandit(opts) {
  const q = Q(opts), sh = shared('bandit' + (q === 'low' ? 'l' : 'h'), () => buildBandit(q)), { g, rig, transparents } = assemble(sh, 12.5, 'Su-35'), S = (s) => s - BZ;
  const plume = makePlume(MOUNTS.bandit.engines, 0.46, { steps: q === 'low' ? 6 : 10, len: 5.3, mid: '#ff9236' }); g.add(plume.mesh);
  const lights = makeLights([[7.4, 0.02, S(15.4), '#19ff6a', 0.7], [-7.4, 0.02, S(15.4), '#ff1c14', 0.7], [0, 0.1, S(21.25), '#ffffff', 0.4], [0, 1.3, S(9), '#ff2014', 1.2]]); g.add(lights.mesh); transparents.push(plume.mesh, lights.mesh);
  const st = newState(), cfg = { stores: 6 }, api = { object: g, plume: plume.mesh, transparents, gearHeight: GEAR_HEIGHT.bandit, update(dt, p, env) {
    p = p || EMPTY; dt = min(dt || 0, 0.1); st.t += dt; fighterAnim(rig, dt, p, st, cfg); rig.flush(); plume.set(dt, clamp(num(p.ab)), num(p.throttle), st.noz, env); const I = lights.I; I[0] = I[1] = 3; I[2] = 2; I[3] = st.t % 1.1 < 0.07 ? 14 : 0; lights.flush(env);
  }, dispose() { plume.dispose(); lights.dispose(); rig.dispose(); sh.release(); g.removeFromParent(); } };
  api.update(0, null, null); return api;
}

// ================================================================================================ Tu-95 BEAR
const TZ = 21;
const TB = spline([[0, 0.05, -0.42, -0.5, -0.46, 2, 2], [0.35, 0.52, 0.02, -0.98, -0.46, 2, 2], [1.2, 0.95, 0.42, -1.4, -0.42, 2, 2], [2.4, 1.24, 0.82, -1.58, -0.3, 2, 2], [3.3, 1.36, 1.02, -1.58, -0.2, 2, 2], [4.5, 1.43, 1.78, -1.55, -0.05, 1.9, 2], [5.6, 1.45, 1.86, -1.5, 0, 1.9, 2], [8, 1.45, 1.55, -1.47, 0, 2, 2], [11, 1.45, 1.45, -1.45, 0, 2, 2], [29, 1.45, 1.45, -1.45, 0, 2, 2], [35, 1.22, 1.42, -1.02, 0.2, 2, 2], [40, 0.82, 1.32, -0.3, 0.5, 2, 2], [43.6, 0.52, 1.18, 0.12, 0.65, 2, 2], [44.6, 0.42, 1.05, 0.22, 0.65, 2, 2], [45.2, 0.1, 0.75, 0.55, 0.65, 2, 2]]);
const TW = { le0: [0.9, 0.45, 14.6 - TZ], le1: [25, -0.55, 31.6 - TZ], c0: 8.2, c1: 2.7, t0: 0.13, t1: 0.1, camber: 0.012 }, TF = { le0: [0, 1.1, 33.2 - TZ], le1: [0, 7.6, 39.8 - TZ], c0: 8.4, c1: 3.4, t0: 0.09, t1: 0.08, n: [1, 0, 0] }, TH = { le0: [0.4, 1.0, 37.6 - TZ], le1: [7.4, 1.15, 42.4 - TZ], c0: 4.6, c1: 2.1, t0: 0.09, t1: 0.08 };
const TE = [{ x: 6.4, y: 0.08, s: 12.6, end: 31.5, gear: 1 }, { x: 12.6, y: -0.05, s: 17.3, end: 27.6 }], PROPR = 2.8;
const TPARTS = makeParts({
  p0R: [[6.4, 0.08, 12.95 - TZ], [0, 0, 1]], p1R: [[6.4, 0.08, 13.75 - TZ], [0, 0, 1]], p2R: [[12.6, -0.05, 17.65 - TZ], [0, 0, 1]], p3R: [[12.6, -0.05, 18.45 - TZ], [0, 0, 1]], ailR: [wingPt(TW, 0.62, 0.77), sub(wingPt(TW, 0.62, 0.77), wingPt(TW, 1, 0.77))], elvR: [wingPt(TH, 0.1, 0.7), sub(wingPt(TH, 0.1, 0.7), wingPt(TH, 1, 0.7))], rud: [wingPt(TF, 0.1, 0.74), sub(wingPt(TF, 0.1, 0.74), wingPt(TF, 1, 0.74))], gun: [[0, 0.7, 44.7 - TZ]] });
function paintBear(size) {
  const A = new Atlas(size, -21.2, 24.8, { t: [0, 25.6, 0, 390], b: [0, 25.6, 390, 700], s: [-2, 7.8, 700, 1014] }).begin(false), S = (s) => s - TZ, rnd = prng(17);
  const base = (g, c) => { g.fillStyle = c; g.fillRect(-22, -3, 50, 30); for (let i = 0; i < 260; i++) { g.fillStyle = rnd() < 0.5 ? `rgba(70,76,82,${rnd() * 0.16})` : `rgba(225,230,232,${rnd() * 0.2})`; const w = 0.8 + rnd() * 1.8; g.fillRect(-21 + rnd() * 45, -2 + rnd() * 26, w, 0.5 + rnd() * 1.1); } };
  const wl = (g, px) => { const pt = (W, u, v) => { const q = wingPt(W, u, v); return [q[2], q[0]]; }, l = []; for (const v of [0.12, 0.35, 0.58, 0.765]) l.push([pt(TW, 0, v), pt(TW, 1, v)]); for (let u = 0.08; u < 1; u += 0.085) l.push([pt(TW, u, 0), pt(TW, u, 1)]); for (const v of [0.12, 0.4, 0.69]) l.push([pt(TH, 0, v), pt(TH, 1, v)]); for (let s = 5; s < 44; s += 1.55) l.push([[S(s), 0], [S(s), 1.6]]); l.push([[S(5), 0.5], [S(42), 0.5]], [[S(5), 1.02], [S(38), 1.02]]); lines(g, false, px, l, 0.4, 0.8);
    for (const e of TE) { streak(g, S(e.s + 5), e.x, 14, 1.5, '34,30,28', 0.6); streak(g, S(e.s + 4), e.x - 0.5, 11, 0.5, '30,26,24', 0.5); streak(g, S(e.s + 4), e.x + 0.5, 11, 0.5, '30,26,24', 0.5); } };
  A.in('t', (g, H, px) => { base(g, '#a4aaae'); g.fillStyle = '#8d9599'; g.fillRect(-22, 0, 1.5 + S(1.2) + 22 - 1.5, 2); wl(g, px); g.fillStyle = '#33383c'; g.fillRect(S(2.2), 0, 1.4, 0.5); }); A.in('b', (g, H, px) => { base(g, '#9aa1a5'); wl(g, px); });
  A.in('s', (g, H, px) => {
    base(g, '#a4aaae'); g.fillStyle = '#d9dcd8'; g.fillRect(-22, -2, S(2.1) + 22, 2.2); const l = []; for (let s = 2.2; s < 44; s += 1.55) l.push([[S(s), -1.7], [S(s), 1.8]]); l.push([[S(4), 0.75], [S(43), 0.95]], [[S(4), -0.55], [S(40), -0.1]]); const p = (u, v) => { const q = wingPt(TF, u, v); return [q[2], q[1]]; }; for (const v of [0.1, 0.4, 0.735]) l.push([p(0, v), p(1, v)]); for (const u of [0.2, 0.4, 0.6, 0.8]) l.push([p(u, 0), p(u, 1)]); lines(g, false, px, l, 0.42, 0.8);
    g.fillStyle = '#c8433a'; g.fillRect(S(39), 7.3, 6, 0.4); for (let i = 0; i < 60; i++) streak(g, S(6 + rnd() * 30), -1.3 + rnd() * 1.6, 1 + rnd() * 3, 0.04 + rnd() * 0.1, '40,36,32', 0.08 + rnd() * 0.16);
  });
  return A.noise('overlay', 0.14, 1.2, 0.6);
}
function buildBear(q) {
  const lo = q === 'low', A = paintBear(lo ? 512 : 1024), b = new Builder(A, TPARTS), S = (s) => s - TZ, SG = lo ? 18 : 28, M = [1, 1, 1];
  const met = (r = 'auto') => b.paint(r, 0.42, M, 0.55); met().loft(TB, [0, 0.08, 0.35, 0.8, 1.4, 2.2, 3, 3.4, 3.9, 4.5, 5.2, 6.4, 8, 11, 17, 23, 29, 32, 35, 38, 41, 43.6, 44.6, 45.2], SG, TZ);
  const win = (s0, s1, a0, a1, k = 0.018) => { b.flat('#0b1117', 0.05); b.loft(TB, range(s0, s1, max(1, Math.round((s1 - s0) / 0.35))), 2, TZ, { a0, a1, inflate: k }); };
  for (let i = 0; i < 6; i++) win(3.62, 4.32, 0.52 + i * 0.36, 0.52 + i * 0.36 + 0.31); for (const m of [0, 1]) { win(4.45, 5.0, m ? PI - 0.86 : 0.54, m ? PI - 0.54 : 0.86); win(5.15, 5.65, m ? PI - 0.8 : 0.56, m ? PI - 0.56 : 0.8); win(1.0, 1.7, m ? PI + 0.02 : -0.32, m ? PI + 0.32 : -0.02); win(38.8, 39.6, m ? PI - 0.25 : -0.2, m ? PI + 0.2 : 0.25, 0.1); }
  met(); b.lathe([0, -1.35, S(9)], [0, 0, 1], [[0, 0], [0.6, 0.55], [2, 0.8], [3.6, 0.6], [4.6, 0]], 14); b.flat('#3a3f42', 0.6).cyl([0.0, 0.42, S(1.3)], [0, 0.42, S(-1.7)], 0.09, 0.06, 7).cyl([0, 0.42, S(-1.7)], [0, 0.42, S(-2.3)], 0.1, 0.03, 7); // radome, refuelling probe
  b.flat('#d9dcd8', 0.4).lathe([0, -1.0, S(0.9)], [0, 0, 1], [[0, 0], [0.4, 0.5], [1.4, 0.72], [2.8, 0.62], [4, 0]], 12);
  met('s').wing({ ...TF, v1: 0.73, nu: 4, nv: 6 }).wing({ ...TF, u0: 0, u1: 0.09, v0: 0.73, nu: 1, nv: 2 }).wing({ le0: [0, 1.25, S(27.5)], le1: [0, 2.6, S(34.6)], c0: 8, c1: 1.4, t0: 0.025, t1: 0.05, n: [1, 0, 0], nu: 2, nv: 4 }); b.bone('rud').wing({ ...TF, u0: 0.095, v0: 0.74, nu: 2, nv: 2 }).bone(0); met().lathe([0, 7.65, S(39.6)], [0, 0, 1], [[0, 0], [0.4, 0.16], [3.2, 0.18], [4.2, 0.04], [4.2, 0]], 8);
  b.flat('#0b1117', 0.06).ellipsoid(0, 1.0, S(44.4), 0.36, 0.3, 0.5, 10, 6); b.bone('gun').flat('#5a6064', 0.5, 0.5).ellipsoid(0, 0.62, S(44.95), 0.34, 0.34, 0.42, 10, 6).flat('#1b1d1f', 0.5, 0.6); for (const x of [-0.13, 0.13]) b.cyl([x, 0.62, S(45.2)], [x, 0.62, S(46.4)], 0.035, 0.03, 6); b.bone(0);
  b.mirror(() => {
    met('tb').wing({ ...TW, v1: 0.76, nu: 6, nv: lo ? 5 : 8 }).wing({ ...TW, u0: 0, u1: 0.61, v0: 0.76, nu: 4, nv: 2 }); b.bone('ailR').wing({ ...TW, u0: 0.615, u1: 0.99, v0: 0.77, nu: 2, nv: 2 }).bone(0); met('tb').wing({ ...TH, v1: 0.69, nu: 3, nv: 5 }); b.bone('elvR').wing({ ...TH, u0: 0.1, v0: 0.7, nu: 2, nv: 2 }).bone(0);
    for (const u of [0.36, 0.6, 0.8]) { const a = wingPt(TW, u, 0.05), c = lerp(TW.c0, TW.c1, u); b.flat('#9aa1a5', 0.45, 0.5).plate([[a[0], a[1], a[2]], [a[0], a[1] + 0.55, a[2] + 0.3], [a[0], a[1] + 0.5, a[2] + c * 0.75], [a[0], a[1], a[2] + c * 0.9]], [1, 0, 0], 0.03); } // fences
    for (const e of TE) {
      const nc = [e.x, e.y, S(e.s)]; met().lathe(nc, [0, 0, 1], e.gear ? [[1.65, 0.5], [1.8, 0.68], [2.6, 0.82], [5, 0.92], [8, 0.95], [11, 1.05], [14.5, 1.0], [17.2, 0.6], [e.end - e.s, 0]] : [[1.65, 0.5], [1.8, 0.68], [2.6, 0.82], [5, 0.9], [7, 0.75], [9, 0.4], [e.end - e.s, 0]], lo ? 12 : 18);
      b.flat('#15171a', 0.8).lathe(nc, [0, 0, 1], [[1.7, 0.42], [1.66, 0.6]], 14); met('s').lathe([e.x, e.y - 0.72, S(e.s + 1.75)], [0, 0, 1], [[0, 0.3], [0.8, 0.4], [3, 0.34], [4.5, 0]], 10); b.flat('#0a0b0c', 0.9).lathe([e.x, e.y - 0.72, S(e.s + 1.78)], [0, 0, 1], [[0, 0], [0, 0.26]], 10, -1);
      for (const sx of [-1, 1]) b.flat('#2a2522', 0.7, 0.4).cyl([e.x + sx * 0.72, e.y + 0.1, S(e.s + 4.6)], [e.x + sx * 1.0, e.y + 0.02, S(e.s + 5.7)], 0.24, 0.22, 8);
      const n = e.gear ? 0 : 2; // two contra-rotating four-blade rows
      for (const k of [0, 1]) {
        const z = e.s + 0.35 + k * 0.8; b.bone('p' + (n + k) + 'R').flat('#8f979c', 0.35, 0.7).lathe(nc, [0, 0, 1], k ? [[0.78, 0.5], [1.62, 0.52]] : [[0, 0], [0.12, 0.2], [0.4, 0.38], [0.76, 0.49]], lo ? 10 : 14);
        for (let j = 0; j < 4; j++) {
          const a = (j * PI) / 2 + k * 0.6, c = cos(a), s = sin(a), sg = k ? -1 : 1, st = (r, w, tw) => { const dx = cos(tw) * w * sg, dz = sin(tw) * w; return [[e.x + c * r - s * dx, e.y + s * r + c * dx, S(z) - dz], [e.x + c * r + s * dx, e.y + s * r - c * dx, S(z) + dz]]; };
          const R = [[0.42, 0.11, 1.15], [1.0, 0.2, 0.95], [1.8, 0.22, 0.75], [2.5, 0.19, 0.62], [PROPR, 0.15, 0.58]].map((q2) => st(...q2)); for (const o of [1, -1]) { b.flat('#4a5055', 0.4, 0.5).grid(R.slice(0, 4), { orient: o }); b.flat('#d3a92c', 0.5).grid(R.slice(3), { orient: o }); }
        }
        b.bone(0);
      }
    }
  });
  const d = new Builder(null, TPARTS); d.flat('#ffffff', 0.45); const ST = rc(2, 2, 196, 196), wp = wingPt(TW, 0.72, 0.4), o = { nx: 3, ny: 3, off: 0.03 };
  for (const sd of [1, -1]) { const R = [0, 0, -sd], Y = [0, 1, 0], f = wingPt(TF, 0.5, 0.36); for (const v of [1, -1]) b.decal(d, ST, [sd * wp[0], v * 0.6, wp[2]], [v, 0, 0], [0, 0, -1], 2.5, 2.5, { ...o, reach: 3 }); b.decal(d, ST, [sd * 0.3, f[1], f[2]], R, Y, 2.3, 2.3, o); b.decal(d, rc(226, 20, 230, 170), [sd * 1.4, 0.2, S(7.4)], R, Y, 1.2, 0.9, o); b.decal(d, rc(10, 215, 492, 70), [sd * 1.4, 0.5, S(12.6)], R, Y, 4.4, 0.62, { ...o, nx: 4 }); }
  b.bakeAO((n) => /^p\d/.test(n), 0.45);
  return { parts: TPARTS, geo: b.geometry(), mat: paintMaterial(A.textures(4)), decGeo: d.geometry(), decMat: decalMaterial(redStarDecals(256, '23')) };
}
/** Tu-95 "Bear" bomber. */
export function createBear(opts) {
  const q = Q(opts), sh = shared('bear' + (q === 'low' ? 'l' : 'h'), () => buildBear(q)), { g, rig, transparents } = assemble(sh, 34, 'Tu-95'), S = (s) => s - TZ;
  const discs = makeDiscs([1, -1].flatMap((sx) => TE.flatMap((e) => [0, 1].map((k) => [sx * e.x, e.y, S(e.s + 0.35 + k * 0.8), PROPR, 4, k ? -1 : 1])))); g.add(discs.mesh);
  const lights = makeLights([[25.1, -0.55, S(32.6), '#19ff6a', 1.4], [-25.1, -0.55, S(32.6), '#ff1c14', 1.4], [0, 7.65, S(43.9), '#ffffff', 0.8], [0, 1.6, S(22), '#ff2014', 2.4], [0, -1.6, S(22), '#ff2014', 2.4]]); g.add(lights.mesh); transparents.push(discs.mesh, lights.mesh);
  const st = newState(), api = { object: g, transparents, gearHeight: GEAR_HEIGHT.bear, update(dt, p, env) {
    p = p || EMPTY; dt = min(dt || 0, 0.1); st.t += dt; const s = p.surf || st.zero, rpm = p.rpm === undefined ? 1 : num(p.rpm); st.ail = damp(st.ail, num(s.ail), 5, dt); st.ele = damp(st.ele, num(s.ele), 5, dt); st.rud = damp(st.rud, num(s.rud), 5, dt);
    st.prop = (st.prop + dt * 9 * rpm) % (TAU * 16); // visual rate chosen to read as fast rotation without strobing backwards
    for (let i = 0; i < 4; i++) { const a = st.prop * (i & 1 ? -1 : 1); rig.set(PN[i], a); rig.set(PN[i + 4], -a); }
    rig.set('ailR', -st.ail * 0.35); rig.set('ailL', st.ail * 0.35); rig.set('elvR', -st.ele * 0.35); rig.set('elvL', -st.ele * 0.35); rig.set('rud', st.rud * 0.35); rig.set('gun', sin(st.t * 0.5) * 0.25); rig.flush();
    discs.set(clamp(rpm * 1.5) * 0.85, st.prop * 0.35, env); const I = lights.I; I[0] = I[1] = 4; I[2] = 2; I[3] = I[4] = st.t % 1.4 < 0.1 ? 16 : 0; lights.flush(env);
  }, dispose() { discs.dispose(); lights.dispose(); rig.dispose(); sh.release(); g.removeFromParent(); } };
  api.update(0, null, null); return api;
}
const PN = ['p0R', 'p1R', 'p2R', 'p3R', 'p0L', 'p1L', 'p2L', 'p3L'];

// ================================================================================================ CESSNA 172
const CZ = 2.9;
const CB = spline([[0.3, 0.27, 0.2, -0.27, -0.02, 2.2, 2.2], [0.36, 0.36, 0.25, -0.35, -0.02, 2.4, 2.4], [0.55, 0.43, 0.29, -0.44, -0.02, 2.5, 2.5], [0.95, 0.5, 0.35, -0.54, 0, 2.7, 2.8], [1.4, 0.535, 0.4, -0.62, 0.08, 2.9, 3.2], [1.7, 0.55, 0.45, -0.65, 0.33, 2.8, 3.6], [1.78, 0.55, 0.49, -0.655, 0.35, 2.8, 3.6], [2.1, 0.555, 0.77, -0.66, 0.35, 2.9, 3.6], [2.42, 0.56, 0.965, -0.665, 0.35, 3.2, 3.6], [3, 0.56, 1.0, -0.66, 0.35, 3.3, 3.6], [3.7, 0.545, 1.0, -0.64, 0.35, 3.2, 3.4], [4, 0.52, 0.94, -0.6, 0.34, 3, 3.2], [4.55, 0.45, 0.64, -0.5, 0.3, 2.6, 2.8], [5.3, 0.35, 0.5, -0.35, 0.18, 2.3, 2.4], [6.5, 0.215, 0.41, -0.14, 0.15, 2.1, 2.2], [7.4, 0.115, 0.35, 0.02, 0.18, 2, 2], [7.95, 0.05, 0.31, 0.1, 0.2, 2, 2]]);
const CW1 = { le0: [0, 1.06, 2.2 - CZ], le1: [2.6, 1.12, 2.2 - CZ], c0: 1.63, c1: 1.63, t0: 0.12, t1: 0.12, camber: 0.02 }, CW2 = { le0: [2.6, 1.12, 2.2 - CZ], le1: [5.42, 1.2, 2.42 - CZ], c0: 1.63, c1: 1.13, t0: 0.12, t1: 0.115, camber: 0.02 };
const CF = { le0: [0, 0.3, 6.45 - CZ], le1: [0, 1.52, 7.45 - CZ], c0: 1.5, c1: 0.82, t0: 0.08, t1: 0.08, n: [1, 0, 0] }, CH = { le0: [0.05, 0.27, 6.85 - CZ], le1: [1.72, 0.27, 7.02 - CZ], c0: 1.18, c1: 0.78, t0: 0.08, t1: 0.08 };
const CPARTS = makeParts({
  prop: [[0, 0, 0.2 - CZ], [0, 0, 1]], blade: [[0, 0, 0.2 - CZ], [0, 0, 1]], flapR: [wingPt(CW1, 0.3, 0.72, -0.05), [1, 0.023, 0]], ailR: [wingPt(CW2, 0.02, 0.77), sub(wingPt(CW2, 0.02, 0.77), wingPt(CW2, 1, 0.77))], elvR: [wingPt(CH, 0, 0.6), [1, 0, 0.0]], rud: [wingPt(CF, 0.05, 0.62), sub(wingPt(CF, 0.05, 0.62), wingPt(CF, 1, 0.62))], nose: [[0, -0.5, 1.15 - CZ], [0, 1, 0]], pit: [[0, 0, 0]] });
const C_WHITE = '#e9e9e4', C_NAVY = '#16284f', C_RED = '#b3202a';
function paintCessna(size, H1) {
  const A = new Atlas(size, -2.9, 5.45, { t: [0, 5.65, 0, 330], b: [0, 5.65, 330, 620], s: [-0.8, 1.7, 620, 1014] }).begin(H1), S = (s) => s - CZ;
  const wl = (g, H, px, top) => {
    const l = [], pt = (W, u, v) => { const q = wingPt(W, u, v); return [q[2], q[0]]; };
    for (const v of [0.12, 0.3, 0.72]) { l.push([pt(CW1, 0, v), pt(CW1, 1, v)]); l.push([pt(CW2, 0, v), pt(CW2, 1, v)]); } for (let x = 0.65; x < 5.4; x += 0.5) { const W = x < 2.6 ? CW1 : CW2, u = x < 2.6 ? x / 2.6 : (x - 2.6) / 2.82; l.push([pt(W, u, 0.02), pt(W, u, 0.72)]); const a = pt(W, u, 0.03), b = pt(W, u, 0.71); rivets(g, H, px, a[0], a[1] + 0.02, b[0], b[1] + 0.02, 0.05); }
    for (let i = 0; i < 16; i++) { const x = 0.75 + (i % 8) * 0.24, s = i < 8 ? 1 : 0; if (s) l.push([[S(3.5), x], [S(3.8), x]]); else l.push([[S(3.52), 2.75 + (i - 8) * 0.31], [S(3.78), 2.75 + (i - 8) * 0.31]]); } // corrugations
    for (const v of [0.58]) l.push([pt(CH, 0, v), pt(CH, 1, v)]); for (let x = 0.3; x < 1.7; x += 0.28) l.push([[S(6.9), x], [S(7.9), x]]); lines(g, H, px, l, 0.17, 0.8);
    if (top) { lines(g, H, px, [[[S(0.42), 0.0], [S(1.66), 0.0]], [[S(0.45), 0.3], [S(1.62), 0.4]], [[S(1.66), 0], [S(1.66), 0.6]]], 0.3); }
  };
  const tips = (g) => { g.fillStyle = C_NAVY; g.beginPath(); g.moveTo(S(2), 4.95); g.lineTo(S(4), 4.7); g.lineTo(S(4), 6); g.lineTo(S(2), 6); g.fill(); g.fillStyle = C_RED; g.beginPath(); g.moveTo(S(2), 4.8); g.lineTo(S(4), 4.55); g.lineTo(S(4), 4.63); g.lineTo(S(2), 4.88); g.fill(); };
  A.in('t', (g, H, px) => { if (!H) { g.fillStyle = C_WHITE; g.fillRect(-4, 0, 12, 7); tips(g); g.fillStyle = 'rgba(40,44,52,.85)'; g.fillRect(S(1.05), 0, 0.7, 0.2); g.fillStyle = '#d4d4ce'; g.fillRect(S(2.35), 0.62, 0.0, 0); } wl(g, H, px, true); });
  A.in('b', (g, H, px) => { if (!H) { g.fillStyle = '#dcdcd6'; g.fillRect(-4, 0, 12, 7); tips(g); g.fillStyle = C_NAVY; g.fillRect(S(0.2), 0, 1.3, 0.6); streak(g, S(1.4), 0.18, 4, 0.22, '40,34,28', 0.5); } wl(g, H, px, false); });
  A.in('s', (g, H, px) => {
    if (!H) {
      g.fillStyle = C_WHITE; g.fillRect(-4, -1, 12, 3); const Z = S;
      g.fillStyle = C_NAVY; g.beginPath(); g.moveTo(Z(0), -0.02); g.bezierCurveTo(Z(1.6), 0.12, Z(3.4), 0.06, Z(5), 0.13); g.bezierCurveTo(Z(6.2), 0.2, Z(6.6), 0.36, Z(7.3), 1.0); g.lineTo(Z(8.3), 1.0); g.bezierCurveTo(Z(7.4), 0.5, Z(7), 0.12, Z(5.6), 0.0); g.bezierCurveTo(Z(4), -0.13, Z(1.6), -0.14, Z(0), -0.34); g.fill();
      g.fillStyle = C_RED; g.beginPath(); g.moveTo(Z(0), -0.4); g.bezierCurveTo(Z(1.6), -0.2, Z(4), -0.18, Z(5.6), -0.045); g.bezierCurveTo(Z(7), 0.07, Z(7.6), 0.45, Z(8.4), 0.92); g.lineTo(Z(8.4), 0.8); g.bezierCurveTo(Z(7.6), 0.33, Z(7), 0.0, Z(5.6), -0.1); g.bezierCurveTo(Z(4), -0.25, Z(1.6), -0.3, Z(0), -0.52); g.fill();
      g.fillStyle = C_NAVY; g.fillRect(Z(6.9), 1.36, 2, 0.4); g.fillStyle = C_RED; g.fillRect(Z(6.9), 1.29, 2, 0.045);
    }
    const p = (u, v) => { const q = wingPt(CF, u, v); return [q[2], q[1]]; }, l = [[[S(1.66), -0.7], [S(1.66), 0.5]], [[S(0.4), -0.05], [S(1.62), 0.05]], [[S(2.47), 0.86], [S(2.47), -0.48], [S(3.0), -0.48], [S(3.16), -0.3], [S(3.16), 0.86]], [p(0, 0.6), p(1, 0.6)]]; for (const s of [4.15, 4.8, 5.45, 6.1, 6.7, 7.3]) l.push([[S(s), -0.6], [S(s), 0.6]]); l.push([[S(4), -0.15], [S(7.6), 0.13]]); lines(g, H, px, l, 0.3);
    if (!H) { g.fillStyle = '#9a9c9c'; g.fillRect(S(3.0), 0.12, 0.1, 0.03); g.fillStyle = 'rgba(20,20,20,.8)'; for (let i = 0; i < 5; i++) g.fillRect(S(1.2), -0.36 - i * 0.035, 0.26, 0.016); }
  });
  return A;
}
function buildCessna(q) {
  const lo = q === 'low', A = paintCessna(lo ? 512 : 1024, !lo), b = new Builder(A, CPARTS), gl = new Builder(null, CPARTS), S = (s) => s - CZ, SG = 40; gl.flat('#ffffff');
  const ss = [0.3, 0.33, 0.38, 0.48, 0.65, 0.95, 1.3, 1.6, 1.78, 1.94, 2.1, 2.26, 2.42, 2.5, 2.8, 3.12, 3.22, 3.55, 3.88, 4.0, 4.17, 4.34, 4.52, 4.7, 5.1, 5.7, 6.5, 7.2, 7.7, 7.95];
  const win = (s, a) => { const e = min(a, PI - a); if (a > PI) return false; if (s > 1.78 && s < 2.42) return e > (s > 2.27 ? 0.16 : 0); if ((s > 2.5 && s < 3.12) || (s > 3.22 && s < 3.88)) return e < 0.62; return s > 4.0 && s < 4.52 && e > 0.3; };
  b.paint('auto', 0.24).loft(CB, ss, SG, CZ, { skip: win }); gl.loft(CB, ss.filter((s) => s > 1.7 && s < 4.6), SG, CZ, { skip: (s, a) => !win(s, a), inflate: -0.004 });
  b.flat('#8d8a80', 0.85).loft(CB, ss.filter((s) => s > 1.59 && s < 4.8), SG, CZ, { skip: win, inflate: -0.03, orient: -1 }); // trim
  b.paint('auto', 0.3).grid([range(0, TAU, 24).map((a) => sect(CB, 0.3, a, CZ)), range(0, TAU, 24).map(() => [0, 0, S(0.3)])], { closed: true, orient: -1 }); b.flat('#0c0d0e', 0.9); for (const x of [-1, 1]) b.ellipsoid(x * 0.2, 0.02, S(0.31), 0.095, 0.075, 0.03, 12, 6); b.box(0, -0.3, S(0.37), 0.24, 0.1, 0.06); b.flat('#e8e2c8', 0.1).ellipsoid(0, -0.19, S(0.31), 0.05, 0.05, 0.03, 10, 5);
  // interior
  b.flat('#3a3c3f', 0.9).box(0, -0.5, S(2.75), 0.86, 0.03, 1.9); b.bone('pit').flat('#1c1d1f', 0.85).box(0, 0.22, S(1.95), 1.0, 0.42, 0.3).ellipsoid(0, 0.42, S(1.95), 0.5, 0.06, 0.24, 12, 5);
  for (const x of [-0.27, 0.27]) b.bone(x < 0 ? 'pit' : 0).flat('#5c4a3a', 0.85).box(x, -0.12, S(2.95), 0.44, 0.14, 0.46).box(x, 0.2, S(3.2), 0.42, 0.62, 0.11, 0.16).box(x, 0.6, S(3.27), 0.24, 0.15, 0.08, 0.16); b.bone(0).box(0, -0.12, S(3.75), 0.98, 0.14, 0.4).box(0, 0.16, S(3.98), 0.96, 0.52, 0.1, 0.16);
  b.bone('pit'); { const [x, y, z] = [-0.27, 0.62, S(2.86)]; b.flat('#c39a7c', 0.7).ellipsoid(x, y, z, 0.095, 0.125, 0.11, 12, 8).cyl([x, y - 0.2, z + 0.03], [x, y - 0.08, z + 0.01], 0.055, 0.05, 8); b.flat('#33241a', 0.9).ellipsoid(x, y + 0.045, z + 0.022, 0.102, 0.1, 0.11, 12, 6); b.flat('#15171a', 0.5).ellipsoid(x + 0.1, y, z + 0.01, 0.03, 0.05, 0.045, 8, 5).ellipsoid(x - 0.1, y, z + 0.01, 0.03, 0.05, 0.045, 8, 5).box(x, y + 0.02, z - 0.1, 0.15, 0.04, 0.03); b.flat('#28527a', 0.9).ellipsoid(x, y - 0.4, z + 0.05, 0.21, 0.25, 0.13, 12, 8); for (const s of [-1, 1]) b.cyl([x + s * 0.18, y - 0.27, z + 0.03], [x + s * 0.23, y - 0.48, z - 0.12], 0.05, 0.045, 7).cyl([x + s * 0.23, y - 0.48, z - 0.12], [x + s * 0.12, y - 0.36, z - 0.42], 0.045, 0.035, 7); }
  b.flat('#141516', 0.6).cyl([-0.27, 0.2, S(2.1)], [-0.27, 0.22, S(2.42)], 0.015, 0.015, 6).box(-0.27, 0.23, S(2.44), 0.3, 0.05, 0.04).cyl([0.27, 0.2, S(2.1)], [0.27, 0.22, S(2.42)], 0.015, 0.015, 6).box(0.27, 0.23, S(2.44), 0.3, 0.05, 0.04);
  // --- prop
  b.bone('prop').flat('#d9dadb', 0.18, 0.55).lathe([0, 0, S(0)], [0, 0, 1], [[0, 0], [0.03, 0.055], [0.1, 0.105], [0.2, 0.145], [0.31, 0.16]], 18); 
  for (const m of [1, -1]) { b.bone('blade'); const st = (r, w, tw) => { const dx = cos(tw) * w * m, dz = sin(tw) * w; return [[-dx, m * r, S(0.2) - dz], [-dx * 0.2, m * r, S(0.2) - dz * 0.2 - 0.012], [dx, m * r, S(0.2) + dz]]; }, R = [[0.1, 0.05, 1.0], [0.3, 0.075, 0.75], [0.6, 0.075, 0.45], [0.84, 0.06, 0.32], [0.95, 0.03, 0.28]].map((x) => st(...x)); for (const o of [1, -1]) { b.flat('#2a2c2e', 0.45).grid(R.slice(0, 4), { orient: o }); b.flat('#dddddd', 0.45).grid(R.slice(3), { orient: o }); } } b.bone(0);
  b.mirror(() => {
    b.paint('tb', 0.24); const n = lo ? 7 : 11; b.wing({ ...CW1, v1: 0.71, nu: 2, nv: n, caps: false }).wing({ ...CW1, u0: 0, u1: 0.24, v0: 0.71, nu: 1, nv: 3 }).wing({ ...CW2, u1: 0.952, v1: 0.76, nu: 3, nv: n }).wing({ ...CW2, u0: 0.955, nu: 1, nv: n, tip: 1.5 });
    b.bone('flapR').wing({ ...CW1, u0: 0.245, u1: 0.995, v0: 0.715, nu: 2, nv: 4 }); b.bone('ailR').wing({ ...CW2, u0: 0.01, u1: 0.95, v0: 0.77, nu: 2, nv: 4 }); b.bone(0);
    b.paint('tb', 0.24).wing({ ...CH, v1: 0.59, nu: 2, nv: 6, tip: 0.8 }); b.bone('elvR').wing({ ...CH, v0: 0.6, nu: 2, nv: 3 }).bone(0);
    b.flat(C_WHITE, 0.26).wing({ le0: [0.5, -0.46, S(2.86)], le1: [2.55, 1.05, S(2.72)], c0: 0.13, c1: 0.13, t0: 0.32, t1: 0.32, n: [-0.59, 0.8, 0], nu: 1, nv: 6 }).lathe([2.53, 1.03, S(2.62)], [0, 0, 1], [[0, 0], [0.1, 0.05], [0.24, 0.05], [0.42, 0]], 8);
    b.flat(C_WHITE, 0.3).wing({ le0: [0.42, -0.58, S(3.28)], le1: [1.2, -1.05, S(3.38)], c0: 0.17, c1: 0.11, t0: 0.22, t1: 0.22, n: [0.52, 0.85, 0], nu: 2, nv: 5 }); b.wheel(1.28, -1.09, S(3.42), 0.21, 0.15, 16); // spring leg, wheel, pant
    b.paint('w', 0.24); b.flat(C_WHITE, 0.24).grid([[2.93, 0.01, 0], [2.98, 0.06, 0.055], [3.12, 0.1, 0.115], [3.35, 0.115, 0.15], [3.6, 0.1, 0.13], [3.85, 0.055, 0.07], [4.08, 0.01, 0.01]].map(([s, w, h]) => range(0, TAU, 14).map((a) => [1.28 + cos(a) * w, max(-1.04 + (s - 3.4) * 0.06 + sin(a) * h * 1.25, -1.17), S(s)])), { closed: true, orient: 1 });
    b.flat(C_RED, 0.3).grid([3.02, 3.2, 3.4, 3.6, 3.8].map((s) => { const f = spline([[2.98, 0.062], [3.12, 0.102], [3.35, 0.118], [3.6, 0.102], [3.85, 0.057]])(s, 1); return [[1.28 + f + 0.003, -1.0, S(s)], [1.28 + f + 0.003, -1.05, S(s)]]; }), { orient: 1 });
    b.flat('#b8bab8', 0.5).cyl([0.4, 1.17, S(2.5)], [0.4, 1.19, S(3.3)], 0.0, 0.0, 3, false);
  });
  b.paint('s', 0.24).wing({ ...CF, v1: 0.61, nu: 4, nv: 7, tip: 0.8 }).wing({ le0: [0, 0.42, S(5.2)], le1: [0, 0.72, S(6.85)], c0: 1.9, c1: 0.4, t0: 0.03, t1: 0.05, n: [1, 0, 0], nu: 2, nv: 4 }); b.bone('rud').wing({ ...CF, u0: 0.02, v0: 0.62, nu: 3, nv: 3 }).bone(0);
  b.bone('nose').flat('#cfd2d2', 0.35, 0.5).cyl([0, -0.5, S(1.18)], [0, -1.0, S(1.06)], 0.04, 0.035, 10); b.wheel(0, -1.11, S(1.05), 0.19, 0.13, 16); b.flat(C_WHITE, 0.24).grid([[0.62, 0.01, 0], [0.67, 0.055, 0.05], [0.8, 0.09, 0.11], [1.02, 0.1, 0.14], [1.25, 0.085, 0.12], [1.48, 0.045, 0.06], [1.68, 0.01, 0.01]].map(([s, w, h]) => range(0, TAU, 14).map((a) => [cos(a) * w, max(-1.05 + (s - 1) * 0.06 + sin(a) * h * 1.25, -1.18), S(s)])), { closed: true, orient: 1 }); b.bone(0);
  b.flat('#c8cac8', 0.4).cyl([0.33, 0.95, S(3.1)], [0.33, 1.6, S(3.45)], 0.006, 0.004, 5, false).cyl([-0.33, 0.95, S(3.1)], [-0.33, 1.6, S(3.45)], 0.006, 0.004, 5, false); b.flat('#d23a2a', 0.2).ellipsoid(0, 1.6, S(7.95), 0.035, 0.05, 0.05, 8, 5);
  // --- registration
  const d = new Builder(null, CPARTS); d.flat('#ffffff', 0.3); const RG = rc(6, 10, 500, 110);
  for (const sd of [1, -1]) b.decal(d, RG, [sd * 0.5, 0.29, S(5.5)], [0, 0, -sd], [0, 1, 0], 1.25, 0.24, { nx: 8, ny: 2, reach: 1, off: 0.006 }); b.decal(d, RG, [-3.6, 1.0, S(2.95)], [1, 0, 0], [0, 0, 1], 2.3, 0.5, { nx: 8, ny: 4, reach: 0.9, off: 0.006 }); b.decal(d, RG, [3.6, 1.4, S(2.95)], [1, 0, 0], [0, 0, -1], 2.3, 0.5, { nx: 8, ny: 4, reach: 0.9, off: 0.006 }); for (const sd of [1, -1]) b.decal(d, rc(6, 140, 130, 65), [sd * 0.1, 1.12, S(7.65)], [0, 0, -sd], [0, 1, 0], 0.3, 0.15, { nx: 2, ny: 2, reach: 0.5, off: 0.006 });
  b.bakeAO((n) => n === 'prop' || n === 'blade', 0.14);
  const dt = decalTexture(lo ? 256 : 512, (g) => { g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = C_NAVY; g.font = '700 112px Arial,sans-serif'; g.fillText('C-GVYR', 256, 68, 490); g.fillStyle = C_RED; g.fillRect(8, 142, 32, 62); g.fillRect(102, 142, 32, 62); g.fillStyle = '#f2f2ee'; g.fillRect(40, 142, 62, 62); leaf(g, 71, 173, 26, C_RED); });
  return { parts: CPARTS, geo: b.geometry(), mat: paintMaterial(A.textures(8)), decGeo: d.geometry(), decMat: decalMaterial(dt), glassGeo: gl.geometry(), glassMat: glassMaterial({ color: '#0e1416', opacity: 0.16, edge: 0.55 }) };
}
/** Cessna 172, C-GVYR. No weapons. */
export function createCessna(opts) {
  const q = Q(opts), sh = shared('cessna' + (q === 'low' ? 'l' : 'h'), () => buildCessna(q)), { g, rig, transparents } = assemble(sh, 6.5, 'Cessna 172'), S = (s) => s - CZ;
  const discs = makeDiscs([[0, 0, S(0.2), 0.95, 2, 1]], '#2a2c2e', '#e6e6e6'); g.add(discs.mesh);
  const lights = makeLights([[5.6, 1.2, S(2.9), '#19ff6a', 0.45], [-5.6, 1.2, S(2.9), '#ff1c14', 0.45], [5.6, 1.22, S(3.1), '#ffffff', 0.9], [-5.6, 1.22, S(3.1), '#ffffff', 0.9], [0, 1.62, S(7.95), '#ff2014', 1.1], [0, -0.19, S(0.27), '#fff3da', 0.7]]); g.add(lights.mesh); transparents.push(discs.mesh, lights.mesh);
  const st = newState(), api = { object: g, transparents, pit: 1, gearHeight: GEAR_HEIGHT.cessna, update(dt, p, env) {
    p = p || EMPTY; dt = min(dt || 0, 0.1); st.t += dt; const s = p.surf || st.zero, k = 12, rpm = p.rpm === undefined ? 0.8 : num(p.rpm);
    st.ail = damp(st.ail, num(s.ail), k, dt); st.ele = damp(st.ele, num(s.ele), k, dt); st.rud = damp(st.rud, num(s.rud), k, dt); st.flaps = damp(st.flaps, num(p.flaps), 2, dt); st.prop = (st.prop + dt * rpm * 260) % (TAU * 100);
    const bl = 1 - smooth(0.12, 0.3, rpm); rig.set('prop', st.prop); { const k = max(bl, 0.001); rig.set('blade', st.prop, k, k, k); } st.disc = 1 - bl;
    rig.set('ailR', -st.ail * 0.4); rig.set('ailL', st.ail * 0.4); rig.set('elvR', -st.ele * 0.42); rig.set('elvL', -st.ele * 0.42); rig.set('rud', st.rud * 0.42); rig.set('pit', 0, api.pit); rig.set('nose', num(p.onGround) || p.onGround === true ? -st.rud * 0.3 : 0); const f = st.flaps; rig.set('flapR', f * 0.6, 1, 1, 1, 0, -f * 0.05, f * 0.12); rig.set('flapL', f * 0.6, 1, 1, 1, 0, -f * 0.05, f * 0.12); rig.flush();
    discs.set(st.disc, st.prop * 0.13, env); const I = lights.I, b2 = st.t % 1.3; I[0] = I[1] = 3; I[2] = I[3] = b2 < 0.05 || (b2 > 0.14 && b2 < 0.19) ? 14 : 0; I[4] = (st.t + 0.5) % 1.1 < 0.12 ? 9 : 0; I[5] = 5; lights.flush(env);
  }, dispose() { discs.dispose(); lights.dispose(); rig.dispose(); sh.release(); g.removeFromParent(); } };
  api.update(0, null, null); return api;
}

// ================================================================================================ MISSILE
/** Free-flying missile. update(dt, missile) reads `burning`; nose = -Z. */
export function createMissile(opts) {
  const q = Q(opts), sh = shared('missile', () => { const parts = makeParts({}), b = new Builder(null, parts); addMissile(b, 0, 0, 0, 3.0, 0.075, { seg: 12, body: '#cfd3d4' }); return { parts, geo: b.geometry(), mat: paintMaterial(null) }; });
  const { g, rig } = assemble(sh, 2.2, 'missile'), plume = makePlume([[0, 0, 1.52]], 0.17, { steps: q === 'low' ? 6 : 10, len: 3.4, glowDepth: 0, core: '#fff0d0', mid: '#ffae52', edge: '#ff6a20', gain: 9 }); g.add(plume.mesh); let burn = 1;
  return { object: g, plume: plume.mesh, transparents: [plume.mesh], update(dt, m, env) { burn = damp(burn, m && m.burning === false ? 0 : 1, 9, min(dt || 0, 0.1)); plume.set(dt || 0, burn, burn, 1, env); }, dispose() { plume.dispose(); rig.dispose(); sh.release(); g.removeFromParent(); } };
}

/** Modelling kit shared with cockpit.js (same author). */
export const kit = { Builder, Rig, Atlas, spline, sect, range, clamp, lerp, smooth, damp, num, makeParts, paintMaterial, glassMaterial, skinned, noiseCanvas, mkCanvas, leaf, srgb, wingPt, emScale, sub, lines, streak, prng, rc, decalTexture, decalMaterial, addPilot, addMissile, makePlume, makeLights, shared, assemble, fighterAnim, newState, Q };

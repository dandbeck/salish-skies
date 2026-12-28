// The sea floor: real depths (tools/bake_6_sea.py) plus invented rock at the scale you swim past. No rendering, no DOM.
// Everything below is a pure function of place, so what you see and what you bump into always agree.
const HALF = 81920, TILE = 10240, N = 257, CELL = 40, { floor, abs, min, max, sqrt, sin, cos, hypot, PI } = Math;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* ---------- noise ---------- */
const T = new Float32Array(65536); { let s = 77; for (let i = 0; i < 65536; i++) { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; T[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296; } }
/** Smooth noise 0..1, one bump per unit. */
export function vn(x, y) {
  const i = floor(x), j = floor(y); let u = x - i, v = y - j; u = u * u * u * (u * (u * 6 - 15) + 10); v = v * v * v * (v * (v * 6 - 15) + 10);
  const a = i & 255, b = (i + 1) & 255, c = (j & 255) << 8, d = ((j + 1) & 255) << 8, p = T[a | c], q = T[a | d]; const t = p + (T[b | c] - p) * u; return t + (q + (T[b | d] - q) * u - t) * v;
}
export const rnd = (i, j, k = 0) => T[((i * 73 + j * 9277 + k * 28657 + 12289) & 65535)];
const GX = new Float32Array(65536), GY = new Float32Array(65536); for (let i = 0; i < 65536; i++) { const a = T[(i * 40503 + 7919) & 65535] * 2 * PI; GX[i] = cos(a); GY[i] = sin(a); }
/** Gradient noise, about -1..1. Its ridges wander freely, where value noise would trace the grid. */
export function gn(x, y) {
  const i = floor(x), j = floor(y), u = x - i, v = y - j, a = i & 255, b = (i + 1) & 255, c = (j & 255) << 8, d = ((j + 1) & 255) << 8, s = u * u * u * (u * (u * 6 - 15) + 10), t = v * v * v * (v * (v * 6 - 15) + 10);
  const p = GX[a | c] * u + GY[a | c] * v, q = GX[b | c] * (u - 1) + GY[b | c] * v, r = GX[a | d] * u + GY[a | d] * (v - 1), w = GX[b | d] * (u - 1) + GY[b | d] * (v - 1), m = p + (q - p) * s; return (m + (r + (w - r) * s - m) * t) * 1.5;
}
/** Sharp crests, 0..1, turned off the axes. */
const ridge = (x, y) => { const r = 1 - min(1, abs(gn(x * 0.8 - y * 0.6, x * 0.6 + y * 0.8)) * 1.7); return r * r; };

export function decodeSea(u) {                             // same planar delta code as the land heights
  const m = N * N, v = new Uint16Array(m); for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) { const z = u[i] | u[i + m] << 8; let d = (z >>> 1) ^ -(z & 1); if (y && x) d += v[i - 1] + v[i - N] - v[i - N - 1]; else if (x) d += v[i - 1]; else if (y) d += v[i - N]; v[i] = d; } return v;
}

export class Seabed {
  /** world: heightAt, isWater. load(path) -> Promise<Uint8Array> of the unzipped tile, or null where there is none. */
  constructor(world, load) { this.world = world; this.load = load; this.tiles = new Map(); this.rocks = new Map(); this.arches = new Map(); this.rev = 0; }
  /** Ask for the tiles within r metres. True once they are all there. */
  ensure(x, z, r = 1500) {
    let ok = true; const i0 = floor((x - r + HALF) / TILE), i1 = floor((x + r + HALF) / TILE), j0 = floor((z - r + HALF) / TILE), j1 = floor((z + r + HALF) / TILE);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (i < 0 || j < 0 || i > 15 || j > 15) continue; const k = i * 16 + j; let t = this.tiles.get(k); if (t) { if (!t.v) ok = ok && t.none; continue; }
      t = { v: null, none: false }; this.tiles.set(k, t); ok = false;
      Promise.resolve(this.load(`sea/${i}_${j}.bin`)).then((u) => { if (u) t.v = decodeSea(u); else t.none = true; }).catch(() => { this.tiles.delete(k); }).finally(() => { this.rocks.clear(); this.arches.clear(); this.rev++; });
    }
    return ok;
  }
  _d(i, j) { // depth at a grid point, metres
    const a = i >> 8, b = j >> 8; if (a < 0 || b < 0 || a > 15 || b > 15) return 60; const t = this.tiles.get(a * 16 + b); return t ? (t.v ? t.v[(j & 255) * N + (i & 255)] * 0.25 : t.none ? 0 : 30) : 30;
  }
  /** Surveyed depth (positive down), smoothed with a cubic B-spline: no creases between the 40 m samples. */
  depth(x, z) {
    const u = (x + HALF) / CELL, v = (z + HALF) / CELL, i = floor(u), j = floor(v), a = u - i, b = v - j; let s = 0;
    const a2 = a * a, a3 = a2 * a, b2 = b * b, b3 = b2 * b, X0 = 1 - 3 * a + 3 * a2 - a3, X1 = 4 - 6 * a2 + 3 * a3, X2 = 1 + 3 * a + 3 * a2 - 3 * a3;
    for (let q = -1; q < 3; q++) { const w = q < 0 ? 1 - 3 * b + 3 * b2 - b3 : q < 1 ? 4 - 6 * b2 + 3 * b3 : q < 2 ? 1 + 3 * b + 3 * b2 - 3 * b3 : b3; s += w * (this._d(i - 1, j + q) * X0 + this._d(i, j + q) * X1 + this._d(i + 1, j + q) * X2 + this._d(i + 2, j + q) * a3); }
    return s / 36;
  }
  /** Height of the sea floor (negative), or of the land where there is land. */
  bedAt(x, z) {
    const g = this.world.heightAt(x, z); if (g >= 0.6) return g;
    const wx = (vn(x / 61, z / 61) - 0.5) * 26, wz = (vn(x / 61 + 40, z / 61 + 9) - 0.5) * 26, d = this.depth(x + wx, z + wz); if (d <= 0.3) return -d;
    const s = smooth(2, 26, d), rough = vn(x / 730 + 5, z / 730), X = x + wx * 1.5, Z = z + wz * 1.5; let y = -d;
    if (d > 26) {                                          // side canyons: winding, flat-floored, with ledges in the walls
      const k = smooth(26, 62, d) * smooth(0.34, 0.5, vn(x / 2600 + 3, z / 2600 + 8)); if (k > 0) { let c = 1 - abs(gn((X * 0.86 - Z * 0.5) / 640 + 11, (X * 0.5 + Z * 0.86) / 640)) * 5.2; if (c > 0) { c = min(1, c * 1.25); const t = c * 4, f = floor(t); c = (f + smooth(0.45, 1, t - f)) / 4 * 0.72 + c * 0.28; y -= c * k * (24 + 26 * rough); } }
      const cx = floor(x / 460), cz = floor(z / 460);      // pinnacles: towers that climb out of the deep into the light
      if (d > 62) for (let q = 0; q < 4; q++) { const i = cx + (q & 1 ? 1 : 0) - (x / 460 - cx < 0.5 ? 1 : 0), j = cz + (q >> 1) - (z / 460 - cz < 0.5 ? 1 : 0); if (rnd(i, j, 1) > 0.42) continue; const px = (i + 0.3 + 0.4 * rnd(i, j, 2)) * 460, pz = (j + 0.3 + 0.4 * rnd(i, j, 3)) * 460, w = 24 + 34 * rnd(i, j, 4), r = hypot(X - px, Z - pz) / w; if (r > 3) continue; const top = d - 16 - 50 * rnd(i, j, 5); if (top < 20) continue; y += min(top, 190) * (1 - smooth(0.25, 1.9, r)) ** 1.5; }
    }
    y += s * ((ridge(X / 210, Z / 210) - 0.35) * (5 + 13 * rough) + (ridge(X / 83 + 3, Z / 83) - 0.35) * (1.5 + 6 * rough) + (vn(x / 27, z / 27) - 0.5) * 2.6 + (vn(x / 9.5 + 7, z / 9.5) - 0.5) * 0.8);
    return min(y, -min(d * 0.8, 4.5));
  }
  /** 0..1: how much coral grows here. Patchy, and only where there is light. */
  reef(x, z, y) { return smooth(0.40, 0.60, vn(x / 150 + 21, z / 150) * 0.7 + vn(x / 38, z / 38 + 5) * 0.3) * (1 - smooth(42, 78, -y)) * smooth(3, 9, -y); }

  /** Boulders of one 40 m square: [{x, y, z, r, sy, yaw, seed}]. y is the centre. */
  rocksIn(i, j) {
    const k = (i + 5000) * 10000 + j + 5000; let l = this.rocks.get(k); if (l) return l; l = []; const n = floor(rnd(i, j, 11) ** 2 * 7 * (0.4 + vn(i / 9, j / 9) * 1.2));
    for (let q = 0; q < n; q++) { const x = (i + rnd(i, j, 20 + q)) * CELL, z = (j + rnd(i, j, 40 + q)) * CELL, y = this.bedAt(x, z); if (y > -7) continue; const r = min(1 + 7.5 * rnd(i, j, 60 + q) ** 3.2, -y * 0.22), sy = 0.6 + 0.5 * rnd(i, j, 80 + q); l.push({ x, y: y + r * sy * 0.25, z, r, sy, yaw: rnd(i, j, 100 + q) * 6.28, seed: rnd(i, j, 120 + q) }); }
    if (this.rocks.size > 1400) this.rocks.clear(); this.rocks.set(k, l); return l;
  }
  /** A stone arch to swim through, at most one per 230 m square: {x, y, z, yaw, R, t}. */
  archIn(i, j) {
    const k = (i + 1000) * 3000 + j + 1000; if (this.arches.has(k)) return this.arches.get(k); let a = null;
    if (rnd(i, j, 200) < 0.62) {
      let bs = 9; for (let q = 0; q < 6; q++) {             // of six places, the flattest
        const x = (i + 0.15 + 0.7 * rnd(i, j, 201 + q)) * 230, z = (j + 0.15 + 0.7 * rnd(i, j, 211 + q)) * 230, yaw = rnd(i, j, 221) * PI, R = 11 + 8 * rnd(i, j, 222), c = cos(yaw) * R, s = sin(yaw) * R, y = this.bedAt(x, z), y1 = this.bedAt(x + c, z - s), y2 = this.bedAt(x - c, z + s), w = max(abs(y1 - y), abs(y2 - y)) / R;
        if (y > -30 || w > bs || w > 0.3) continue; const qx = sin(yaw) * 9, qz = cos(yaw) * 9; if (max(this.bedAt(x + qx, z + qz), this.bedAt(x - qx, z - qz)) > y + R * 0.25) continue;   // a clear way through
        let blocked = false; for (let e = -1; e < 2; e++) for (let f = -1; f < 2; f++) for (const k of this.rocksIn(floor(x / CELL) + e, floor(z / CELL) + f)) if (k.r > 1.8 && hypot(k.x - x, k.z - z) < R * 0.6 + k.r) blocked = true; if (blocked) continue; bs = w; a = { x, y: min(y, y1, y2) - 1.5, z, yaw, R, t: R * 0.22, seed: rnd(i, j, 224) };
      }
    }
    if (this.arches.size > 500) this.arches.clear(); this.arches.set(k, a); return a;
  }
  /** Keep a ball of radius r out of floor, boulders and arches. Moves p; returns the push direction, or null when clear. */
  push(p, r, out) {
    let hit = false; const y = this.bedAt(p.x, p.z) + r; out.x = out.y = out.z = 0;
    if (p.y < y) { const e = 2, nx = this.bedAt(p.x - e, p.z) - this.bedAt(p.x + e, p.z), nz = this.bedAt(p.x, p.z - e) - this.bedAt(p.x, p.z + e), l = 1 / hypot(nx, 2 * e, nz), dy = y - p.y; const m = min(dy * 2 * e * l, 6); p.x += nx * l * m; p.z += nz * l * m; p.y += max(2 * e * l * m, dy * 0.35); out.x = nx * l; out.y = 2 * e * l; out.z = nz * l; hit = true; }
    const i = floor(p.x / CELL), j = floor(p.z / CELL);
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const k of this.rocksIn(i + a, j + b)) { if (k.r < 1.8) continue; const R = k.r * 0.86 + r, dx = p.x - k.x, dy = (p.y - k.y) / k.sy, dz = p.z - k.z, d = dx * dx + dy * dy + dz * dz; if (d >= R * R || d < 1e-4) continue; const l = sqrt(d), m = (R - l) / l; p.x += dx * m; p.y += dy * m * k.sy; p.z += dz * m; out.x = dx / l; out.y = dy / l; out.z = dz / l; hit = true; }
    const I = floor(p.x / 230), J = floor(p.z / 230);
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const k = this.archIn(I + a, J + b); if (!k) continue; const c = cos(k.yaw), s = sin(k.yaw), dx = p.x - k.x, dz = p.z - k.z, u = dx * c - dz * s, w = dx * s + dz * c, h = p.y - k.y, l = hypot(u, h) || 1, e = l - k.R, d = hypot(e, w), R = k.t + r * 0.8; if (h < -2 || d >= R || d < 1e-3) continue; const m = (R - d) / d, U = u / l * e, H = h / l * e; p.x += (U * c + w * s) * m; p.y += H * m; p.z += (-U * s + w * c) * m; out.x = (U * c + w * s) / d; out.y = H / d; out.z = (-U * s + w * c) / d; hit = true; }
    return hit ? out : null;
  }
}

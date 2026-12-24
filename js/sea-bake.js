// Tileable wind-sea patch: a random directional spectrum with thousands of waves, summed with an inverse FFT.
// Long waves follow the wind, short ripples run every way, as at sea. (Adding up a few dozen straight wave trains instead looks like woven cloth.)
function fft(re, im, n, stride, off, cos, sin) {                                   // in-place radix 2, inverse sign, unscaled
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const a = off + i * stride, c = off + j * stride; let t = re[a]; re[a] = re[c]; re[c] = t; t = im[a]; im[a] = im[c]; im[c] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, st = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) {
      const wr = cos[k * st], wi = sin[k * st], a = off + (i + k) * stride, b = a + h * stride, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
function fft2(re, im, n) {
  const c = new Float64Array(n / 2), s = new Float64Array(n / 2); for (let i = 0; i < n / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / n); s[i] = Math.sin(2 * Math.PI * i / n); }
  for (let y = 0; y < n; y++) fft(re, im, n, 1, y * n, c, s); for (let x = 0; x < n; x++) fft(re, im, n, n, x, c, s);
}
/** Returns {gx, gy, h}: slopes per tile unit (rms 10.2) and height (zero mean), n x n, wind along +x. */
export function bakeSea(n = 512) {
  let seed = 20261224; const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const N = n * n, gr = new Float32Array(N), gi = new Float32Array(N), hr = new Float32Array(N), hi = new Float32Array(N), K = Math.min(72, n / 5) | 0;
  for (let y = -K; y <= K; y++) for (let x = 1; x <= K; x++) {
    const k = Math.hypot(x, y); if (k < 2.4 || k > K) continue; const u = x / k, a = Math.pow(k, -2.4) * Math.pow(u, 1.5 * Math.exp((2.4 - k) / 7)) * (1 - Math.pow(k / K, 6)) * Math.sqrt(-Math.log(1 - rnd() * 0.9999)), p = rnd() * 2 * Math.PI, r = a * Math.cos(p), i = a * Math.sin(p);
    // spectra for h (real field) and for gx + i gy (two real fields in one transform); every mode is written with its mirror
    const A = ((y + n) % n) * n + x, B = ((n - y) % n) * n + (n - x), w = 2 * Math.PI; hr[A] += r; hi[A] += i; hr[B] += r; hi[B] -= i;
    const dr = -i * w, di = r * w; gr[A] += dr * x - di * y; gi[A] += di * x + dr * y; gr[B] += dr * x + di * y; gi[B] += -di * x + dr * y;
  }
  fft2(gr, gi, n); fft2(hr, hi, n); let s = 0; for (let i = 0; i < N; i++) s += gr[i] * gr[i] + gi[i] * gi[i]; const g = 10.2 / Math.sqrt(s / N);
  for (let i = 0; i < N; i++) { gr[i] *= g; gi[i] *= g; hr[i] *= g; } return { gx: gr, gy: gi, h: hr };
}

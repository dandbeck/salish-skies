// The sounds of a space battle, baked once into sample buffers. Pure arithmetic, no WebAudio, so node can check them.
//
// The film sound is a hammer on a long steel cable: in stiff wire high notes travel faster than low ones, so one knock arrives as a
// chirp that falls as 1 / t^2, and again, more stretched, each time it comes back from the far end. That is the middle of this one.
// Under it a kick with real bass, on top a crack of a few thousandths of a second, behind it a large empty hall.
const { sin, cos, exp, tanh, max, min, abs, PI } = Math, TAU = PI * 2;
const noise = (s) => () => ((s = (s * 16807) % 2147483647) / 1073741823.5) - 1;
const lowpass = (sr) => { let a = 0, b = 0; return (x, f) => { const k = 1 - exp(-TAU * min(f, sr * 0.45) / sr); a += (x - a) * k; b += (a - b) * k; return b; }; };

/** Comb and all-pass reverb, a little different left and right. */
function hall(x, sr, secs, shift) {
  const n = x.length, y = new Float32Array(n);
  for (const ms of [29.7, 37.1, 41.1, 43.7, 53.3]) { const d = Math.round((ms + shift) * sr / 1000), g = 10 ** (-3 * (ms / 1000) / secs), b = new Float32Array(d); let i = 0, lp = 0; for (let k = 0; k < n; k++) { const o = b[i]; lp += (o - lp) * 0.55; b[i] = x[k] + lp * g; y[k] += o * 0.2; if (++i === d) i = 0; } }
  for (const ms of [5, 1.7]) { const d = Math.round((ms + shift * 0.1) * sr / 1000), b = new Float32Array(d); let i = 0; for (let k = 0; k < n; k++) { const o = b[i], v = y[k] + o * 0.6; b[i] = v; y[k] = o - v * 0.6; if (++i === d) i = 0; } }
  return y;
}
/** Mix dry left and right with the hall, soften the peaks, fade the end. */
function finish(L, R, send, sr, wet, secs, peak = 0.95) {
  const n = L.length, a = hall(send, sr, secs, 0), b = hall(send, sr, secs, 1.3); let m = 1e-6, e = Math.round(sr * 0.05);
  for (let i = 0; i < n; i++) { L[i] += a[i] * wet; R[i] += b[i] * wet; m = max(m, abs(L[i]), abs(R[i])); }
  for (let i = 0; i < n; i++) { const f = min(1, (n - 1 - i) / e) * peak; L[i] = tanh(L[i] / m * 1.25) / tanh(1.25) * f; R[i] = tanh(R[i] / m * 1.25) / tanh(1.25) * f; } return [L, R];
}
/** One blaster shot. v picks a variant, so that rapid fire does not sound like a machine. */
export function blaster(sr, v = 0) {
  const n = Math.round(sr * 1.0), L = new Float32Array(n), R = new Float32Array(n), send = new Float32Array(n), k = [1, 0.95, 1.045, 0.9][v % 4], w = noise(4201 + v * 77), hp = lowpass(sr), gl = lowpass(sr);
  const wire = [[0, 5200, 0.034, 1, 0, 0.15], [0.041, 4300, 0.050, 0.42, -0.6, 0.13], [0.083, 3500, 0.068, 0.22, 0.6, 0.12], [0.128, 2900, 0.088, 0.11, -0.4, 0.12]].map((a) => ({ a, ph: 0 }));      // delay, first note, stretch, loudness, pan, decay
  let p2 = 0, ps = 0, pg = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr; let l = 0, r = 0, s = 0;
    for (const q of wire) {
      const [d, f0, st, g, pan, dec] = q.a, u = t - d; if (u < 0) continue; const f = max(46, f0 * k * (st / (u + st)) ** 2); q.ph += TAU * f / sr; const e = min(1, u / 0.0012) * exp(-u / dec) * g;
      let x = sin(q.ph + 0.9 * sin(q.ph * 0.5)) + 0.6 * sin(2 * q.ph + 0.6) + 0.35 * sin(3 * q.ph) + 0.2 * sin(5 * q.ph); x = tanh(x * 1.9) * e; if (!d) { p2 += TAU * f * 1.507 / sr; x += 0.3 * sin(p2) * e * exp(-u / 0.06); }        // a sour fifth in the attack gives the metal
      l += x * (1 - pan) * 0.5; r += x * (1 + pan) * 0.5; s += x;
    }
    const nz = w(), hi = nz - hp(nz, 3800), crack = hi * exp(-t / 0.0045) * 1.7 + hi * exp(-t / 0.07) * 0.30;                                            // crack and sizzle
    const fs = 41 + 135 * exp(-t / 0.036); ps += TAU * fs / sr; const kick = tanh(1.9 * sin(ps)) * min(1, t / 0.002) * exp(-t / 0.085) * 0.62;                 // kick
    const fg = 62 + 330 * exp(-t / 0.05); pg = (pg + fg / sr) % 1; const growl = gl(pg * 2 - 1, 260 + 2600 * exp(-t / 0.04)) * min(1, t / 0.003) * exp(-t / 0.075) * 0.34;  // growl between the two
    L[i] = l * 1.15 + crack + kick + growl; R[i] = r * 1.15 + crack * 0.85 + kick + growl; send[i] = s * 0.5 + crack * 0.6 + growl * 0.3;
  }
  return finish(L, R, send, sr, 0.4, 0.75);
}
/** A bolt landing: a hot spit of noise and a tick on hollow metal. Light and short, with no bass, so that it cannot be taken for an explosion. */
export function strike(sr, v = 0) {
  const n = Math.round(sr * 0.55), L = new Float32Array(n), R = new Float32Array(n), send = new Float32Array(n), w = noise(911 + v * 53), lp = lowpass(sr), k = [1, 0.88, 1.14][v % 3], M = [[317, 0.07], [523, 0.055], [871, 0.04], [1433, 0.028], [2210, 0.02]]; let ps = 0, pc = 0;
  for (let i = 0; i < n; i++) { const t = i / sr, nz = lp(w(), 700 + 9000 * exp(-t / 0.03)) * exp(-t / 0.05) * 2.2, fz = (Math.random() < 90 * exp(-t / 0.12) / sr ? 1 : 0) * w() * 1.6; ps += TAU * (48 + 110 * exp(-t / 0.03)) / sr; pc += TAU * (140 + 2400 * (0.03 / (t + 0.03)) ** 2) * k / sr; let m = 0; for (const [f, d] of M) m += sin(TAU * f * k * t) * exp(-t / d); const x = nz + fz + m * 0.16 + sin(ps) * exp(-t / 0.03) * 0.12 + sin(pc) * exp(-t / 0.06) * 0.35; L[i] = x; R[i] = x * 0.92; send[i] = x * 0.5; }
  return finish(L, R, send, sr, 0.18, 0.35);
}
/** Something blows up: crack, a wall of noise closing down to a rumble, a very low push, bits rattling off. */
export function blast(sr, v = 0) {
  const n = Math.round(sr * 2.8), L = new Float32Array(n), R = new Float32Array(n), send = new Float32Array(n), a = noise(31 + v * 7), b = noise(67 + v * 11), la = lowpass(sr), lb = lowpass(sr), ra = lowpass(sr), hp = lowpass(sr); let ps = 0, br = 0, cl = 0, cr = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, na = a(), nb = b(), f = 90 + 7500 * exp(-t / 0.13), e = min(1, t / 0.003) * (exp(-t / 0.22) + 0.35 * exp(-t / 0.75)); ps += TAU * (24 + 62 * exp(-t / 0.12)) / sr; br = br * 0.996 + na * 0.05;
    const push = tanh(1.8 * sin(ps)) * min(1, t / 0.006) * exp(-t / 0.42) * 1.15, crack = (na - hp(na, 3000)) * exp(-t / 0.008) * 1.2, rum = ra(br, 130) * exp(-t / 0.9) * 2.4, p = 60 * exp(-t / 0.5) * min(1, t / 0.08) / sr; if (Math.random() < p) cl = 0.7; if (Math.random() < p) cr = 0.7; cl *= 0.992; cr *= 0.992;
    L[i] = la(na, f) * e * 3 + push + crack + rum + cl * nb * 0.5; R[i] = lb(nb, f) * e * 3 + push + crack * 0.9 + rum + cr * na * 0.5; send[i] = (L[i] + R[i]) * 0.22;
  }
  return finish(L, R, send, sr, 0.45, 1.6);
}

// Pooled effects: one sorted, premultiplied-alpha instanced billboard system (smoke, fire, spray, glows), one ribbon
// mesh (wingtip vapour, contrails) and one tracer mesh. Three draw calls. Everything is written camera-relative each
// frame (the anchor IS the camera), and depth-tests itself against the opaque depth texture.
import * as THREE from 'three';
import { MOUNTS } from './aircraft.js';
import { LASER as BOLT, KINDS } from './sim-orbital.js';

const { min, max, sin, cos, sqrt, PI, random, exp } = Math, TAU = PI * 2, STRIDE = 16;
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x), lerp = (a, b, t) => a + (b - a) * t, rnd = (a = 1, b = -a) => b + (a - b) * random();
const SMOKE = 0, GLOW = 4, SPARK = 5, CHUNK = 6;

/** 2x2 cauliflower puffs. R density, G/B normal xy, A flame detail. */
function smokeAtlas(size) {
  const T = size >> 1, out = new Uint8Array(size * size * 4), H = new Float32Array(T * T); let sd = 11; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const L = Float32Array.from({ length: 4096 }, r), vn = (x, y) => { const x0 = Math.floor(x), y0 = Math.floor(y), a = x - x0, b = y - y0, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b), g = (i, j) => L[(i & 63) + ((j & 63) << 6)]; return lerp(lerp(g(x0, y0), g(x0 + 1, y0), u), lerp(g(x0, y0 + 1), g(x0 + 1, y0 + 1), u), v); };
  const fb = (x, y) => vn(x, y) * 0.5 + vn(x * 2.1 + 7, y * 2.1) * 0.26 + vn(x * 4.3, y * 4.3 + 9) * 0.14 + vn(x * 8.7 + 3, y * 8.7) * 0.1;
  for (let t = 0; t < 4; t++) {
    const balls = Array.from({ length: 30 }, (_, i) => { const a = r() * TAU, d = i < 5 ? r() * 0.22 : 0.2 + r() * 0.4; return [cos(a) * d, sin(a) * d, i < 5 ? 0.42 : 0.13 + r() * 0.15, i < 5 ? 0 : (0.6 - d) * 0.5]; }), ox = t * 13.7;
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      let X = ((x + 0.5) / T) * 2 - 1, Y = ((y + 0.5) / T) * 2 - 1; const wx = fb(X * 2.4 + ox, Y * 2.4) - 0.5, wy = fb(X * 2.4 + ox + 31, Y * 2.4 + 17) - 0.5; X += wx * 0.3; Y += wy * 0.3; let h = 0;
      for (const b of balls) { const d2 = b[2] * b[2] - (X - b[0]) ** 2 - (Y - b[1]) ** 2; if (d2 > 0) { const q = sqrt(d2) + b[3]; h = max(h, q) + min(h, q) * 0.06; } }
      H[y * T + x] = h;
    }
    const X0 = (t & 1) * T, Y0 = (t >> 1) * T, h = (x, y) => H[clamp(y, 0, T - 1) * T + clamp(x, 0, T - 1)];
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const X = ((x + 0.5) / T) * 2 - 1, Y = ((y + 0.5) / T) * 2 - 1, R = sqrt(X * X + Y * Y), e = 2, k = (T / (2 * e)) * 0.32, s = (dx, dy) => (h(x + dx, y + dy) + h(x + dx * 2, y + dy) + h(x + dx, y + dy * 2)) / 3;
      let nx = -(s(e, 0) - s(-e, 0)) * k * 0.5 + X * 0.55, ny = -(s(0, e) - s(0, -e)) * k * 0.5 + Y * 0.55; const l = max(1, sqrt(nx * nx + ny * ny) * 1.05); nx /= l; ny /= l;
      const n = fb(X * 3.2 + ox, Y * 3.2 + 5), d = clamp(h(x, y) * 2.1) * clamp((1 - R) * 4.5) * (0.62 + n * 0.75), j = ((Y0 + y) * size + X0 + x) * 4;
      out[j] = clamp(d) * 255; out[j + 1] = nx * 127 + 128; out[j + 2] = ny * 127 + 128; out[j + 3] = clamp(fb(X * 2.6 + ox + 50, Y * 2.6) * 1.7 - 0.35) * 255;
    }
  }
  const tx = new THREE.DataTexture(out, size, size, THREE.RGBAFormat); tx.minFilter = THREE.LinearMipmapLinearFilter; tx.magFilter = THREE.LinearFilter; tx.generateMipmaps = true; tx.needsUpdate = true; return tx;
}

const DEPTH = `uniform highp sampler2D uDepth; uniform vec4 uNF; // near, far, w, h
float sceneZ(){ if ( uNF.y <= 0. ) return 1e9; float d = texture2D( uDepth, gl_FragCoord.xy / uNF.zw ).r; return d >= .9999999 ? 1e9 : uNF.x * uNF.y / max( uNF.y - d * ( uNF.y - uNF.x ), 1e-6 ); }
`;
const LIT = 'uniform vec3 uSun, uAmb, uSunV, uUpV; uniform float uEm;\n';
const P_VS = `precision highp float;
attribute vec4 a0, a1, a2, a3; uniform vec2 uPx;
varying vec2 vQ; varying vec3 vV; flat varying vec4 vC, vM, vB;
void main(){
  vec3 c = ( modelViewMatrix * vec4( a0.xyz, 1. ) ).xyz, ax = mat3( modelViewMatrix ) * a1.xyz; float z = max( -c.z, .01 ), s = a0.w, k = 1.;
  vec3 rd = c / max( length( c ), .001 ); ax -= rd * dot( ax, rd ); float L = length( ax.xy ); vec2 X, Y; float hx = s;
  if ( dot( a1.xyz, a1.xyz ) > 1e-6 && L > 1e-4 ) { X = ax.xy / L; hx = s + L; } else X = vec2( cos( a1.w ), sin( a1.w ) );
  Y = vec2( -X.y, X.x ); float px = z * uPx.x * 1.3; if ( a3.y > 3.5 && s < px ) { k = s / px; hx = max( hx, px ); s = px; }
  vec3 p = c + vec3( X * position.x * hx + Y * position.y * s, 0. );
  vQ = position.xy; vV = p; vC = a2; if ( a3.y > 3.5 && a3.y < 5.5 ) vC.rgb *= max( k, .12 ); vM = a3; vB = vec4( X, Y );
  gl_Position = projectionMatrix * vec4( p, 1. ); if ( z < .3 ) gl_Position = vec4( 2., 2., 2., 1. );
}`;
const P_FS = `precision highp float; precision highp int;
varying vec2 vQ; varying vec3 vV; flat varying vec4 vC, vM, vB; uniform sampler2D uTex;
${DEPTH}${LIT}
void main(){
  float z = -vV.z, dz = sceneZ() - z; if ( dz < 0. ) discard; float type = vM.y;
  if ( type > 3.5 ) {
    float r = length( vQ ); if ( r > 1. ) discard; float f = 1. - r;
    if ( type > 5.5 ) { float a = vC.a * step( abs( vQ.x ) + abs( vQ.y ) * 1.3, .8 ); gl_FragColor = vec4( vC.rgb / 3.14159 * ( uSun * .5 + uAmb ) * a, a ); return; }
    float g = type > 4.5 ? pow( f, 1.6 ) : pow( f, 5. ) * 1.6 + pow( f, 2.2 ) * .16; gl_FragColor = vec4( vC.rgb * g * vC.a * uEm * clamp( dz / .6, 0., 1. ), 0. ); return;
  }
  vec2 tile = vec2( mod( type, 2. ), floor( type / 2. ) ); vec4 t = texture2D( uTex, ( tile + vQ * .49 + .5 ) * .5 );
  float age = vM.w, d = clamp( ( t.r - age * age * .38 ) / mix( .42, .75, age ), 0., 1. );
  float a = d * vC.a * clamp( dz / vM.z, 0., 1. ) * clamp( ( z - .8 ) / 5., 0., 1. ); if ( a < .002 ) discard;
  vec2 n2 = t.gb * 2. - 1.; n2 = vB.xy * n2.x + vB.zw * n2.y; vec3 N = normalize( vec3( n2, sqrt( max( 1. - dot( n2, n2 ), .04 ) ) ) ), V = normalize( vV );
  float nl = dot( N, uSunV ) * .5 + .5, fw = max( dot( V, uSunV ), 0. ), lum = dot( vC.rgb, vec3( .333 ) ), sh = mix( nl * nl, nl, .35 ) * mix( 1., .72, d );
  vec3 col = vC.rgb / 3.14159 * ( uSun * ( sh * 1.25 + pow( fw, 7. ) * ( 1.1 - d ) * 2.2 * lum ) + uAmb * ( .68 + .42 * dot( N, uUpV ) ) );
  float h = vM.x; if ( h > .001 ) { float q = clamp( h * ( .42 + 1.05 * t.a ) + ( h - .5 ) * .35, 0., 1.25 ) * ( .55 + .6 * N.z );
    vec3 e = vec3( 1., .24, .035 ) * q * q * 7. + vec3( 1., .62, .22 ) * pow( max( q - .42, 0. ), 2. ) * 46.; col = col * ( 1. - min( q, .9 ) ) + e * uEm; }
  gl_FragColor = vec4( col * a, a );
}`;
const R_VS = `precision highp float; attribute vec3 aDir; attribute vec4 aW; uniform vec2 uPx; varying vec2 vU; varying float vA, vZ, vL;
void main(){ vec3 c = ( modelViewMatrix * vec4( position, 1. ) ).xyz, d = mat3( modelViewMatrix ) * aDir; vec3 s = cross( normalize( c ), d ); float l = length( s ); s = l > 1e-4 ? s / l : vec3( 1., 0., 0. );
  float w = aW.y, m = max( -c.z, .1 ) * uPx.x * .8, k = 1.; if ( w < m ) { k = w / m; w = m; } c += s * aW.x * w; vU = vec2( aW.w, aW.x ); vA = aW.z * k; vZ = -c.z; vL = l; gl_Position = projectionMatrix * vec4( c, 1. ); }`;
const R_FS = `precision highp float; varying vec2 vU; varying float vA, vZ, vL; uniform sampler2D uTex; ${DEPTH}${LIT}
void main(){ float dz = sceneZ() - vZ; if ( dz < 0. ) discard; float e = 1. - vU.y * vU.y; float n = texture2D( uTex, vec2( vU.x * .013, vU.y * .1 + .25 ) ).a;
  float a = vA * e * e * ( .55 + .8 * n ) * clamp( dz * .5, 0., 1. ) * clamp( ( vZ - 1. ) * .2, 0., 1. ) * smoothstep( .0, .25, vL ); if ( a < .002 ) discard;
  vec3 c = vec3( .9 ) / 3.14159 * ( uSun * ( .75 + .9 * pow( max( -uSunV.z, 0. ), 4. ) ) + uAmb ); gl_FragColor = vec4( c * a, a ); }`;
const T_VS = `precision highp float; attribute vec4 a0, a1; uniform vec2 uPx; varying vec2 vQ; varying float vZ; flat varying float vT, vI;
void main(){ vec3 h = ( modelViewMatrix * vec4( a0.xyz, 1. ) ).xyz, t = h - mat3( modelViewMatrix ) * a1.xyz; float nz = -.5; vT = a1.w; vI = a0.w;
  if ( h.z > nz && t.z > nz ) { gl_Position = vec4( 2., 2., 2., 1. ); return; } if ( h.z > nz ) h = mix( t, h, ( nz - t.z ) / ( h.z - t.z ) ); if ( t.z > nz ) t = mix( h, t, ( nz - h.z ) / ( t.z - h.z ) );
  vec4 A = projectionMatrix * vec4( h, 1. ), B = projectionMatrix * vec4( t, 1. ); vec2 asp = vec2( uPx.y, 1. ), a = A.xy / A.w * asp, b = B.xy / B.w * asp, d = a - b; float l = length( d ); d = l > 1e-5 ? d / l : vec2( 1., 0. ); vec2 n = vec2( -d.y, d.x );
  float u = position.x * .5 + .5; vec3 p = mix( t, h, u ); float P1 = projectionMatrix[1][1], w = max( .11 / max( -p.z, .5 ) * P1, uPx.x * P1 * 1.7 );
  vec2 q = mix( b, a, u ) + n * position.y * w + d * position.x * w; vQ = position.xy; vZ = -p.z; gl_Position = vec4( q / asp, 0., 1. ); }`;
const T_FS = `precision highp float; varying vec2 vQ; varying float vZ; flat varying float vT, vI; ${DEPTH} uniform float uEm;
void main(){ if ( sceneZ() < vZ ) discard; float y = abs( vQ.y ), u = vQ.x * .5 + .5, c = pow( max( 1. - y, 0. ), 2.2 ) * ( .12 + .88 * u * u ) * ( 1. - smoothstep( .93, 1., u ) );
  vec3 e = vT > .5 ? vec3( .35, 1., .28 ) : vec3( 1., .5, .14 ); gl_FragColor = vec4( ( e * c * 26. + vec3( 1., .9, .7 ) * pow( c, 3. ) * 26. ) * vI * uEm, 0. ); }`;

// Laser bolts: a tapered capsule worked out in screen space, so that the ends stay round from any angle. A white-hot thread, a red
// body, and a wide faint glow that the bloom picks up. a0 = head, brightness; a1 = head minus tail, variation.
const B_VS = `precision highp float; attribute vec4 a0, a1; uniform vec2 uPx; varying vec2 vP; flat varying vec4 vR; flat varying vec3 vK; flat varying float vH;
void main(){ vH = a1.w; vec3 h = ( modelViewMatrix * vec4( a0.xyz, 1. ) ).xyz, t = h - mat3( modelViewMatrix ) * a1.xyz; float nz = -.6;
  if ( h.z > nz && t.z > nz ) { gl_Position = vec4( 2., 2., 2., 1. ); return; } if ( h.z > nz ) h = mix( t, h, ( nz - t.z ) / ( h.z - t.z ) ); if ( t.z > nz ) t = mix( h, t, ( nz - h.z ) / ( t.z - h.z ) );
  vec4 A = projectionMatrix * vec4( h, 1. ), B = projectionMatrix * vec4( t, 1. ); vec2 asp = vec2( uPx.y, 1. ), a = A.xy / A.w * asp, b = B.xy / B.w * asp, d = a - b; float l = length( d ); d = l > 1e-5 ? d / l : vec2( 1., 0. );
  float P1 = projectionMatrix[1][1], px = uPx.x * P1; vec2 r = clamp( vec2( .175 * max( 1., floor( a0.w ) * .5 ) ) / vec2( -t.z, -h.z ) * P1, vec2( px * 1.1 ), vec2( .035 ) ); float G = 12. * max( r.x, r.y );
  vec2 q = ( position.x < 0. ? b - d * G : a + d * G ) + vec2( -d.y, d.x ) * position.y * G; vP = vec2( dot( q - b, d ), position.y * G ); vR = vec4( r, -1. / t.z, -1. / h.z ); vK = vec3( l, G, fract( a0.w ) ); gl_Position = vec4( q / asp, 0., 1. ); }`;
const B_FS = `precision highp float; varying vec2 vP; flat varying vec4 vR; flat varying vec3 vK; flat varying float vH; ${DEPTH} uniform float uBolt;
void main(){ float l = max( vK.x, 1e-5 ), t = clamp( vP.x / l, 0., 1. ); if ( sceneZ() < 1. / mix( vR.z, vR.w, t ) ) discard;
  float o = length( vec2( vP.x - t * l, vP.y ) ), x = o / ( mix( vR.x, vR.y, t ) * mix( .35, 1., smoothstep( 0., .55, t ) ) ), x2 = x * x, w = 1. - smoothstep( .25, 1., o / vK.y ); if ( w <= 0. ) discard;
  vec3 c0 = vec3( 1., .66, .46 ), c1 = vec3( 1., .075, .022 ), c2 = vec3( 1., .022, .012 );
  if ( vH > 2.5 ) { c0 = vec3( .8, 1., .5 ); c1 = vec3( .16, 1., .10 ); c2 = vec3( .05, .8, .06 ); } else if ( vH > 1.5 ) { c0 = vec3( 1., .92, .6 ); c1 = vec3( 1., .48, .04 ); c2 = vec3( 1., .30, .02 ); } else if ( vH > .5 ) { c0 = vec3( .6, .9, 1. ); c1 = vec3( .06, .42, 1. ); c2 = vec3( .02, .22, 1. ); }
  vec3 c = c0 * exp( -x2 * 1.15 ) * 15. + c1 * exp( -x2 * .15 ) * 7.5 + c2 * ( .85 / ( 1. + x2 * .22 ) );
  gl_FragColor = vec4( c * w * mix( .5, 1.15, t * t ) * vK.z * uBolt, 0. ); }`;

export class Fx {
  constructor({ quality = 'high' } = {}) {
    this.q = quality; const N = (this.N = quality === 'low' ? 700 : quality === 'med' ? 1300 : 2000); this.lod = quality === 'low' ? 0.5 : quality === 'med' ? 0.75 : 1;
    this.scene = new THREE.Scene(); const F = () => new Float32Array(N), D = () => new Float64Array(N);
    Object.assign(this, { x: D(), y: D(), z: D(), vx: F(), vy: F(), vz: F(), age: F(), life: F(), s0: F(), s1: F(), dr: F(), gr: F(), al: F(), r: F(), g: F(), b: F(), heat: F(), hl: F(), ty: new Uint8Array(N), rot: F(), rv: F(), ex: F(), ey: F(), ez: F(), fi: F(), sv: F(), key: F() });
    this.order = new Int32Array(N); this.n = 0; this.free = new Int32Array(N); this.nf = N; for (let i = 0; i < N; i++) this.free[i] = N - 1 - i;
    this.tex = smokeAtlas(quality === 'low' ? 256 : 512); this.dummy = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); this.dummy.needsUpdate = true;
    this.u = { uDepth: { value: this.dummy }, uNF: { value: new THREE.Vector4(1, 0, 1, 1) }, uTex: { value: this.tex }, uSun: { value: new THREE.Color(9, 8.5, 7.6) }, uAmb: { value: new THREE.Color(1, 1.2, 1.5) }, uSunV: { value: new THREE.Vector3(0, 1, 0) }, uUpV: { value: new THREE.Vector3(0, 1, 0) }, uPx: { value: new THREE.Vector2(0.001, 1.6) }, uEm: { value: 1 }, uBolt: { value: 1 } };
    const mat = (vs, fs, add) => new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: vs, fragmentShader: fs, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: add ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    const quad = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), inst = (cap, names, stride) => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(quad, 3)); g.setIndex([0, 1, 2, 0, 2, 3]); const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * stride), stride, 1); ib.setUsage(THREE.DynamicDrawUsage); names.forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(ib, 4, i * 4))); g.instanceCount = 0; return [g, ib]; };
    const add = (g, m, o) => { const e = new THREE.Mesh(g, m); e.frustumCulled = false; e.renderOrder = o; e.visible = false; this.scene.add(e); return e; };
    let g; [g, this.pb] = inst(N, ['a0', 'a1', 'a2', 'a3'], STRIDE); this.pm = add(g, mat(P_VS, P_FS), 1); this.tn = quality === 'low' ? 160 : 400; [g, this.tb] = inst(this.tn, ['a0', 'a1'], 8); this.tm = add(g, mat(T_VS, T_FS, true), 2);
    [g, this.bb] = inst(160, ['a0', 'a1'], 8); this.bm = add(g, mat(B_VS, B_FS, true), 3);
    const RN = (this.RN = quality === 'low' ? 14 : 28), RP = (this.RP = quality === 'low' ? 32 : 48), rv = RN * RP * 2; g = new THREE.BufferGeometry(); this.rib = Array.from({ length: RN }, () => ({ owner: null, slot: 0, n: 0, live: false, len: 0, life: 1, w0: 0.1, w1: 0.3, P: new Float64Array(RP * 3), A: new Float32Array(RP), I: new Float32Array(RP), D: new Float32Array(RP) }));
    const at = (k, s) => { const a = new THREE.BufferAttribute(new Float32Array(rv * s), s); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); return a; }; this.rp = at('position', 3); this.rd = at('aDir', 3); this.rw = at('aW', 4); g.setIndex(new THREE.BufferAttribute(new Uint16Array(RN * (RP - 1) * 6), 1)); g.index.setUsage(THREE.DynamicDrawUsage); this.rm = add(g, mat(R_VS, R_FS), 0);
    this.deb = Array.from({ length: 28 }, () => ({ on: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, life: 1, acc: 0, fire: 1 })); this.st = new WeakMap(); this.fogT = new Float32Array(64).fill(1); this.frame = 0; this.cam = new THREE.Vector3(); this.sim = null; this.imp = 0; this._v = new THREE.Vector3(); this._d = new THREE.Vector3(); this.h = 0;
  }
  get count() { return this.n; }
  setDepth(tex, near, far, w, h) { this.u.uDepth.value = tex || this.dummy; this.u.uNF.value.set(near, tex ? far : 0, w || 1, h || 1); this.h = h; }
  clear() { for (let i = 0; i < this.n; i++) this.free[this.nf++] = this.order[i]; this.n = 0; for (const r of this.rib) { r.owner = null; r.n = 0; } for (const d of this.deb) d.on = 0; }

  /** Spawn one particle; returns its slot. Sizes are radii in metres. */
  p(type, x, y, z, vx, vy, vz, life, s0, s1, r, g, b, al) {
    let i;
    if (this.nf) { i = this.free[--this.nf]; this.order[this.n++] = i; } else { let best = -1; i = this.order[0]; for (let k = 0; k < 10; k++) { const j = this.order[(random() * this.n) | 0], a = this.age[j] / this.life[j]; if (a > best) { best = a; i = j; } } }
    this.x[i] = x; this.y[i] = y; this.z[i] = z; this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz; this.age[i] = 0; this.life[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.r[i] = r; this.g[i] = g; this.b[i] = b; this.al[i] = al;
    this.dr[i] = 0; this.gr[i] = 0; this.heat[i] = 0; this.hl[i] = 1; this.ty[i] = type === SMOKE ? (random() * 4) | 0 : type; this.rot[i] = random() * TAU; this.rv[i] = rnd(0.25); this.ex[i] = this.ey[i] = this.ez[i] = 0; this.fi[i] = 0.06; this.sv[i] = 0; return i;
  }
  /** one-frame glow sprite */
  glow(x, y, z, s, r, g, b, k = 1) { const i = this.p(GLOW, x, y, z, 0, 0, 0, 1e-5, s, s, r * k, g * k, b * k, 1); this.fi[i] = 0; return i; }
  puff(x, y, z, vx, vy, vz, life, s0, s1, shade, al, drag = 1, rise = 0) { const i = this.p(SMOKE, x, y, z, vx, vy, vz, life, s0, s1, shade, shade, shade * 1.02, al); this.dr[i] = drag; this.gr[i] = rise; return i; }
  axis(i, V, len) { const s = max(V.length(), 1); this.ex[i] = (V.x / s) * len; this.ey[i] = (V.y / s) * len; this.ez[i] = (V.z / s) * len; return i; }

  attach(sim) {
    this.sim = sim; const on = (k, f) => sim.on(k, f);
    on('explode', (p, s, k) => this.explode(p.x, p.y, p.z, s || 1, k)); on('impact', (p, k) => this.impact(p.x, p.y, p.z, k)); on('hit', (pl, p) => { if (!p) return; const v = pl && pl.vel; this.hit(p.x, p.y, p.z, v ? v.x : 0, v ? v.y : 0, v ? v.z : 0); });
    on('touchdown', () => { const p = sim.player; if (!p) return; for (let i = 0; i < 12 * this.lod; i++) { const w = this._v.set(i & 1 ? 1.6 : -1.6, p.kind === 'cessna' ? -1.2 : -2, 2.4).applyQuaternion(p.quat).add(p.pos); this.puff(w.x, w.y, w.z, p.vel.x * 0.25 + rnd(2), 1 + random(), p.vel.z * 0.25 + rnd(2), 1.2 + random(), 0.4, 3.2, 0.7, 0.4, 1.6, 0.5); } });
    on('missile', (m) => { const o = m.owner && m.owner.vel; for (let i = 0; i < 5; i++) this.puff(m.pos.x + rnd(0.6), m.pos.y + rnd(0.6), m.pos.z + rnd(0.6), (o ? o.x : 0) * 0.6 + rnd(4), rnd(3), (o ? o.z : 0) * 0.6 + rnd(4), 0.9, 0.6, 3, 0.8, 0.4, 2.5); });
    on('laser', (b) => { // flash at the muzzle: a ball, and a tongue along the barrel
      const q = sim.player.pos, x = q.x + b.rel.x, y = q.y + b.rel.y, z = q.z + b.rel.z, K = this.u.uBolt.value, g = (life, s0, s1, r, G, B) => { const i = this.p(GLOW, x, y, z, 0, 0, 0, life, s0, s1, r * K, G * K, B * K, 1); this.fi[i] = 0; return i; };
      g(0.10, 3.4, 1.2, 15, 1.1, 0.4); g(0.05, 1.1, 0.5, 30, 17, 11); this.axis(g(0.07, 0.55, 0.2, 26, 5, 2), b.vel, 3.2);
    });
    on('zap', (o, p, v) => { // white-hot splash, sparks thrown back the way the bolt came. Kept small: only a kill may look like an explosion
      const K = this.u.uBolt.value, g = (life, s0, s1, r, G, B) => { this.fi[this.p(GLOW, p.x, p.y, p.z, 0, 0, 0, life, s0, s1, r * K, G * K, B * K, 1)] = 0; }, n = this._d.copy(v).normalize().negate(), a = n.x, b = n.y, c = n.z; g(0.07, 6, 3, 26, 15, 9); g(0.18, 8, 4, 8, 0.9, 0.3);
      for (let i = 0; i < 12 * this.lod; i++) { const f = 18 + random() * 62, j = this.p(SPARK, p.x, p.y, p.z, a * f + rnd(38), b * f + rnd(38), c * f + rnd(38), 0.25 + random() * 0.6, 0.26, 0.07, 28 * K, (9 + random() * 9) * K, 4 * K, 1); this.sv[j] = 0.045; this.fi[j] = 0; }
    });
    this.battleFx(sim, on);
    on('spaceKill', (o) => this.burst(o.pos.x, o.pos.y, o.pos.z, KINDS[o.kind].boom, o.kind));
    return this;
  }
  /** Sparks and flashes of a space battle (sim-battle.js). Flashes are kept small and coloured, only a kill is allowed to look like one. */
  battleFx(sim, on) {
    const HUE = [[15, 1.1, 0.4], [1, 6, 15], [15, 7, 0.8], [2, 13, 1.6]], F = (p, life, s0, s1, c, k = 1) => { const K = this.u.uBolt.value * k, i = this.p(GLOW, p.x, p.y, p.z, 0, 0, 0, life, s0, s1, c[0] * K, c[1] * K, c[2] * K, 1); this.fi[i] = 0; return i; };
    const spray = (p, n, c, v, life, back) => { const K = this.u.uBolt.value; for (let i = 0; i < n * this.lod; i++) { const f = back ? 14 + random() * 45 : 0, j = this.p(SPARK, p.x, p.y, p.z, (back ? back.x * f : 0) + rnd(v), (back ? back.y * f : 0) + rnd(v), (back ? back.z * f : 0) + rnd(v), life * (0.4 + random()), 0.24, 0.06, c[0] * K, c[1] * K, c[2] * K, 1); this.sv[j] = 0.045; this.fi[j] = 0; } };
    on('bolt', (b) => { this.axis(F(b.pos, 0.07, 0.6, 0.2, HUE[b.hue], 1.6), b.vel, 3); F(b.pos, 0.09, 2.4, 0.9, HUE[b.hue], 0.8); }); on('foeBolt', (b) => F(b.pos, 0.1, 3 * b.big, 1, HUE[3], 0.9));
    on('shieldHit', (o, at) => { F(at, 0.12, 5, 2, [3, 14, 12]); spray(at, 4, [6, 24, 20], 34, 0.3); });
    on('hullHit', (o, at, v) => { F(at, 0.08, 5, 2.5, [24, 15, 8]); F(at, 0.2, 6, 3, [8, 1.6, 0.4]); spray(at, 11, [28, 14, 4], 36, 0.5, this._d.copy(v).normalize().negate().clone()); });
    on('hurt', (at, deep) => { if (deep) { spray(at, 12, [28, 14, 4], 26, 0.4); F(at, 0.1, 2.6, 1.2, [20, 10, 4]); } else spray(at, 5, [16, 22, 30], 22, 0.3); });
    on('ram', (at, k) => { F(at, 0.14, 9 * k + 3, 4, [26, 17, 9]); F(at, 0.35, 12 * k + 3, 5, [9, 3, 0.8]); spray(at, 46 * k + 8, [30, 17, 6], 95 * k + 20, 0.9); for (let i = 0; i < 9 * k; i++) { const j = this.p(CHUNK, at.x, at.y, at.z, rnd(38), rnd(38), rnd(38), 1.2 + random(), 0.35 + random() * 0.5, 0.2, 0.7, 0.72, 0.7, 1); this.rv[j] = rnd(9); this.fi[j] = 0; } });
    on('arrive', (o) => { const s = o.K.big ? 5 : 1; F(o.pos, 0.55, 46 * s, 6 * s, [1.6, 9, 7]); this.axis(F(o.pos, 0.35, 3 * s, 1, [8, 26, 22]), o.vel, 90 * s); });
    on('rocketEnd', (m, hit) => { const s = m.M.size, x = m.pos.x, y = m.pos.y, z = m.pos.z; if (!hit) { F(m.pos, 0.2, 6, 2, m.foe ? HUE[3] : [10, 6, 3]); return; } if (m.foe) { F(m.pos, 0.25, 20, 8, [3, 14, 3]); spray(m.pos, 22, [8, 26, 6], 55, 0.6); } else this.burst(x, y, z, 0.35 + 0.45 * s, 'missile'); });
    on('foeDown', (o) => { const p = o.pos, s = o.K.boom; if (!o.K.big) { this.burst(p.x, p.y, p.z, s, o.mine ? 'sat' : 'thrum'); if (!o.mine) { F(p, 0.8, 44 * s, 12 * s, [0.8, 6, 5]); spray(p, 26, [6, 24, 19], 80, 1.2); } return; }
      for (let i = 0; i < 6; i++) { const w = this._v.set(rnd(16), rnd(16), -55 + i * 22).applyQuaternion(o.quat).add(p); this.burst(w.x, w.y, w.z, 2.2 + random() * 1.4, 'thrum'); } F(p, 1.6, 230, 60, [1.5, 9, 7.5]); spray(p, 90, [8, 26, 20], 170, 2.4); });
  }
  /** Boost: three long flames with bright knots in them, built of camera-facing glows so that they are fat from behind as well as from the side, and streaks left hanging in the ship's wake. */
  boostFx(p, T, dt) {
    const on = p.alive && T.me.burning ? 1 : 0, k = (this.bst = (this.bst || 0) + (on - (this.bst || 0)) * (1 - exp(-dt * (on ? 14 : 7)))); if (k < 0.03 || !p.alive) return; const K = this.u.uBolt.value, t = this.frame, v = this._v, A = p.ax;
    for (const [X, Y, Z, s] of [[0, 0.3, 7.6, 1.25], [0.95, -0.12, 7.1, 0.8], [-0.95, -0.12, 7.1, 0.8]]) for (let i = 0; i < 16; i++) {
      const q = i / 16, z = Z + q * 11 * s * k + 0.12 * sin(t * 1.9 + i), j = 0.10 * q, knot = 0.72 + 0.28 * cos(i * 1.2), f = (1 - q) ** 1.6 * 0.55 * k * (0.85 + random() * 0.3); v.set(X + rnd(j), Y + rnd(j), z).applyQuaternion(p.quat).add(p.pos);
      this.glow(v.x, v.y, v.z, s * (0.62 - 0.30 * q), 15 * knot, 17 * knot, 22 * knot, f * K); this.glow(v.x, v.y, v.z, s * (1.5 + 0.9 * q), 7, 3.2, 1.6, f * K * 0.22); }
    v.set(0, 0.1, 8.5).applyQuaternion(p.quat).add(p.pos); this.glow(v.x, v.y, v.z, 5, 3, 1.7, 1.5, k * K * (0.22 + random() * 0.06));
    if (on) for (const s of [-1, 1]) { v.set(s * 0.95, 0, 14).applyQuaternion(p.quat).add(p.pos); this.trail(p, 20 + s, v.x, v.y, v.z, 7 / this.lod, (x, y, z, a) => { const g = this.p(GLOW, x + rnd(0.5), y + rnd(0.5), z + rnd(0.5), -A[6] * 30, -A[7] * 30, -A[8] * 30, 0.55, 0.6, 0.12, 3.4 * K, 2.3 * K, 3.0 * K, 1); this.age[g] = dt * a; this.fi[g] = 0; this.axis(g, p.vel, 5); }); }
  }
  /** An explosion with no air round it: nothing slows down much, nothing falls, no smoke hangs about. */
  burst(x, y, z, s, kind) {
    const Q = this.lod, rock = kind === 'rock' || kind === 'chip', dir = () => { const a = random() * TAU, u = rnd(1), q = sqrt(1 - u * u); return [cos(a) * q, u, sin(a) * q]; }; let k;
    this.fi[this.p(GLOW, x, y, z, 0, 0, 0, 0.22, 62 * s, 30 * s, 34, 25, 16, 1)] = 0; this.fi[this.p(GLOW, x, y, z, 0, 0, 0, 0.9, 40 * s, 14 * s, 7, 2.4, 0.7, 1)] = 0;
    for (let i = 0; i < (rock ? 12 : 20) * Q; i++) { const d = dir(), v = (9 + random() * 26) * s, c = rock ? 0.3 : 0.12; k = this.p(SMOKE, x + d[0] * 2 * s, y + d[1] * 2 * s, z + d[2] * 2 * s, d[0] * v, d[1] * v, d[2] * v, 0.9 + random() * 1.1, 3 * s, (10 + random() * 6) * s, c, c * 0.95, c * 0.9, 0.85); this.dr[k] = 0.5; this.heat[k] = rock ? 0.8 : 1.15; this.hl[k] = 0.6 + random() * 0.6; this.fi[k] = 0.02; }
    for (let i = 0; i < 46 * Q; i++) { const d = dir(), v = (35 + random() * 110) * sqrt(s); k = this.p(SPARK, x, y, z, d[0] * v, d[1] * v, d[2] * v, 0.8 + random() * 1.5, 0.5 * sqrt(s), 0.12, 28, 14, 5, 1); this.sv[k] = 0.05; this.fi[k] = 0; }
    const C = { sat: [0.85, 0.6, 0.2], drone: [0.9, 0.2, 0.12], saucer: [0.6, 0.68, 0.72], thrum: [0.72, 0.78, 0.74], missile: [0.2, 0.2, 0.2] }[kind] || [0.38, 0.33, 0.29];
    for (let i = 0; i < 20 * Q; i++) { const d = dir(), v = 8 + random() * 34; k = this.p(CHUNK, x, y, z, d[0] * v, d[1] * v, d[2] * v, 2 + random() * 2.5, (0.5 + random() * 1.1) * s, 0.2, ...C, 1); this.rv[k] = rnd(9); this.fi[k] = 0; }
  }
  /** In space the camera, the player and the wreckage all race along together: whatever was alive last frame moves with the player. */
  carry(p, dt) {
    const c = this.car || (this.car = { on: false, x: 0, y: 0, z: 0 }), on = !!(p && p.P && p.P.space && p.pos.y > 80000) && !(this.sim && this.sim.battle && this.sim.battle.active);      // a battle stands still in the world
    if (on && c.on) { const m = p.shift, dx = p.pos.x - c.x - m.x * dt, dy = p.pos.y - c.y - m.y * dt, dz = p.pos.z - c.z - m.z * dt; for (let q = 0; q < this.n; q++) { const i = this.order[q]; if (this.age[i] > 0) { this.x[i] += dx; this.y[i] += dy; this.z[i] += dz; } } }
    c.on = on; if (on) { c.x = p.pos.x; c.y = p.pos.y; c.z = p.pos.z; }
  }
  hit(x, y, z, vx, vy, vz) {
    this.fi[this.p(GLOW, x, y, z, vx, vy, vz, 0.09, 2.2, 1, 24, 15, 6, 1)] = 0;
    for (let i = 0; i < 5; i++) { const j = this.p(SPARK, x, y, z, vx + rnd(32), vy + rnd(32), vz + rnd(32), 0.2 + random() * 0.3, 0.07, 0.03, 22, 11, 3, 1); this.sv[j] = 0.02; this.gr[j] = -3; this.fi[j] = 0; }
    this.puff(x, y, z, vx * 0.7, vy * 0.7, vz * 0.7, 0.7, 0.4, 2.2, 0.3, 0.5, 1.5);
  }
  /** Soft water mist, lit by the sun and sky. */
  mist(x, y, z, vx, vy, vz, life, s0, s1, a) { const S = this.u.uSun.value, A = this.u.uAmb.value, L = (q) => (S[q] * 0.035 + A[q] * 0.16) * a, i = this.p(GLOW, x, y, z, vx, vy, vz, life, s0, s1, L('r'), L('g'), L('b'), 1); this.gr[i] = -9; this.dr[i] = 0.9; this.fi[i] = 0.05; return i; }
  impact(x, y, z, kind) {
    if (this.imp > 14) return; this.imp++; const c = this.cam, far = (x - c.x) ** 2 + (z - c.z) ** 2 > 9e6;
    if (kind === 'water') for (let i = 0; i < (far ? 1 : 3); i++) { const j = this.p(SMOKE, x + rnd(0.3), y + 0.3, z + rnd(0.3), rnd(1.2), 9 + random() * 9, rnd(1.2), 0.9 + random() * 0.4, 0.35, 1.5, 0.85, 0.9, 0.93, 0.6); this.gr[j] = -16; this.dr[j] = 0.4; this.sv[j] = 0.09; }
    else { const j = this.p(SMOKE, x, y + 0.4, z, rnd(2), 5 + random() * 5, rnd(2), 1.1 + random(), 0.5, 3.2, 0.42, 0.36, 0.28, 0.5); this.dr[j] = 1.6; if (!far) this.fi[this.p(GLOW, x, y + 0.3, z, 0, 0, 0, 0.06, 1, 0.5, 18, 10, 3, 1)] = 0; }
  }
  explode(x, y, z, s, kind) {
    const wet = kind === 'water', d = this._d.set(x, y, z).distanceTo(this.cam), Q = this.lod * clamp(1.5 - d / 16000, 0.35, 1), big = s >= 1, fire = wet ? 0.45 : 1; let i, k;
    if (wet) {
      for (i = 0; i < 34 * Q; i++) { const a = random() * TAU, r = random() * 2.2 * s, w = 2 + random() * 4; k = this.p(SMOKE, x + cos(a) * r, y + 0.5, z + sin(a) * r, cos(a) * w, (8 + random() * 34) * sqrt(s), sin(a) * w, 2.4 + random() * 1.2, 1.4 * s, 5.5 * s, 0.86, 0.91, 0.94, 0.75); this.gr[k] = -12; this.dr[k] = 0.35; this.sv[k] = 0.07; }
      for (i = 0; i < 14 * Q; i++) { const a = random() * TAU, v = 9 + random() * 10; k = this.p(SMOKE, x, y + 1, z, cos(a) * v, 1.5 + random() * 2, sin(a) * v, 3 + random() * 1.5, 2 * s, 8 * s, 0.86, 0.91, 0.94, 0.42); this.dr[k] = 1.3; this.gr[k] = -0.8; }
    }
    this.fi[this.p(GLOW, x, y, z, 0, 0, 0, 0.16, 34 * s * fire, 22 * s, 30, 21, 11, 1)] = 0; this.fi[this.p(GLOW, x, y, z, 0, 0, 0, 0.7, 26 * s * fire, 12 * s, 5, 2.2, 0.6, 1)] = 0;
    for (i = 0; i < (wet ? 7 : 20) * Q * (big ? 1 : 0.65); i++) { // fireball rolling into black smoke
      const a = random() * TAU, u = kind === 'air' ? rnd(1) : random(), q = sqrt(max(0, 1 - u * u)), v = (7 + random() * 17) * s, sh = 0.05 + random() * 0.05;
      k = this.p(SMOKE, x + cos(a) * q * s, y + u * s, z + sin(a) * q * s, cos(a) * q * v, u * v + 3, sin(a) * q * v, (2.6 + random() * 2.6) * (big ? 1.25 : 0.8), (2.2 + random() * 1.6) * s, (7 + random() * 5) * s, sh, sh * 0.96, sh * 0.92, 0.92); this.dr[k] = 2.1; this.gr[k] = 2.2; this.heat[k] = 1.1; this.hl[k] = (0.5 + random() * 0.7) * (big ? 1.2 : 0.7); this.fi[k] = 0.02;
    }
    for (i = 0; i < 30 * Q; i++) { const a = random() * TAU, u = kind === 'air' ? rnd(1) : random(), q = sqrt(max(0, 1 - u * u)), v = (35 + random() * 75) * sqrt(s); k = this.p(SPARK, x, y, z, cos(a) * q * v, u * v, sin(a) * q * v, 0.6 + random() * 1.1, 0.16 * sqrt(s), 0.05, 26, 12, 3, 1); this.dr[k] = 1.1; this.gr[k] = -9.8; this.sv[k] = 0.025; this.fi[k] = 0; }
    if (kind === 'ground') for (i = 0; i < 14 * Q; i++) { const a = random() * TAU, v = 8 + random() * 14; k = this.p(SMOKE, x, y + 1, z, cos(a) * v, 2 + random() * 9, sin(a) * v, 4 + random() * 3, 2.4 * s, 11 * s, 0.34, 0.29, 0.23, 0.55); this.dr[k] = 1.5; this.gr[k] = 0.4; }
    if (big) for (i = 0; i < 9 * Q; i++) { const e = this.deb.find((q) => !q.on); if (!e) break; const a = random() * TAU, u = rnd(1, -0.3), q = sqrt(max(0, 1 - u * u)), v = 28 + random() * 45; e.on = 1; e.x = x; e.y = y; e.z = z; e.vx = cos(a) * q * v; e.vy = u * v + 8; e.vz = sin(a) * q * v; e.t = 0; e.life = 1.6 + random() * 1.8; e.acc = 0; e.fire = random(); }
  }

  /** calls f(x,y,z,k) every `gap` metres along the path an object moved since last frame (max 12) */
  trail(o, slot, x, y, z, gap, f) {
    let s = this.st.get(o); if (!s) this.st.set(o, (s = [])); const q = s[slot]; if (!q || (x - q.x) ** 2 + (y - q.y) ** 2 + (z - q.z) ** 2 > 40000 || this.frame - q.f > 3) { s[slot] = { x, y, z, r: 0, f: this.frame }; return; }
    const dx = x - q.x, dy = y - q.y, dz = z - q.z, L = sqrt(dx * dx + dy * dy + dz * dz); let t = gap - q.r, n = 0; while (t <= L && n++ < 12) { const k = t / L; f(q.x + dx * k, q.y + dy * k, q.z + dz * k, 1 - k); t += gap; } q.r = (q.r + L) % gap; q.x = x; q.y = y; q.z = z; q.f = this.frame;
  }
  ribbon(o, slot, on, x, y, z, a, gap, life, w0, w1) {
    let r = null; for (const q of this.rib) if (q.owner === o && q.slot === slot && q.live) { r = q; break; }
    if (!on) { if (r) r.live = false; return; }
    if (!r) { for (const q of this.rib) if (!q.owner) { r = q; break; } if (!r) return; r.owner = o; r.slot = slot; r.n = 0; r.live = true; r.len = 0; r.life = life; r.w0 = w0; r.w1 = w1; }
    const P = r.P, RP = this.RP; let n = r.n;
    if (n >= 2) { const j = (n - 2) * 3, d = sqrt((x - P[j]) ** 2 + (y - P[j + 1]) ** 2 + (z - P[j + 2]) ** 2); if (d < gap) n--; else r.len += d; }
    if (n >= RP) { P.copyWithin(0, 3); r.A.copyWithin(0, 1); r.I.copyWithin(0, 1); r.D.copyWithin(0, 1); n = RP - 1; }
    P[n * 3] = x; P[n * 3 + 1] = y; P[n * 3 + 2] = z; r.A[n] = 0; r.I[n] = n === 0 ? 0 : a; r.D[n] = r.len; r.n = n + 1;
  }
  dsmoke(x, y, z, V, sev, fire, age) {
    const sh = lerp(0.3, 0.045, sev) * (0.8 + random() * 0.4), k = this.p(SMOKE, x + rnd(0.3), y + rnd(0.3), z + rnd(0.3), V.x * 0.12 + rnd(1.5), V.y * 0.12 + rnd(1.5) + 0.6, V.z * 0.12 + rnd(1.5), lerp(1.8, 5.5, sev) * (0.8 + random() * 0.4), 0.7 + sev * 0.5, 2.6 + sev * 4.6, sh, sh, sh, lerp(0.28, 0.8, sev)); this.dr[k] = 0.8; this.gr[k] = 0.5; this.age[k] = age; this.axis(k, V, 6 * min(1, V.length() / 100)); if (fire) { this.heat[k] = fire; this.hl[k] = 0.35 + random() * 0.3; this.fi[k] = 0.02; }
  }
  /** Rocket smoke, display smoke and the glow of re-entry. */
  special(p, W, V, sp, lod, dt, far) {
    const v = this._v, y = p.pos.y;
    if (p.burn > 0.1 && y < 60000) { W([0, 0, 12]); const a = clamp(1 - (y - 30000) / 30000), s = 1 + y / 9000; this.trail(p, 2, v.x, v.y, v.z, 14 * far / lod, (x, Y, z, k) => { const j = this.puff(x, Y, z, rnd(2), rnd(2), rnd(2), 5 + random() * 3, 1.1, 7 * s, 0.93, 0.55 * a, 0.4, 0.05); this.age[j] = dt * k; this.axis(j, V, 7); }); }
    if (p.smoke) { W([0, -0.1, 5.5]); this.trail(p, 3, v.x, v.y, v.z, 4.6 * far / lod, (x, Y, z, k) => { const j = this.puff(x, Y, z, V.x * 0.02 + rnd(0.5), V.y * 0.02 + rnd(0.5), V.z * 0.02 + rnd(0.5), 9 + random() * 5, 0.45, 5.2 + random() * 1.6, 0.96, 0.6, 0.4, 0.03); this.age[j] = dt * k; this.axis(j, V, 2.6); }); }
    const h = clamp((p.heat - 0.06) / 0.5); if (h > 0) {                    // shock layer under the nose and belly, wake behind
      for (let i = 0; i < 16; i++) { const t = i / 15, f = 0.7 + random() * 0.6; W([rnd(0.5 + 2.6 * t), -0.9 - random() * 0.5, -10 + 17 * t]); this.glow(v.x, v.y, v.z, (1.6 + 1.8 * t) * f, 9, 3.2, 0.9, h * 0.55 * f); }
      const d = this._d.copy(V); for (let i = 0; i < 9; i++) { const q = random(); W([rnd(3.2), rnd(0.9), 6]); const L = 8 + q * 34; v.addScaledVector(d, -L / max(sp, 1)); this.axis(this.glow(v.x, v.y, v.z, 0.7 + q, 8, 2.6, 1.1, h * 0.5 * (1 - q * 0.7)), V, 10 + q * 12); }
    }
  }
  emitPlane(p, dt) {
    const M = MOUNTS[p.kind] || MOUNTS.jet, v = this._v, V = p.vel, cd = p.pos.distanceTo(this.cam); if (cd > 16000) return; const lod = this.lod, near = cd < 5000, W = (q, sx = 1) => v.set(q[0] * sx, q[1], q[2]).applyQuaternion(p.quat).add(p.pos), sp = p.speed || V.length(), far = 1 + cd / 3500, fighter = p.kind === 'jet' || p.kind === 'bandit' || p.kind === 'zoom';
    if (p.alive) {
      if (p.firing && p.ammo !== 0 && M.gun) { W(M.gun); const f = 0.6 + random() * 0.8, x = v.x, y = v.y, z = v.z; this.glow(x, y, z, 1.5 * f, 26, 15, 5); this.axis(this.glow(x, y, z, 0.35 * f, 40, 24, 9), this._d.set(0, 0, -50).applyQuaternion(p.quat), 1.3 * f); if (random() < 0.5 * lod) this.puff(x, y, z, V.x * 0.9, V.y * 0.9, V.z * 0.9, 0.35, 0.25, 1.1, 0.7, 0.16, 1); }
      const hg = (p.g || 1) - 4.6; if (near && p.kind !== 'bear') for (const s of [1, -1]) { W(M.tip, s); this.ribbon(p, s, hg > 0 && sp > 110, v.x, v.y, v.z, clamp(hg / 2.5) * 0.42, 7, 0.8, 0.06, 0.3); }
      if (fighter && near && hg > 0.9) for (const s of [1, -1]) if (random() < dt * 55 * lod) { W(M.lerx, s); this.axis(this.puff(v.x, v.y, v.z, V.x * 0.93 + rnd(3), V.y * 0.93 + rnd(3), V.z * 0.93 + rnd(3), 0.28, 0.45, 1.5, 0.92, clamp((hg - 0.9) / 3) * 0.32, 0), V, 1.3); }
      if (p.burn > 0.1 || p.smoke || p.heat > 0.06) this.special(p, W, V, sp, lod, dt, far); const on = p.pos.y > 2500 && p.pos.y < 24000 && sp > 90 && !(p.burn > 0.1), bear = p.kind === 'bear'; M.engines.forEach((q, e) => { W(q).addScaledVector(V, -(bear ? 14 : 7) / max(sp, 1)); this.ribbon(p, 10 + e, on, v.x, v.y, v.z, clamp((p.pos.y - 2500) / 900) * 0.5, sp * 0.34, bear ? 15 : 11, 0.5, bear ? 6 : 4.5); });
      if (p.onGround && p.ab > 0.25 && random() < dt * 30 * lod) { v.set(rnd(1.5), -1.6, 13 + random() * 8).applyQuaternion(p.quat).add(p.pos); this.puff(v.x, v.y, v.z, V.x * 0.3 + rnd(3), 1 + random() * 1.5, V.z * 0.3 + rnd(3), 2 + random(), 1, 6, 0.55, 0.1, 0.8, 0.8); }
      const w = this.sim && this.sim.world; if (near && fighter && p.agl < 22 && sp > 110 && w && w.isWater && random() < dt * 60 * lod && w.isWater(p.pos.x, p.pos.z)) { const i = this.p(SMOKE, p.pos.x - V.x * 0.09 + rnd(3), p.pos.y - p.agl + 0.5, p.pos.z - V.z * 0.09 + rnd(3), V.x * 0.12 + rnd(5), 5 + random() * 7, V.z * 0.12 + rnd(5), 1.6 + random(), 1, 5.5, 0.88, 0.92, 0.95, 0.32 * (1 - p.agl / 22)); this.gr[i] = -5; this.dr[i] = 0.8; }
    } else for (const r of this.rib) if (r.owner === p) r.live = false;
    const h = p.alive ? p.health : 0; if (!(h < 0.62)) return;
    const sev = clamp((0.62 - h) / 0.5), burn = h < 0.28; W(M.engines[p.id % 2] || M.engines[0] || [0, 0, -2]);
    if (sp > 15) this.trail(p, 0, v.x, v.y, v.z, (lerp(16, 6.5, sev) * far) / lod, (x, y, z, k) => this.dsmoke(x, y, z, V, sev, !burn ? 0 : p.alive ? 0.8 : 1, dt * k)); else if (random() < dt * 9 * lod) this.dsmoke(v.x + rnd(2), v.y, v.z + rnd(2), V, 1, 1, 0);
    if (burn && near) this.glow(v.x, v.y, v.z, 3.5 + random() * 1.5, 7, 3, 0.8);
  }

  update(dt, sim, camera, env) {
    dt = min(dt, 0.1); this.frame++; this.imp = 0; sim = sim || this.sim; this.carry(sim && sim.player, dt); const C = camera.position, u = this.u, v = this._v, lod = this.lod; this.cam.copy(C);
    if (env) {
      if (env.sunColor) u.uSun.value.copy(env.sunColor); if (env.ambient) u.uAmb.value.copy(env.ambient); camera.updateMatrixWorld(); const m = camera.matrixWorldInverse.copy(camera.matrixWorld).invert(); if (env.sunDir) u.uSunV.value.copy(env.sunDir).transformDirection(m); u.uUpV.value.set(0, 1, 0).transformDirection(m); u.uBolt.value = clamp(1 / (env.exposure || 1), 0.18, 1.1);       // the same bolts by day and by night, whatever the eye has adapted to
      u.uEm.value = clamp(Math.pow((u.uSun.value.g * 0.3 + u.uAmb.value.g * 0.5) / 4, 0.8), 0.05, 1.2); if (env.fog && this.frame % 20 === 1) for (let i = 0; i < 64; i++) this.fogT[i] = clamp(1 - env.fog((i / 63) ** 2 * 40000));
    }
    u.uPx.value.set(1 / (camera.projectionMatrix.elements[5] * (this.h || innerHeight) * 0.5), camera.aspect || 1); this.step(dt);
    if (sim && dt > 0) {
      if (sim.planes) for (const p of sim.planes) if (p.pos && (p.alive || p.wreck !== false)) this.emitPlane(p, dt);
      if (sim.missiles) for (const m of sim.missiles) if (m.alive) {
        const d = m.pos.distanceTo(C); if (d > 22000) continue; v.set(0, 0, 1.6).applyQuaternion(m.quat).add(m.pos); const bn = m.burning !== false, V = m.vel;
        if (bn) { const f = 0.85 + random() * 0.3; this.glow(v.x, v.y, v.z, 2.4 * f, 26, 16, 7); this.glow(v.x, v.y, v.z, 8 * f, 1.6, 0.8, 0.3); }
        const gap = ((bn ? 9 : 20) * (1 + d / 5000)) / lod; // elongated puffs overlap into a continuous column
        this.trail(m, 0, v.x, v.y, v.z, gap, (x, y, z, k) => { const j = this.puff(x, y, z, rnd(0.9) + V.x * 0.015, rnd(0.9), rnd(0.9) + V.z * 0.015, (bn ? 8 : 2.5) * (0.75 + random() * 0.5), 0.55, 3.4 + random() * 1.8, 0.78, bn ? 0.62 : 0.2, 0.4, 0.12); this.age[j] = dt * k; this.axis(j, V, gap * 0.62); this.fi[j] = 0.01; });
      }
      if (sim.flares) for (const f of sim.flares) if (f.alive !== false) {
        const k = clamp(1.25 - (f.age || 0) / 4) * (0.8 + random() * 0.4), x = f.pos.x, y = f.pos.y, z = f.pos.z, V = f.vel; this.glow(x, y, z, 1.5, 46, 36, 26, k); this.glow(x, y, z, 9, 3.2, 1.8, 1, k);
        if (random() < dt * 45 * lod) { const j = this.p(SPARK, x, y, z, V.x * 0.3 + rnd(9), V.y * 0.3 + rnd(9), V.z * 0.3 + rnd(9), 0.4 + random() * 0.5, 0.09, 0.03, 30, 19, 9, 1); this.gr[j] = -7; this.sv[j] = 0.03; this.fi[j] = 0; }
        this.trail(f, 0, x, y, z, (4.5 * (1 + C.distanceTo(f.pos) / 2500)) / lod, (a, b, c) => this.axis(this.puff(a, b, c, rnd(0.8), rnd(0.8), rnd(0.8), 2.6 + random() * 1.5, 0.4, 2.6, 0.85, 0.34, 0.5, 0.3), V, 3.6));
      }
      const T = sim.battle; if (T && T.active) {
        for (const m of T.missiles) { v.set(0, 0, 1.6 * m.M.size).applyQuaternion(m.quat).add(m.pos); const K = u.uBolt.value, s = m.M.size, f = 0.8 + random() * 0.4, c = m.foe ? [2, 13, 1.6] : [13, 9, 6]; this.glow(v.x, v.y, v.z, (m.foe ? 3.6 : 1.5) * s * f, c[0] * 2, c[1] * 2, c[2] * 2, K); this.glow(v.x, v.y, v.z, 7 * s * f, c[0], c[1], c[2], K * 0.16);
          this.trail(m, 0, v.x, v.y, v.z, 7 / lod, (x, y, z, k) => { const g = this.p(GLOW, x, y, z, rnd(1), rnd(1), rnd(1), 0.7, 0.75 * s, 0.25 * s, (m.foe ? 0.6 : 2.2) * K, (m.foe ? 4.5 : 2.6) * K, (m.foe ? 0.6 : 3.4) * K, 1); this.age[g] = dt * k; this.fi[g] = 0; this.axis(g, m.vel, 4.5); }); }
        this.boostFx(sim.player, T, dt);
        for (const o of T.foes) if (o.state === 'approach' && o.in > 0) { const d = o.pos.distanceTo(C), K = u.uBolt.value, V = o.vel.length(), s = max(o.r * 0.8, d * 0.0055), w = v.copy(o.vel).multiplyScalar(-(o.r + s * 3) / (V || 1)).add(o.pos); this.glow(w.x, w.y, w.z, s * 1.2, 9, 26, 22, K * (0.8 + random() * 0.4)); this.axis(this.glow(w.x, w.y, w.z, s * 0.8, 3, 12, 10, K), o.vel, max(60, d * 0.022) * clamp(V / 500)); }      // drives burning, seen from far off
        for (const d of T.decoys) { const k = clamp(1.3 - d.age / 2.6) * (0.7 + random() * 0.5) * u.uBolt.value; this.glow(d.pos.x, d.pos.y, d.pos.z, 1.4, 24, 17, 26, k); this.glow(d.pos.x, d.pos.y, d.pos.z, 8, 2, 1.2, 2.6, k); }
      }
      for (const e of this.deb) if (e.on) {
        e.t += dt; if (e.t > e.life || e.y < 0) { e.on = 0; continue; } const k = exp(-0.35 * dt); e.vx *= k; e.vy = e.vy * k - 9.8 * dt; e.vz *= k; e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
        const j = this.p(CHUNK, e.x, e.y, e.z, 0, 0, 0, 1e-5, 0.32, 0.32, 0.05, 0.05, 0.05, 1); this.rot[j] = e.t * 14 + e.life * 9; this.fi[j] = 0; if (e.t < e.life * 0.6) this.glow(e.x, e.y, e.z, 0.9 + e.fire, 12, 5, 1.2);
        e.acc += dt * 26 * lod; while (e.acc > 1) { e.acc -= 1; const q = this.puff(e.x, e.y, e.z, e.vx * 0.08 + rnd(1), e.vy * 0.08 + rnd(1), e.vz * 0.08 + rnd(1), 1.5 + random() * 1.4, 0.55, 2.6, 0.09 + random() * 0.05, 0.5, 0.6, 0.6); this.axis(q, this._d.set(e.vx, e.vy, e.vz), 1.5); if (e.t < e.life * 0.55) { this.heat[q] = 0.95; this.hl[q] = 0.28; this.fi[q] = 0.01; } }
      }
    }
    this.write(C); this.writeRibbons(C, dt); this.writeTracers(sim, C); this.writeBolts(sim, C);
  }
  step(dt) {
    const o = this.order, n = this.n; let m = 0; for (let q = 0; q < n; q++) {
      const i = o[q], a = (this.age[i] += dt); if (a >= this.life[i] && dt > 0) { this.free[this.nf++] = i; continue; } o[m++] = i;
      const k = this.dr[i] ? exp(-this.dr[i] * dt) : 1; this.vx[i] *= k; this.vy[i] = this.vy[i] * k + this.gr[i] * dt; this.vz[i] *= k; this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.z[i] += this.vz[i] * dt; this.rot[i] += this.rv[i] * dt; if (this.gr[i] < -4 && this.y[i] < 0) { this.y[i] = 0; this.vy[i] = 0; }
    } this.n = m;
  }
  fogAt(d) { const f = min(sqrt(d / 40000), 1) * 63, i = f | 0; return lerp(this.fogT[i], this.fogT[min(i + 1, 63)], f - i); }
  write(C) {
    const o = this.order, n = this.n, K = this.key, B = this.pb.array; for (let q = 0; q < n; q++) { const i = o[q], a = this.x[i] - C.x, b = this.y[i] - C.y, c = this.z[i] - C.z; K[i] = a * a + b * b + c * c; }
    for (const gap of [301, 57, 13, 4, 1]) for (let q = gap; q < n; q++) { const i = o[q], k = K[i]; let j = q; while (j >= gap && K[o[j - gap]] < k) { o[j] = o[j - gap]; j -= gap; } o[j] = i; } // far to near; almost sorted already
    let w = 0; for (let q = 0; q < n; q++) {
      const i = o[q], life = this.life[i], t = life < 1e-3 ? 0 : this.age[i] / life, ty = this.ty[i], d = sqrt(K[i]), sm = ty < 4, s = lerp(this.s0[i], this.s1[i], 1 - (1 - t) * (1 - t)); let al = this.al[i] * (this.fi[i] ? clamp(this.age[i] / this.fi[i]) : 1) * this.fogAt(d), ht = 0;
      if (sm) { if (t > 0.25) al *= 1 - ((t - 0.25) / 0.75) ** 1.4; if (this.heat[i]) ht = this.heat[i] * max(0, 1 - this.age[i] / this.hl[i]); } else if (ty !== CHUNK && life > 1e-3) al *= (1 - t) * (1 - t);
      const sv = this.sv[i]; B[w] = this.x[i] - C.x; B[w + 1] = this.y[i] - C.y; B[w + 2] = this.z[i] - C.z; B[w + 3] = s; B[w + 4] = this.ex[i] + this.vx[i] * sv; B[w + 5] = this.ey[i] + this.vy[i] * sv; B[w + 6] = this.ez[i] + this.vz[i] * sv; B[w + 7] = this.rot[i];
      B[w + 8] = this.r[i]; B[w + 9] = this.g[i]; B[w + 10] = this.b[i]; B[w + 11] = al; B[w + 12] = ht; B[w + 13] = ty; B[w + 14] = max(0.4, s * 0.7); B[w + 15] = sm ? t : 0; w += STRIDE;
    }
    this.pm.geometry.instanceCount = n; this.pm.visible = n > 0 || !!(this.sim && this.sim.orbital); this.pm.position.copy(C); if (n) { this.pb.clearUpdateRanges(); this.pb.addUpdateRange(0, w); this.pb.needsUpdate = true; }
  }
  writeRibbons(C, dt) {
    const p = this.rp.array, d = this.rd.array, a = this.rw.array, G = this.rm.geometry, ix = G.index.array; let v = 0, w = 0; for (const r of this.rib) {
      if (!r.owner) continue; let dead = 0; for (let i = 0; i < r.n; i++) { r.A[i] += dt; if (r.A[i] > r.life && dead === i) dead++; } if (dead) { r.P.copyWithin(0, dead * 3, r.n * 3); r.A.copyWithin(0, dead, r.n); r.I.copyWithin(0, dead, r.n); r.D.copyWithin(0, dead, r.n); r.n -= dead; } if (!r.n) { r.owner = null; r.live = false; continue; } if (r.n < 2) continue;
      const P = r.P, n = r.n; for (let i = 0; i < n; i++) {
        const j = i * 3, h = min(i + 1, n - 1) * 3, l = max(i - 1, 0) * 3; let dx = P[h] - P[l], dy = P[h + 1] - P[l + 1], dz = P[h + 2] - P[l + 2]; const L = sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= L; dy /= L; dz /= L; const x = P[j] - C.x, y = P[j + 1] - C.y, z = P[j + 2] - C.z, t = r.A[i] / r.life, wd = lerp(r.w0, r.w1, sqrt(t)), al = i ? r.I[i] * (1 - t) * (1 - t * 0.5) * this.fogAt(sqrt(x * x + y * y + z * z)) : 0;
        for (let s = -1; s < 2; s += 2) { p[v * 3] = x; p[v * 3 + 1] = y; p[v * 3 + 2] = z; d[v * 3] = dx; d[v * 3 + 1] = dy; d[v * 3 + 2] = dz; a[v * 4] = s; a[v * 4 + 1] = wd; a[v * 4 + 2] = al; a[v * 4 + 3] = r.D[i]; v++; } if (i) { const q = v - 4; ix[w++] = q; ix[w++] = q + 1; ix[w++] = q + 2; ix[w++] = q + 1; ix[w++] = q + 3; ix[w++] = q + 2; }
      }
    }
    this.rm.visible = w > 0; this.rm.position.copy(C); G.setDrawRange(0, w); if (w) for (const [b, k] of [[this.rp, v * 3], [this.rd, v * 3], [this.rw, v * 4], [G.index, w]]) { b.clearUpdateRanges(); b.addUpdateRange(0, k); b.needsUpdate = true; }
  }
  writeTracers(sim, C) {
    const b = sim && sim.bullets, B = this.tb.array; let n = 0; if (b) for (let i = 0; i < b.n && n < this.tn; i++) { const w = n * 8, ag = b.age ? b.age[i] : 1, k = 0.02 * min(1, ag / 0.02 + 0.15); B[w] = b.x[i] - C.x; B[w + 1] = b.y[i] - C.y; B[w + 2] = b.z[i] - C.z; B[w + 3] = clamp(2.2 - ag * 0.7, 0.35, 1); B[w + 4] = b.vx[i] * k; B[w + 5] = b.vy[i] * k; B[w + 6] = b.vz[i] * k; B[w + 7] = b.team ? b.team[i] : 0; n++; }
    this.tm.geometry.instanceCount = n; this.tm.visible = n > 0; this.tm.position.copy(C); if (n) { this.tb.clearUpdateRanges(); this.tb.addUpdateRange(0, n * 8); this.tb.needsUpdate = true; }
  }
  writeBolts(sim, C) {
    const O = sim && sim.orbital, B = this.bb.array; let n = 0; if (O) for (const s of O.bolts) { if (n >= 64) break; const w = n * 8, q = sim.player.pos, V = s.vel.length(), L = min(BOLT.len, max(s.age, 0.016) * V) / V; B[w] = q.x - C.x + s.rel.x; B[w + 1] = q.y - C.y + s.rel.y; B[w + 2] = q.z - C.z + s.rel.z; B[w + 3] = min(0.999, clamp((BOLT.life - s.age) * 4)); B[w + 4] = s.vel.x * L; B[w + 5] = s.vel.y * L; B[w + 6] = s.vel.z * L; B[w + 7] = 0; n++; }
    const T = sim && sim.battle; if (T && T.active) for (const s of T.bolts) { if (n >= 160) break; const w = n * 8, V = s.vel.length(), L = min(s.foe ? 17 : 26, max(s.age, 0.016) * V) / V; B[w] = s.pos.x - C.x; B[w + 1] = s.pos.y - C.y; B[w + 2] = s.pos.z - C.z; B[w + 3] = Math.floor(s.big * 2) + min(0.999, clamp((s.life - s.age) * 4)); B[w + 4] = s.vel.x * L; B[w + 5] = s.vel.y * L; B[w + 6] = s.vel.z * L; B[w + 7] = s.hue; n++; }
    this.bm.geometry.instanceCount = n; this.bm.visible = !!O; this.bm.position.copy(C); if (n) { this.bb.clearUpdateRanges(); this.bb.addUpdateRange(0, n * 8); this.bb.needsUpdate = true; }
  }
  dispose() { for (const m of [this.pm, this.tm, this.bm, this.rm]) { m.geometry.dispose(); m.material.dispose(); } this.tex.dispose(); this.dummy.dispose(); }
}

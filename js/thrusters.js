// Small attitude thrusters for the ships that leave the air. Each nozzle fires when its push helps with what the ship was asked
// to do (p.jets: pitch, yaw left, roll right, right, up, forward), so what you see is what turns and slides the ship.
import * as THREE from 'three';

// [x, y, z] of the nozzle and the direction the exhaust leaves, body axes: right, up, back. Left and right are mirrored.
const RAVEN = [
  [[1.02, -0.05, -8.0], [1, 0.12, 0]], [[0.42, 0.50, -8.3], [0.1, 1, -0.1]], [[0.42, -0.86, -8.2], [0.1, -1, -0.1]], [[0.62, -0.12, -9.3], [0.35, 0.1, -1]],
  [[1.62, 0.3, 6.75], [1, 0.22, 0.1]], [[0.95, 0.92, 6.6], [0.12, 1, 0]], [[0.95, -0.7, 6.6], [0.12, -1, 0]],
  [[4.9, -0.28, 4.6], [0, 1, 0]], [[4.9, -0.66, 4.6], [0, -1, 0]],
];
const ZOOM = [
  [[0.36, -0.1, -5.9], [1, 0, 0]], [[0.08, 0.26, -5.9], [0, 1, 0]], [[0.08, -0.52, -5.9], [0, -1, 0]],
  [[0.6, 0.05, 6.2], [1, 0, 0]], [[0.12, 0.6, 6.2], [0, 1, 0]], [[0.12, -0.6, 6.2], [0, -1, 0]], [[3.2, -0.14, 2.2], [0, 1, 0]], [[3.2, -0.36, 2.2], [0, -1, 0]],
];
const SETS = { raven: [RAVEN, 3.6, 0.5], zoom: [ZOOM, 2.4, 0.32] };

const VS = `attribute vec3 aPos, aDir; attribute float aI, aSeed; uniform vec2 uSize; uniform float uTime; varying vec2 vQ; varying float vI;
void main(){ vI = aI; vQ = position.xy; if ( aI < .02 ) { gl_Position = vec4( 2., 2., 2., 1. ); return; }
  float f = .88 + .12 * sin( uTime * 83. + aSeed * 9. ), L = uSize.x * ( .35 + .65 * aI ) * f, u = position.y;
  vec3 c = ( modelViewMatrix * vec4( aPos + aDir * u * L, 1. ) ).xyz, d = normalize( mat3( modelViewMatrix ) * aDir ), s = cross( normalize( c ), d ); float l = length( s ); s = l > 1e-3 ? s / l : vec3( 1., 0., 0. );
  c += s * position.x * uSize.y * ( .30 + 1.0 * u ) * ( .7 + .3 * aI ); gl_Position = projectionMatrix * vec4( c, 1. ); }`;
const FS = `uniform float uGain; varying vec2 vQ; varying float vI;
void main(){ float x = abs( vQ.x ), u = vQ.y, a = pow( max( 1. - x, 0. ), 1.6 ) * pow( 1. - u, 1.7 ) * smoothstep( 0., .04, u ), k = pow( max( 1. - x * 1.8, 0. ), 2. ) * pow( 1. - u, 5. );
  gl_FragColor = vec4( ( vec3( .62, .80, 1. ) * a * 4. + vec3( 1., .97, .92 ) * k * 16. ) * min( vI * 1.4, 1. ) * uGain, 0. ); }`;

export const hasThrusters = (kind) => kind in SETS;
/** `object` is separate from the ship's model, because the nose jets are also seen from the cockpit. */
export function createThrusters(kind) {
  const [set, len, wide] = SETS[kind], N = []; for (const [p, d] of set) for (const s of [1, -1]) N.push([[p[0] * s, p[1], p[2]], new THREE.Vector3(d[0] * s, d[1], d[2]).normalize().toArray()]);
  const n = N.length, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = n;
  g.setAttribute('aPos', new THREE.InstancedBufferAttribute(new Float32Array(N.flatMap((q) => q[0])), 3)); g.setAttribute('aDir', new THREE.InstancedBufferAttribute(new Float32Array(N.flatMap((q) => q[1])), 3)); g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(N.map((_, i) => i * 1.7)), 1));
  const I = new THREE.InstancedBufferAttribute(new Float32Array(n), 1); I.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aI', I);
  // what each nozzle does to the ship: push the other way, and a turn about the middle. Turning is scaled so that the best nozzle for each axis counts as 1.
  const K = N.map(([p, d]) => { const f = d.map((v) => -v), t = [p[1] * f[2] - p[2] * f[1], p[2] * f[0] - p[0] * f[2], -(p[0] * f[1] - p[1] * f[0])]; return [t[0], t[1], t[2], f[0], f[1], -f[2]]; }), top = [0, 1, 2].map((i) => Math.max(...K.map((k) => Math.abs(k[i])))); for (const k of K) for (let i = 0; i < 3; i++) { k[i] /= top[i]; if (Math.abs(k[i]) < 0.35) k[i] = 0; }
  const u = { uSize: { value: new THREE.Vector2(len, wide) }, uTime: { value: 0 }, uGain: { value: 1 } }, m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  const object = new THREE.Mesh(g, m); object.frustumCulled = false; object.renderOrder = 6; object.visible = false;
  return { object, level: I.array, update(dt, p, env) {
    const J = p.jets, a = I.array; let any = false; u.uTime.value = (u.uTime.value + dt) % 60; u.uGain.value = Math.min(1.2, Math.max(0.2, 1 / ((env && env.exposure) || 1)));
    // turning comes first: a slide the other way never cancels it
    for (let i = 0; i < n; i++) { const k = K[i]; let v = 0; if (J && p.alive !== false) { const r = k[0] * J[0] + k[1] * J[1] + k[2] * J[2], s = k[3] * J[3] + k[4] * J[4] + k[5] * J[5]; v = Math.max(r, s + Math.min(r, 0)); } v = Math.min(1, Math.max(0, v * 1.7 - 0.06)); a[i] += (v - a[i]) * (1 - Math.exp(-dt * (v > a[i] ? 40 : 18))); if (a[i] > 0.02) any = true; }
    I.needsUpdate = true; object.visible = any; object.position.copy(p.pos); object.quaternion.copy(p.quat);
  }, dispose() { g.dispose(); m.dispose(); object.removeFromParent(); } };
}

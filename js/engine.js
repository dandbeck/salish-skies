// Frame pipeline: opaque HDR -> volumetrics -> air/cloud composite -> effects -> cockpit -> bloom -> tonemap.
import * as THREE from 'three';
import { bakeSea } from './sea-bake.js';
import { Globe, EARTH } from './globe.js';
import { SEA_RAYS, SEA_COMP } from './seascape.js';
import { Splash } from './splash.js';
import { COMMON, FSQ, SKY_LUT, NOISE3, NOISE2, SHADE_H, CLOUDS, RESOLVE, COMPOSITE, DOWN, UP, FINAL } from './shaders.js';

export const QUALITY = {
  low: { lod: .95, aniso: 2, treeR: 1000, treeCells: 15, treeLod: 1, houseR: 2000, polyR: 11000, shadows: false, hillReflect: false, samples: 0, cs: .25, STEPS: 26, LSTEPS: 2, SHAFT: 6, maxQuads: 48, net: 3, dpr: 1.35, minScale: .6 },
  med: { lod: 1.25, aniso: 4, treeR: 1700, treeCells: 18, treeLod: 1, houseR: 3300, polyR: 17000, shadows: true, hillReflect: true, samples: 0, cs: .34, STEPS: 40, LSTEPS: 3, SHAFT: 9, maxQuads: 80, net: 4, dpr: 1.5, minScale: .6 },
  high: { lod: 1.6, aniso: 8, treeR: 2600, treeCells: 21, treeLod: 2, houseR: 5200, polyR: 26000, shadows: true, hillReflect: true, samples: 4, cs: .5, STEPS: 64, LSTEPS: 4, SHAFT: 14, maxQuads: 130, net: 6, dpr: 2, minScale: .55 },
};
export const TIMES = {
  golden: { name: 'Golden hour', az: 262, el: 11, exp: 1.5, cover: .47, mie: 1.05e-5 },
  day: { name: 'Midday', az: 195, el: 48, exp: .74, cover: .45, mie: 6e-6 },
  morning: { name: 'Morning haze', az: 98, el: 15, exp: 1.35, cover: .42, mie: 2.4e-5 },
  sunset: { name: 'Sunset', az: 285, el: 3.2, exp: 2.2, cover: .5, mie: 1.1e-5 },
  dusk: { name: 'Blue hour', az: 298, el: -3.4, exp: 16, cover: .4, mie: 1.1e-5 },
};
const HF = THREE.HalfFloatType, V3 = THREE.Vector3, ZERO = new V3();
export class Engine {
  constructor(canvas, qn) {
    const q = this.q = QUALITY[qn]; this.qn = qn;
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    r.autoClear = false; r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.info.autoReset = false; r.sortObjects = true;
    this.maxHF = r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float');
    this.u = { uCam: { value: new V3() }, uSunDir: { value: new V3(0, 1, 0) }, uSunE: { value: new V3() }, uSkyE: { value: new V3() }, uSky: { value: null }, uWeather: { value: null }, uShadeH: { value: null }, uNoise: { value: null }, uWave: { value: null }, uH: { value: null }, uOver: { value: null }, uTime: { value: 0 }, uCover: { value: .45 }, uMie: { value: 1.2e-5 }, uNight: { value: 0 }, uDip: { value: 0 }, uDipT: { value: 0 }, uHi: { value: 0 }, uExpo: { value: 1 }, uWind: { value: 1 }, uSM: { value: null }, uSMat: { value: new THREE.Matrix4() }, uSMon: { value: 0 }, uRw: { value: [0, 1, 2].map(() => new THREE.Vector4()) }, uRwW: { value: [0, 1, 2].map(() => new THREE.Vector2()) }, uRip: { value: null }, uRipPx: { value: 1 / 256 }, uRipO: { value: new THREE.Vector4() } };
    this.objects = new THREE.Scene(); this.sun = new THREE.DirectionalLight(0xffffff, 1); this.objects.add(this.sun, this.sun.target);
    this.cockpitScene = new THREE.Scene(); this.csun = new THREE.DirectionalLight(0xffffff, 1); this.cockpitScene.add(this.csun, this.csun.target); this.cockCam = new THREE.PerspectiveCamera(60, 1, .02, 40);
    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.fsMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.fsMesh.frustumCulled = false; this.fsScene = new THREE.Scene(); this.fsScene.add(this.fsMesh);
    this.globe = new Globe(this, qn === 'low');
    const m = (fs, un = {}, d = {}) => new THREE.ShaderMaterial({ vertexShader: FSQ, fragmentShader: fs, uniforms: un, defines: d, depthTest: false, depthWrite: false });
    const v = x => ({ value: x }), U = this.u, M4 = () => v(new THREE.Matrix4()), V2 = () => v(new THREE.Vector2());
    this.mSky = m(COMMON + SKY_LUT, { ...U, uSunI: v(20), uSky: v(null) }); this.uInv = M4(); this.uNF = V2();
    this.mCloud = m('#define FRAG\n' + COMMON + CLOUDS, { ...U, uDepth: v(null), uN3: v(null), uInvPR: this.uInv, uNF: this.uNF, uFrame: v(0), uRes: V2() }, { STEPS: q.STEPS, LSTEPS: q.LSTEPS, SHAFT: q.SHAFT, STEPMIN: q.STEPS > 50 ? '75.' : '110.' });
    this.mRes = m(RESOLVE, { uCur: v(null), uAux: v(null), uHist: v(null), uHistAux: v(null), uInvPR: this.uInv, uPrevVP: M4(), uDCam: v(new V3()), uRes: V2(), uReset: v(1) });
    this.mComp = m(COMMON + COMPOSITE(EARTH), { ...U, uColor: v(null), uDepth: v(null), uCl: v(null), uClAux: v(null), uInvPR: this.uInv, uNF: this.uNF, uLRes: V2(), uSunDisc: v(1), uPR: M4() }, q.hillReflect ? { SSR: 1 } : {});
    this.mDown = m(DOWN, { uT: v(null), uCk: v(null), uCkOn: v(0), uPx: V2(), uFirst: v(0) }); this.mUp = m(UP, { uT: v(null), uB: v(null), uPx: V2(), uK: v(1) });
    this.mFinal = m(FINAL, { uT: v(null), uBloom: v(null), uCk: v(null), uCkOn: v(0), uDepth: v(null), uCl: v(null), uPx: V2(), uSunUV: V2(), uExp: v(1), uFX: v(q.samples ? 0 : 1), uUp: v(0), uTime: v(0), uSunVis: v(0), uG: v(.012), uAspect: v(1), uHit: v(0), uSunCol: v(new V3()), uWash: v(0), uLens: v(0), uLensT: v(0), uNoise: U.uNoise });
    this.bakeNoise(); this.skyRT = new THREE.WebGLRenderTarget(256, 128, { type: HF, depthBuffer: false }); this.skyRT.texture.wrapS = THREE.RepeatWrapping; U.uSky.value = this.skyRT.texture;
    this.shadeRT = new THREE.WebGLRenderTarget(1024, 1024, { type: HF, format: THREE.RGBAFormat, depthBuffer: false }); U.uShadeH.value = this.shadeRT.texture;
    if (q.shadows) { const d = new THREE.DepthTexture(2048, 2048, THREE.UnsignedIntType); d.minFilter = d.magFilter = THREE.NearestFilter; this.smRT = new THREE.WebGLRenderTarget(2048, 2048, { depthTexture: d }); U.uSM.value = d; this.smCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 6000); }
    this.scale = 1; this.frame = 0; this.skyAlt = -1e9; this.prevVP = new THREE.Matrix4(); this.prevCam = new V3(); this.reset = 2; this.pmrem = new THREE.PMREMGenerator(r);
    this.envMat = new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: '#define FRAG\n' + COMMON + 'varying vec3 d; void main(){ vec3 q=normalize(d); vec3 s=min(sky(normalize(vec3(q.x,max(q.y,0.01),q.z))),vec3(12.)); vec3 g=(uSunE*max(uSunDir.y,0.)+uSkyE)*vec3(.028,.038,.036)+uSkyE*.03; gl_FragColor=vec4(mix(g,s,smoothstep(-.06,.04,q.y)),1.); }', uniforms: { ...U } });
    this.globe.loadStars();
    this.envScene = new THREE.Scene(); this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), this.envMat));
  }
  /** Red light from the laser cannons on the ship and in its cockpit. Made before the models are first drawn, because adding a light rebuilds their shaders. */
  laserLights(on) {
    if (on && !this.las && this.qn !== 'low') { const L = (s, d) => { const l = new THREE.PointLight(0xff1a08, 0, d, 2); s.add(l); return l; }; this.las = { l: [L(this.objects, 38), L(this.objects, 38)], c: L(this.cockpitScene, 30), k: 0 }; }
    else if (!on && this.las) { for (const l of [...this.las.l, this.las.c]) { l.removeFromParent(); l.dispose(); } this.las = null; }
  }
  /** Rises and falls gently on purpose: rapid fire must not turn into a hard red strobe. */
  laserGlow(dt, p, mount) {
    const S = this.las; if (!S) return; S.k *= Math.exp(-dt * 4); S.s = (S.s || 0) + (S.k - (S.s || 0)) * (1 - Math.exp(-dt * 16)); const e = S.s / Math.max(.6, this.exposure); S.l.forEach((l, i) => { l.intensity = e * 330; l.position.set(i ? mount[0] : -mount[0], mount[1] + .9, mount[2] - 1.2).applyQuaternion(p.quat).add(p.pos); }); S.c.intensity = e * 5; S.c.position.set(0, .9, -3.4).applyQuaternion(p.quat);
  }
  pass(mat, rt, layer) { this.fsMesh.material = mat; this.r.setRenderTarget(rt, layer); this.r.render(this.fsScene, this.fsCam); }
  bakeNoise() {
    const n = this.qn === 'low' ? 48 : 80, rt = new THREE.WebGL3DRenderTarget(n, n, n, { depthBuffer: false }); const t = rt.texture; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter;
    const m = new THREE.ShaderMaterial({ vertexShader: FSQ, fragmentShader: NOISE3, uniforms: { uZ: { value: 0 } }, depthTest: false }); for (let i = 0; i < n; i++) { m.uniforms.uZ.value = (i + .5) / n; this.pass(m, rt, i); } this.mCloud.uniforms.uN3.value = t;
    const m2 = new THREE.ShaderMaterial({ vertexShader: FSQ, fragmentShader: NOISE2, uniforms: { uMode: { value: 0 } }, depthTest: false });
    ['uWeather', 'uNoise', 'uWave'].forEach((k, i) => { if (i === 2) { this.u[k].value = this.seaTex(); return; } const s = i === 1 ? 256 : 512, r = new THREE.WebGLRenderTarget(s, s, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: i ? 4 : 1 }); r.texture.wrapS = r.texture.wrapT = THREE.RepeatWrapping; m2.uniforms.uMode.value = i; this.pass(m2, r); this.u[k].value = r.texture; });
  }
  setTime(name, cover) {
    const t = this.time = { ...TIMES[name] }; this.timeName = name; if (cover != null) t.cover = cover; const a = t.az * Math.PI / 180, e = t.el * Math.PI / 180, U = this.u; U.uSunDir.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); U.uCover.value = t.cover; U.uMie.value = t.mie; this.exposure = this.exposure0 = t.exp; this.globe.setSun(U.uSunDir.value);
    U.uNight.value = THREE.MathUtils.clamp(1 - (t.el - 1) / 8, 0, 1) * (t.el < 6 ? 1 : 0); 
    const am = 1 / (Math.max(Math.sin(e), -.02) + .15 * Math.pow(Math.max(t.el, -3) + 3.885, -1.253)), k = t.el < -1 ? 0 : Math.min(1, (t.el + 1) / 2), tau = [5.8e-6 * 8000 + .02, 13.5e-6 * 8000 + .055, 33.1e-6 * 8000 + .003].map(x => x + t.mie * 1.1 * 1100);
    U.uSunE.value.set(...tau.map(x => 20 * k * Math.exp(-x * Math.min(am, 38)))); this.tau = tau; this.skyAlt = -1e9; this.shadeDirty = true; this.reset = 2;
  }
  updateSky(alt) {
    const U = this.u, sd = U.uSunDir.value, fresh = this.skyAlt < -1e8, turn = this.lutSun ? this.lutSun.angleTo(sd) : 9;
    { const d = Math.acos(6371000 / (6371000 + Math.max(0, alt))), t = Math.min(1, Math.max(0, (alt - 8000) / 12000)); U.uDipT.value = d; U.uDip.value = d * t * t * (3 - 2 * t); }
    if (!fresh && Math.abs(alt - this.skyAlt) < 60 + alt * .03 && turn < .004) return; const big = Math.abs(alt - (this.envAlt ?? -1e9)) > Math.max(1500, alt * .3) || fresh || !this.envSun || this.envSun.angleTo(sd) > .12; const r = this.r;
    if (fresh && alt > 6000) { const y = U.uCam.value.y, d = U.uDip.value, h = U.uHi.value; U.uCam.value.y = 500; U.uDip.value = U.uHi.value = 0; this.skyAlt = alt; this.pass(this.mSky, this.skyRT); this.irradiance(); U.uCam.value.y = y; U.uDip.value = d; U.uHi.value = h; }
    this.skyAlt = alt; this.lutSun = (this.lutSun || new V3()).copy(sd); this.pass(this.mSky, this.skyRT);
    if (!big) return; this.envAlt = alt; this.envSun = (this.envSun || new V3()).copy(sd); if (alt <= 6000) this.irradiance();
    const old = this.env; this.env = this.pmrem.fromScene(this.envScene, 0, .1, 100); this.objects.environment = this.cockpitScene.environment = this.env.texture; old?.dispose();
    // sunlight on aircraft: whiter with height, and gone once the Earth is in the way
    const E = U.uSunE.value.clone(), hi = Math.min(1, alt / 12000); if (alt > 3000) { const el = Math.asin(sd.y) + U.uDipT.value, a = Math.exp(-alt / 8000), am = 1 / (Math.max(el, 0) + .03); this.tau.forEach((x, i) => { const v = 20 * Math.min(1, Math.max(0, el / .02 + .3)) * Math.exp(-x * a * Math.min(am, 38)); E.setComponent(i, E.getComponent(i) * (1 - hi) + v * hi); }); }
    const mx = Math.max(E.x, E.y, E.z, 1e-3); for (const l of [this.sun, this.csun]) { l.color.setRGB(E.x / mx, E.y / mx, E.z / mx); l.intensity = mx; }
    this.sunColor = new THREE.Color(E.x, E.y, E.z); this.ambColor = new THREE.Color().setRGB(...U.uSkyE.value.toArray());
  }
  irradiance() {
    const r = this.r;
    // sky irradiance from the LUT itself
    let ok = false; try { const b = new Uint16Array(256 * 64 * 4); r.readRenderTargetPixels(this.skyRT, 0, 64, 256, 64, b); let s = [0, 0, 0]; for (let y = 0; y < 64; y++) { const v = (y + .5) / 64, el = v * v * Math.PI / 2, dv = 2 * v / 64 * Math.PI / 2, w = Math.sin(el) * Math.cos(el) * dv * (2 * Math.PI / 64); for (let x = 0; x < 256; x += 4) { const i = (y * 256 + x) * 4; for (let c = 0; c < 3; c++) s[c] += Math.min(THREE.DataUtils.fromHalfFloat(b[i + c]), 14) * w; } } if (s[2] > 1e-4 && isFinite(s[0] + s[1] + s[2])) { this.u.uSkyE.value.set(...s); ok = true; } } catch { }
    if (!ok) { const k = Math.max(.02, this.u.uSunDir.value.y); this.u.uSkyE.value.set(1.2, 1.8, 3).multiplyScalar(Math.sqrt(k)); }
  }
  resize(w, h, dpr) {
    this.vw = w; this.vh = h; this.dpr = Math.min(dpr, this.q.dpr); this.alloc();
  }
  seaTex() {
    const n = this.qn === 'low' ? 256 : 512, f = bakeSea(n), F = THREE.DataUtils.toHalfFloat, d = new Uint16Array(n * n * 4), one = F(1); for (let i = 0; i < n * n; i++) { d[i * 4] = F(f.gx[i] * .009 + .5); d[i * 4 + 1] = F(f.gy[i] * .009 + .5); d[i * 4 + 2] = F(f.h[i] * .18 + .5); d[i * 4 + 3] = one; }
    const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat, THREE.HalfFloatType); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = n > 256 ? 8 : 4; t.needsUpdate = true; return t;
  }
  alloc() {
    const q = this.q, pr = this.dpr * this.scale; this.r.setPixelRatio(1); this.r.setSize(Math.max(2, Math.round(this.vw * this.dpr)), Math.max(2, Math.round(this.vh * this.dpr)), false);
    const W = this.W = Math.max(16, Math.round(this.vw * pr)), H = this.H_ = Math.max(16, Math.round(this.vh * pr)); for (const t of this.rts || []) t.dispose();
    const rt = (w, h, o = {}) => new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), { type: HF, depthBuffer: false, ...o }); const dt = new THREE.DepthTexture(W, H, THREE.FloatType); dt.minFilter = dt.magFilter = THREE.NearestFilter;
    this.main = rt(W, H, { depthBuffer: true, depthTexture: dt, samples: q.samples }); const lw = Math.ceil(W * q.cs), lh = Math.ceil(H * q.cs), mk = () => { const t = rt(lw, lh, { count: 2 }); return t; }; this.cl = mk(); this.hA = mk(); this.hB = mk(); this.lw = lw; this.lh = lh;
    this.comp = rt(W, H, { depthBuffer: true, samples: q.samples }); this.blo = []; let bw = W >> 1, bh = H >> 1; for (let i = 0; i < 6 && Math.min(bw, bh) > 6; i++) { this.blo.push([rt(bw, bh), rt(bw, bh)]); bw >>= 1; bh >>= 1; } { const f = Math.min(1, 2560 / (this.vw * this.dpr)); this.ck = rt(Math.round(this.vw * this.dpr * f), Math.round(this.vh * this.dpr * f), { depthBuffer: true, samples: 4 }); } this.rts = [this.ck, this.main, this.cl, this.hA, this.hB, this.comp, ...this.blo.flat()]; this.reset = 2;
  }
  shadows(world, cam) {
    const u = this.u; if (!this.smRT || u.uSunDir.value.y < .03 || cam.position.y > 3500) { u.uSMon.value = 0; return; } if (this.frame % 2 && this.smOK && !this.reset) { this.smMatrix(cam); return; }
    const R = this.smR = 1100, c = this.smCam, f = new V3(0, 0, -1).applyQuaternion(cam.quaternion); f.y = 0; f.normalize(); const gy = world.heightAt(cam.position.x, cam.position.z), ce = new V3(cam.position.x + f.x * R * .72, gy, cam.position.z + f.z * R * .72);
    c.left = c.bottom = -R; c.right = c.top = R; c.updateProjectionMatrix(); c.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(u.uSunDir.value, new V3(), new V3(0, 1, 0))); const iq = c.quaternion.clone().invert(), l = ce.clone().applyQuaternion(iq), tx = 2 * R / 2048; l.x = Math.round(l.x / tx) * tx; l.y = Math.round(l.y / tx) * tx; c.position.copy(l.applyQuaternion(c.quaternion)).addScaledVector(u.uSunDir.value, 3000); c.updateMatrixWorld(); c.matrixWorldInverse.copy(c.matrixWorld).invert();
    const sw = [], hid = []; for (const m of world.scene.children) { const d = world.depthMats.get(m.material); if (d) { sw.push([m, m.material]); m.material = d; } else if (m.visible) { hid.push(m); m.visible = false; } }
    this.r.setRenderTarget(this.smRT); this.r.clear(); this.r.render(world.scene, c); if (this.shadowObjs) this.r.render(this.objects, c); for (const [m, a] of sw) m.material = a; for (const m of hid) m.visible = true; this.smOK = true; u.uSMon.value = 1; this.smMatrix(cam);
  }
  smMatrix(cam) { const c = this.smCam; this.u.uSMat.value.copy(c.projectionMatrix).multiply(c.matrixWorldInverse).multiply(new THREE.Matrix4().makeTranslation(cam.position)); }
  render({ world, cam, fx, dt, cockpit, hit = 0, player = null }) {
    if (this.sea && this.under) { this.renderSea(world, cam, dt, cockpit, hit); return; }
    const r = this.r, u = this.u; r.info.reset(); this.frame++; u.uTime.value += dt; cam.updateMatrixWorld(); cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); u.uCam.value.copy(cam.position); this.globe.update(cam, player); this.updateSky(cam.position.y);
    if (this.shadeDirty && world.hTex) { this.shadeDirty = false; const m = new THREE.ShaderMaterial({ vertexShader: FSQ, fragmentShader: SHADE_H, uniforms: { uH: { value: world.hTex }, uSunDir: u.uSunDir }, depthTest: false }); this.pass(m, this.shadeRT); m.dispose(); }
    for (const l of [this.sun, this.csun]) { l.target.position.copy(l === this.sun ? cam.position : new V3()); l.position.copy(l.target.position).addScaledVector(u.uSunDir.value, 100); }
    const flat = !(player && player.far) && this.globe.dist < 9e5 && cam.position.y < 6.5e5; if (flat) world.update(cam); this.shadows(world, cam);
    r.setRenderTarget(this.main); r.setClearColor(0, 1); r.clear(); if (flat) r.render(world.scene, cam); if (this.sea?.life.visible) { this.sea.u.uAir.value = 1; r.render(this.sea.life, cam); } r.render(this.objects, cam);
    const rot = new THREE.Matrix4().extractRotation(cam.matrixWorldInverse), pr = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, rot); this.uInv.value.copy(pr).invert(); this.uNF.value.set(cam.near, cam.far); const depth = this.main.depthTexture;
    let c = this.mCloud.uniforms; c.uDepth.value = depth; c.uFrame.value = this.frame % 64; this.pass(this.mCloud, this.cl);
    c = this.mRes.uniforms; c.uCur.value = this.cl.textures[0]; c.uAux.value = this.cl.textures[1]; c.uHist.value = this.hA.textures[0]; c.uHistAux.value = this.hA.textures[1]; c.uPrevVP.value.copy(this.prevVP); c.uDCam.value.copy(cam.position).sub(this.prevCam); c.uRes.value.set(this.lw, this.lh); c.uReset.value = this.reset > 0 ? 1 : 0; this.pass(this.mRes, this.hB); [this.hA, this.hB] = [this.hB, this.hA]; this.prevVP.copy(pr); this.prevCam.copy(cam.position); if (this.reset) this.reset--;
    c = this.mComp.uniforms; c.uColor.value = this.main.texture; c.uDepth.value = depth; c.uCl.value = this.hA.textures[0]; c.uClAux.value = this.hA.textures[1]; c.uLRes.value.set(this.lw, this.lh); c.uPR.value.copy(pr); r.setRenderTarget(this.comp); r.clear(true, true, false); this.pass(this.mComp, this.comp); this.globe.draw(cam);
    if (fx) { fx.setDepth(depth, cam.near, cam.far, this.W, this.H_); r.setRenderTarget(this.comp); r.render(fx.scene, cam); }
    this.splash?.draw(cam, this.main.texture, depth, { rt: this.comp }, this.W, this.H_);
    this.finish(cam, cockpit, hit, rot, depth, false, dt);
  }
  /** Cockpit layer, bloom, tone mapping: the same above and below the surface. */
  finish(cam, cockpit, hit, rot, depth, under, dt) {
    const r = this.r, u = this.u;
    if (cockpit) { const k = this.cockCam; k.fov = cam.fov; k.aspect = cam.aspect; k.quaternion.copy(cam.quaternion); k.updateProjectionMatrix(); r.setRenderTarget(this.ck); r.setClearColor(0, 0); r.clear(); r.render(this.cockpitScene, k); r.setClearColor(0, 1); } // own full-resolution, multisampled layer
    // bloom
    let src = this.comp.texture, sw = this.W, sh = this.H_; this.blo.forEach((b, i) => { const d = this.mDown.uniforms; d.uT.value = src; d.uPx.value.set(1 / sw, 1 / sh); d.uFirst.value = i ? 0 : 1; d.uCk.value = this.ck.texture; d.uCkOn.value = cockpit ? 1 : 0; this.pass(this.mDown, b[0]); src = b[0].texture; sw = b[0].width; sh = b[0].height; }); for (let i = this.blo.length - 2; i >= 0; i--) { const p = this.mUp.uniforms; p.uT.value = src; p.uB.value = this.blo[i][0].texture; p.uPx.value.set(1 / sw, 1 / sh); this.pass(this.mUp, this.blo[i][1]); src = this.blo[i][1].texture; sw = this.blo[i][1].width; sh = this.blo[i][1].height; }
    const f = this.mFinal.uniforms, sp = u.uSunDir.value.clone().applyMatrix4(rot), vis = sp.z < 0 && !under; f.uT.value = this.comp.texture; f.uBloom.value = src; f.uCk.value = this.ck.texture; f.uCkOn.value = cockpit ? 1 : 0; f.uDepth.value = depth; f.uCl.value = this.hA.textures[0]; f.uPx.value.set(1 / this.W, 1 / this.H_); f.uExp.value = under ? 1 : this.exposure; f.uWash.value = this.wash || 0; f.uLens.value = under ? 0 : this.lens || 0; f.uLensT.value = this.lensT || 0; f.uUp.value = this.scale < .99 ? 1 : 0; f.uTime.value = u.uTime.value % 10; f.uHit.value = hit; f.uAspect.value = cam.aspect;
    let g = 0; if (vis) {
      sp.applyMatrix4(cam.projectionMatrix); f.uSunUV.value.set(sp.x * .5 + .5, sp.y * .5 + .5); const m = Math.max(Math.abs(sp.x), Math.abs(sp.y)), up = u.uSunDir.value.y + Math.sin(u.uDipT.value);
      g = f.uSunVis.value = Math.min(1, Math.max(0, (1.45 - m) / .45)) * Math.min(1, Math.max(0, up * 60 + .3)); const e = u.uSunE.value, k = this.sunColor, h = u.uHi.value; f.uSunCol.value.set(e.x + (k.r - e.x) * h, e.y + (k.g - e.y) * h, e.z + (k.b - e.z) * h).multiplyScalar(.10 * (1 + 4.5 * (1 - h))); g *= Math.max(0, 1 - m * .6);
    } else f.uSunVis.value = 0; this.dazzle = (this.dazzle || 0) + (g - (this.dazzle || 0)) * Math.min(1, dt * 3); f.uExp.value *= 1 - .3 * this.dazzle;   // eyes narrow when the sun is in view
    this.pass(this.mFinal, null);
  }
  makeSea() {
    const S = this.sea, q = this.q;
      const v = (x) => ({ value: x }), m = (fs, un, d) => new THREE.ShaderMaterial({ vertexShader: FSQ, fragmentShader: '#define FRAG\n' + fs, uniforms: { ...S.u, uInvPR: this.uInv, uNF: this.uNF, uDepth: v(null), ...un }, defines: d, depthTest: false, depthWrite: false });
      this.mRays = m(SEA_RAYS, { uFrame: v(0) }, { RAYS: q.STEPS > 50 ? 26 : q.STEPS > 30 ? 18 : 12 }); this.mSea = m(SEA_COMP, { uColor: v(null), uClAux: v(null), uLRes: v(new THREE.Vector2()) }, {});
      const e = new THREE.Scene(); e.add(new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying vec3 d; void main(){ float y=normalize(d).y; vec3 c=mix(vec3(.03,.10,.16),vec3(.16,.50,.62),smoothstep(-.7,.4,y)); c+=vec3(1.1,1.6,1.7)*smoothstep(.66,.95,y); gl_FragColor=vec4(c,1.); }' }))); this.seaEnv = this.pmrem.fromScene(e, 0, .1, 100);
  }
  /** Get ready to dive: called while loading. */
  warmSea(cam) { if (!this.mSea) this.makeSea(); this.sea.warm(this.r, cam); this.splash?.warm(this.r, cam); for (const m of [this.mRays, this.mSea]) { this.fsMesh.material = m; this.r.compile(this.fsScene, this.fsCam); } }
  /** One frame with the camera under water. The land, sky and clouds are not drawn at all; seascape.js has everything in view. */
  renderSea(world, cam, dt, cockpit, hit) {
    const r = this.r, u = this.u, S = this.sea, q = this.q; r.info.reset(); this.frame++; u.uTime.value += dt; cam.near = .5; cam.far = 1400; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); u.uCam.value.copy(cam.position); this.updateSky(2); if (this.frame % 4 === 0) world.update(cam);     // keep the land ready for the way out
    if (!this.mSea) this.makeSea();
    const O = this.objects, CK = this.cockpitScene, keep = [O.environment, this.sun.color.clone(), this.sun.intensity], U = S.u, T = (k) => Math.exp(Math.min(cam.position.y, 0) * U.uKd.value[{ r: 'x', g: 'y', b: 'z' }[k]]), L = U.uSeaL.value, deep = .06 + .94 * T('g') * U.uSeaT.value; O.environment = CK.environment = this.seaEnv.texture; O.environmentIntensity = CK.environmentIntensity = deep;
    for (const l of [this.sun, this.csun]) { l.color.setRGB(Math.max(T('r'), .02), T('g'), T('b')); l.intensity = L.y * 2.6; l.target.position.copy(l === this.sun ? cam.position : ZERO); l.position.copy(l.target.position).addScaledVector(U.uSeaSun.value, 100); }
    U.uAir.value = 0; r.setRenderTarget(this.main); r.setClearColor(0, 1); r.clear(); r.render(S.scene, cam); if (S.life.visible) r.render(S.life, cam); r.render(O, cam);
    const rot = new THREE.Matrix4().extractRotation(cam.matrixWorldInverse), pr = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, rot), depth = this.main.depthTexture; this.uInv.value.copy(pr).invert(); this.uNF.value.set(cam.near, cam.far);
    let c = this.mRays.uniforms; c.uDepth.value = depth; c.uFrame.value = this.frame % 64; this.pass(this.mRays, this.cl);
    c = this.mRes.uniforms; c.uCur.value = this.cl.textures[0]; c.uAux.value = this.cl.textures[1]; c.uHist.value = this.hA.textures[0]; c.uHistAux.value = this.hA.textures[1]; c.uPrevVP.value.copy(this.prevVP); c.uDCam.value.copy(cam.position).sub(this.prevCam); c.uRes.value.set(this.lw, this.lh); c.uReset.value = this.reset > 0 ? 1 : 0; this.pass(this.mRes, this.hB); [this.hA, this.hB] = [this.hB, this.hA]; this.prevVP.copy(pr); this.prevCam.copy(cam.position); if (this.reset) this.reset--;
    c = this.mSea.uniforms; c.uColor.value = this.main.texture; c.uDepth.value = depth; c.uClAux.value = this.hA.textures[1]; c.uLRes.value.set(this.lw, this.lh); this.pass(this.mSea, this.comp);
    S.setPost(depth, cam, this.W, this.H_); r.setRenderTarget(this.comp); r.render(S.post, cam); this.splash?.draw(cam, this.main.texture, depth, { rt: this.comp, below: true }, this.W, this.H_); this.finish(cam, cockpit, hit, rot, depth, true, dt);
    [O.environment, , this.sun.intensity] = keep; CK.environment = keep[0]; this.csun.intensity = keep[2]; this.sun.color.copy(keep[1]); this.csun.color.copy(keep[1]); O.environmentIntensity = CK.environmentIntensity = 1;
  }
  adapt(ms) { // keep frame rate by trading resolution
    this.ema = this.ema ? this.ema * .95 + ms * .05 : ms; this.adT = (this.adT || 0) + 1; if (this.adT < 90) return; const s = this.scale; if (this.ema > 24 && s > this.q.minScale) this.scale = Math.max(this.q.minScale, s - .1); else if (this.ema < 14.5 && s < 1) this.scale = Math.min(1, s + .1); if (s !== this.scale) { this.alloc(); this.ema = 0; } this.adT = this.ema ? 60 : 0;
  }
}

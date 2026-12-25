// The Earth beyond the map, and the stars. NASA Blue Marble / Black Marble imagery, stars to magnitude 6 (d3-celestial).
import * as THREE from 'three';
import { mapFrame, transport, frameOf, LAT0 } from './sim-space.js';
import { COMMON } from './shaders.js';

const DATA = new URL('../data/earth/', import.meta.url).href, D = Math.PI / 180;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const blank = () => { const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); t.needsUpdate = true; return t; };

export class Globe {
  constructor(engine, low) {
    this.e = engine; this.low = low; this.sun0 = new THREE.Vector3(0, 1, 0); this.M = new Float64Array(9); this.S = new Float64Array(9); this.star = null; this.on = false; this.dist = 0; this._v = new THREE.Vector3();
    Object.assign(engine.u, { uDay: { value: blank() }, uNear: { value: blank() }, uMask: { value: blank() }, uG: { value: new THREE.Matrix3() }, uGal: { value: new THREE.Vector3(0, 1, 0) }, uGalC: { value: new THREE.Vector3(1, 0, 0) }, uGlobe: { value: 0 }, uStar: { value: 0 } });
  }
  /** Fetch the pictures the first time they are needed. */
  load() {
    if (this.want) return this.want; const L = new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const g = async (f, wrap) => { const t = new THREE.Texture(await L.loadAsync(DATA + f)); t.flipY = false; t.wrapS = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = this.low ? 2 : 8; t.needsUpdate = true; return t; };
    return this.want = Promise.all([g(this.low ? 'day-s.webp' : 'day.webp', true), g('near.webp'), g('mask.webp', true)]).then(([a, b, c]) => { const u = this.e.u; u.uDay.value = a; u.uNear.value = b; u.uMask.value = c; this.on = true; }).catch(() => { this.want = null; this.wait = 600; });
  }
  async loadStars() {
    try {
      const b = await (await fetch(DATA + 'stars.bin')).arrayBuffer(), v = new DataView(b), n = b.byteLength / 6, P = new Float32Array(n * 3), C = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const ra = v.getUint16(i * 6, true) / 65536 * 2 * Math.PI, de = v.getInt16(i * 6 + 2, true) / 32767 * Math.PI / 2, m = v.getUint8(i * 6 + 4) / 30 - 2, bv = v.getUint8(i * 6 + 5) / 90 - .5;
        P[i * 3] = Math.cos(de) * Math.cos(ra); P[i * 3 + 1] = Math.sin(de); P[i * 3 + 2] = -Math.cos(de) * Math.sin(ra);
        const t = Math.min(1, Math.max(0, (bv + .2) / 1.8)); C[i * 4] = .62 + .5 * t; C[i * 4 + 1] = .74 + .22 * t - .28 * t * t; C[i * 4 + 2] = 1.1 - .75 * t; C[i * 4 + 3] = m;
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aC', new THREE.BufferAttribute(C, 4));
      const e = this.e, mat = this.mat = new THREE.ShaderMaterial({
        uniforms: { ...e.u, uSky2L: { value: new THREE.Matrix3() }, uPR: e.mComp.uniforms.uPR, uDepth: e.mComp.uniforms.uDepth, uCl: e.mComp.uniforms.uCl, uPx: { value: 1 } }, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
        vertexShader: '#define FRAG\n' + COMMON + /* glsl */`attribute vec4 aC; uniform mat3 uSky2L; uniform mat4 uPR; uniform float uPx; varying vec3 vC; varying vec2 vS;
void main(){ vec3 d=normalize(uSky2L*position); vec4 p=uPR*vec4(d*1000.,1.); gl_Position=vec4(p.xy,0.,p.w); vS=p.xy/p.w*.5+.5;
  float up=asin(clamp(d.y,-1.,1.))+uDipT; float air=exp(-uCam.y/HR)/(max(up,0.)+.04)*.10;                          // stars redden and dim near the ground horizon
  float b=pow(10.,-.4*(aC.w-1.))*exp(-air*2.)*smoothstep(-.001,.012,up); vC=aC.rgb*uStar;
  float s=clamp(2.1+1.9*sqrt(b),2.2,7.5); gl_PointSize=s*uPx; vC*=(min(b,5.)*4.+.34*smoothstep(.004,.03,b))/max(uExpo,.02); if(up<0.) gl_Position=vec4(2.,2.,2.,1.); }`,
        fragmentShader: /* glsl */`precision highp float; varying vec3 vC; varying vec2 vS; uniform sampler2D uDepth,uCl;
void main(){ if(texture2D(uDepth,vS).r<1.) discard; float r=length(gl_PointCoord-.5)*2.; float a=exp(-r*r*3.2)*step(r,1.); gl_FragColor=vec4(vC*a*texture2D(uCl,vS).a,0.); }` });
      this.stars = new THREE.Points(g, mat); this.stars.frustumCulled = false; this.scene = new THREE.Scene(); this.scene.add(this.stars);
    } catch (e) { /* the sky stays plain */ }
  }
  /** Turn the star sphere so that the sun sits where the real sun could be. */
  setSun(v) {
    this.sun0.copy(v); const sf = Math.sin(LAT0), cf = Math.cos(LAT0), dec = Math.asin(v.y * sf - v.z * cf), H = Math.atan2(-v.x, v.y * cf + v.z * sf);
    const ra = Math.PI - Math.asin(Math.max(-1, Math.min(1, Math.tan(dec) / Math.tan(23.44 * D)))), th = ra + H;      // late summer to winter side of the year
    // equatorial (x to RA 0, y north pole, z to RA -90) -> map axes (east, up, south)
    const put = (a, d) => { const h = th - a, cd = Math.cos(d), sd = Math.sin(d); return [-cd * Math.sin(h), sf * sd + cf * cd * Math.cos(h), -(cf * sd - sf * cd * Math.cos(h))]; };
    const X = put(0, 0), Y = put(0, Math.PI / 2), Z = put(-Math.PI / 2, 0); this.star = [...X, ...Y, ...Z]; this.gal = put(192.86 * D, 27.13 * D); this.galC = put(266.4 * D, -28.94 * D);
  }
  /** Before the frame is drawn. p = player or null. */
  update(cam, p) {
    const u = this.e.u, y = cam.position.y, x = cam.position.x, z = cam.position.z, R = this.dist = p && p.far ? 3e6 : Math.hypot(x, z); if (this.wait > 0) this.wait--; else if (y > 5000 || R > 90000) this.load();
    if (p && p.far) { frameOf(p, this.M); transport(this.M, x - p.pos.x, z - p.pos.z); } else mapFrame(this.M, x, z);
    const M = this.M, w = p && p.far ? 1 : ss(1.5e5, 6e5, R), S = w < 1 ? mapFrame(this.S, x * w, z * w) : M;   // over the map the ground is flat, so the sun must not turn
    u.uG.value.fromArray(M); const loc = (o, a) => o.set(S[0] * a[0] + S[1] * a[1] + S[2] * a[2], S[3] * a[0] + S[4] * a[1] + S[5] * a[2], S[6] * a[0] + S[7] * a[1] + S[8] * a[2]);
    const s = this.sun0; loc(u.uSunDir.value, [s.x, s.y, s.z]).normalize();
    u.uGlobe.value = this.on ? 1 : 0; const ny = u.uSunDir.value.y; u.uStar.value = Math.max(u.uNight.value * (1 - ss(-.09, -.02, ny)) * .8, ss(22000, 60000, y), 0); u.uHi.value = ss(7000, 16000, y);
    if (this.star) { loc(u.uGal.value, this.gal); loc(u.uGalC.value, this.galC); if (this.mat) { const k = this.star, m = this.mat.uniforms.uSky2L.value, v = this._v; m.set(...[0, 0, 0, 0, 0, 0, 0, 0, 0]); for (let c = 0; c < 3; c++) { loc(v, [k[c * 3], k[c * 3 + 1], k[c * 3 + 2]]); m.elements[c * 3] = v.x; m.elements[c * 3 + 1] = v.y; m.elements[c * 3 + 2] = v.z; } } }
    // eyes adapt: bright Earth below by day, dim by night
    const day = ss(-.16, .22, ny + Math.sqrt(2 * Math.max(0, y) / 6371000) * .3), hi = ss(16000, 60000, y), e0 = this.e.exposure0; this.e.exposure = e0 + ((day * .95 + (1 - day) * 5) - e0) * hi; u.uExpo.value = this.e.exposure;
  }
  draw(cam) { if (!this.scene || this.e.u.uStar.value < .004) return; this.mat.uniforms.uPx.value = Math.max(1, this.e.H_ / 900); this.e.r.render(this.scene, cam); }
}

/** GLSL: colour of the Earth seen along rd. Needs COMMON. */
export const EARTH = /* glsl */`
uniform sampler2D uDay,uNear,uMask; uniform mat3 uG; uniform vec3 uGal,uGalC; uniform float uGlobe;
// distance to the sea-level sphere; <0 when the ray misses
float hitEarth(vec3 rd){ float h=max(uCam.y,1.), b=-rd.y*(RE+h), c=h*(2.*RE+h), q=b*b-c; return q<0.||b<0.?-1.:c/(b+sqrt(q)); }
float airMass(float mu){ float e=max(mu,-.06); return 1./(max(e,0.)+.15*pow(max(asin(clamp(e,-1.,1.))*57.296,-3.)+3.885,-1.253)); }
vec3 sunAt(float mu){ vec3 t=(BR*HR+vec3(uMie*1.1*HM)+vec3(.02,.055,.003)); return 20.*exp(-t*min(airMass(mu),38.))*smoothstep(-.035,.02,mu); }
// weather from above: big systems, then bands, then puffs. Six turned, uneven scales so that no repeat shows
float cloudMap(vec2 q, float px){
  q+=vec2(uTime*9.,uTime*3.); vec2 a=q*mat2(.8,.6,-.6,.8), b=q*mat2(.28,.96,-.96,.28);
  vec2 wv=(texture(uWeather,q/4.1e6+.13).rg-.5)*4.2e5+(texture(uWeather,b/9.7e5).gr-.5)*9e4;
  float s=texture(uWeather,(a+wv)/5.3e6).r*.42+texture(uWeather,(q+wv*1.3)/2.2e6).r*.30+texture(uWeather,(b+wv)/7.9e5).b*.22;
  float m=texture(uWeather,(a+wv*.5)/3.1e5).b, f=mix(texture(uWeather,(b+wv*.2)/9.7e4).g,.5,smoothstep(300.,1600.,px)), k=mix(texture(uWeather,(q+wv*.1)/3.3e4).g,.5,smoothstep(100.,600.,px));
  float v=s+(m-.5)*.42+(f-.5)*.40+(k-.5)*.24-.02; float t=.66-uCover*.38; return smoothstep(t,t+.24,v)*(.62+.3*f+.12*k); }
float gWat=0.;
vec3 globe(vec3 rd, float t){
  vec3 n=normalize(vec3(rd.x*t,RE+uCam.y+rd.y*t,rd.z*t)); vec3 g=uG*n;
  const float SF=.754695, CF=.656072; float s=g.y*SF-g.z*CF, m=g.y*CF+g.z*SF; float lat=asin(clamp(s,-1.,1.)), lon=-2.143906+atan(g.x,m);
  vec2 ll=vec2(fract(lon/(2.*PI)+.5),.5-lat/PI);
  float px=t*length(fwidth(rd))/max(dot(-rd,n),.05); float lod=log2(max(px/(40030000./float(textureSize(uDay,0).x)),1.)), lm=log2(max(px/19546.,1.));
  vec3 a=dec(textureLod(uDay,ll,lod*.75).rgb); vec4 k=textureLod(uMask,ll,lm*.75); float wat=k.g;
  vec2 nr=vec2((degrees(lon)+139.)/32.,(59.-degrees(lat))/20.), e=min(nr,1.-nr); float w=smoothstep(0.,.14,min(e.x,e.y));
  if(w>0.){ vec3 b=textureLod(uNear,nr,log2(max(px/1090.,1.))*.75).rgb; float wb=sat((b.b-max(b.r*1.35,b.g*1.08)-.016)*18.); a=mix(a,dec(b),w); wat=mix(wat,wb,w); }
  a=mix(a*vec3(1.25,1.3,1.15)+.004,a*vec3(.25,.42,.5)+vec3(.002,.008,.016),wat);
  gWat=wat; float mu=dot(n,uSunDir); vec3 E=sunAt(mu), A=vec3(1.0,1.65,2.9)*pow(sat(mu*.9+.12),.8);
  // clouds: the same pattern as over the map, broken up into weather systems further out
  float ang=acos(clamp(g.y,-1.,1.)); float cl=cloudMap(normalize(g.xz+1e-7)*ang*RE,px);
  vec3 col=a/PI*(E*max(mu,0.)+A);
  vec3 H=normalize(uSunDir-rd); float gl=pow(max(dot(n,H),0.),mix(90.,260.,sat(mu)))*(.02+.98*pow(1.-max(dot(H,-rd),0.),5.)); col+=wat*E*gl*1.1*step(0.,mu)*(1.-cl);
  col+=k.r*(1.-wat*.6)*vec3(1.,.72,.38)*.16*smoothstep(.02,-.12,mu);
  col=mix(col,vec3(.9)/PI*(E*(max(mu,0.)*.85+.05)+A*1.1),cl); return col; }
// the air between a high camera and a point at height hp on a ray that comes down with slope mg at the ground
vec3 tauDown(float mg, float hp){ vec3 a=vec3(exp(-uCam.y/HR),exp(-uCam.y/HM),0.); float m=airMass(max(mg,.0)); return (BR*HR*max(exp(-max(hp,0.)/HR)-a.x,0.)+vec3(uMie*1.1*HM)*max(exp(-max(hp,0.)/HM)-a.y,0.))*m; }
`;

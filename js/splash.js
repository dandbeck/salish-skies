// Water that moves: ripples and wakes solved on the graphics chip, sheets of water thrown up by a landing, droplets, and the air pocket dragged under.
// Nothing here runs unless something has just disturbed the water.
import * as THREE from 'three';
import { COMMON, FSQ } from './shaders.js';
const { min, max, sin, cos, sqrt, random, PI, exp, floor, abs, hypot } = Math, TAU = PI * 2, clamp = (x, a, b) => (x < a ? a : x > b ? b : x), V3 = THREE.Vector3, V4 = THREE.Vector4, VCOM = COMMON.replace('precision highp sampler3D;', '');
const LEVEL = { low: { n: 128, drops: 700, under: 600, ring: 72, rows: 16 }, med: { n: 256, drops: 1600, under: 1400, ring: 112, rows: 22 }, high: { n: 256, drops: 3200, under: 2600, ring: 160, rows: 30 } };
export const SPAN = 112;                                   // metres of sea covered by the wave simulation

/* The wave equation on a grid that follows the splash: r height (m), g its speed, b foam. Edges soak waves up. */
const WAVES = /* glsl */`precision highp float; varying vec2 vUv; uniform sampler2D uP; uniform vec2 uShift; uniform float uDt,uPx,uDx; uniform vec4 uS[8]; uniform float uF[8];
void main(){ vec2 u=vUv+uShift; if(u.x<0.||u.y<0.||u.x>1.||u.y>1.){ gl_FragColor=vec4(0.,0.,0.,1.); return; } vec4 c=texture2D(uP,u);
  vec4 n=texture2D(uP,u+vec2(uPx,0.)),s=texture2D(uP,u-vec2(uPx,0.)),e=texture2D(uP,u+vec2(0.,uPx)),w=texture2D(uP,u-vec2(0.,uPx)), d=texture2D(uP,u+uPx),f=texture2D(uP,u-uPx),g=texture2D(uP,u+vec2(uPx,-uPx)),k=texture2D(uP,u+vec2(-uPx,uPx));
  float lap=((n.r+s.r+e.r+w.r)*4.+d.r+f.r+g.r+k.r-20.*c.r)/(6.*uDx*uDx), h=c.r, v=c.g+(lap*42.-h*1.1)*uDt, fo=mix(c.b,(n.b+s.b+e.b+w.b)*.25,.10);          // waves run at 6.5 m/s
  for(int i=0;i<8;i++){ if(uS[i].z<=0.) continue; vec2 q=(vUv*vec2(1.)-uS[i].xy)/uS[i].z; float r=dot(q,q); if(r>9.) continue; float b=exp(-r*1.6); v+=uS[i].w*(1.-1.6*r)*b*uDt; fo+=uF[i]*exp(-r*1.1)*uDt; }     // pushes down in the middle, up around it: no water is lost
  v*=exp(-uDt*.55); h=(h+v*uDt)*(1.-uDt*.12); fo+=smoothstep(2.2,6.,abs(v))*uDt*1.6; fo=min(fo,1.6)*exp(-uDt*.42); vec2 z=min(vUv,1.-vUv); float ed=smoothstep(0.,.10,min(z.x,z.y)); gl_FragColor=vec4(clamp(h,-3.,3.)*mix(.93,1.,ed),clamp(v,-14.,14.)*mix(.9,1.,ed),fo*mix(.9,1.,ed),1.); }`;
/** For the sea surface shaders: slope of the ripples in xy, foam in z. */
export const RIPPLE = /* glsl */`uniform sampler2D uRip; uniform float uRipPx; uniform vec4 uRipO; // corner x z, 1/span, on
vec3 ripple(vec2 p){ if(uRipO.w<.5) return vec3(0.); vec2 u=(p-uRipO.xy)*uRipO.z; if(u.x<.01||u.y<.01||u.x>.99||u.y>.99) return vec3(0.); float e=uRipPx; vec4 c=texture(uRip,u); float hx=texture(uRip,u+vec2(e,0.)).r-texture(uRip,u-vec2(e,0.)).r, hz=texture(uRip,u+vec2(0.,e)).r-texture(uRip,u-vec2(0.,e)).r, k=uRipO.z/(2.*e); vec2 z=min(u,1.-u); return vec3(vec2(hx,hz)*k,c.b)*smoothstep(.01,.10,min(z.x,z.y)); }
`;

const ZT = /* glsl */`uniform sampler2D uDepth,uScene; uniform vec4 uNFR; float gap(float z){ float d=texture(uDepth,gl_FragCoord.xy/uNFR.zw).r; return (d>=1.?1e5:uNFR.x*uNFR.y/(uNFR.y-d*(uNFR.y-uNFR.x)))-z; }`;
/* A sheet of water. Every point is a parcel: launched at time s from the moving hull, then in free fall. Newest at the foot, oldest at the rim. */
const SHEET_VS = VCOM + /* glsl */`uniform float uT,uEnd,uW,uEl,uSh,uR0,uU,uDec,uSeed,uGrow; uniform vec2 uDir; varying vec3 vRel; varying vec4 vQ; varying float vZ;
void main(){ float th=position.x*6.2831853,q=position.y,sM=min(uT,uEnd),s=(1.-q)*sM,a=uT-s; vec2 pr=vec2(-uDir.y,uDir.x), rd=cos(th)*uDir+sin(th)*pr; float side=abs(sin(th)),fw=cos(th);
  float n=textureLod(uNoise,vec2(position.x*2.+uSeed,s*.55+uSeed*.7),2.).r, m=textureLod(uNoise,vec2(position.x*5.+uSeed*1.7,.31+s*.8),2.).r;
  float amp=mix(1.,.10+1.10*pow(side,1.4)+.35*max(fw,0.),uSh)*(.30+.80*n+.70*m*(.6+.4*q)), w=uW*amp*exp(-s/max(uEnd,.05)*mix(1.7,.25,uSh)), el=uEl+(n-.5)*.35-(1.-side)*uSh*.25, tr=uU*s-.5*uDec*s*s, k=(1.-exp(-.35*a))/.35;
  vec3 p; p.xz=uDir*(tr+max(uU-uDec*s,0.)*.32*k)+rd*(uR0*mix(1.,.45+.55*side,uSh)+uGrow*sqrt(s)+w*cos(el)*k); p.y=w*sin(el)*k-4.9*a*a;
  vec4 wp=modelMatrix*vec4(p,1.); vRel=wp.xyz-uCam; vQ=vec4(q,s,position.x,a/(uW*.072+.34)); vec4 v=viewMatrix*wp; vZ=-v.z; gl_Position=projectionMatrix*v; }`;
const SHEET_FS = COMMON + ZT + /* glsl */`varying vec3 vRel; varying vec4 vQ; varying float vZ; uniform float uSeed,uT,uKx,uQk;
void main(){ float gp=gap(vZ); if(gp<0.) discard; float y=vRel.y+uCam.y, tear=vQ.w; vec2 c=vec2(vQ.z*uKx,vQ.x*uQk+vQ.y*2.2+uSeed); vec4 a=texture(uNoise,c), b=texture(uNoise,c*vec2(2.,2.)+vec2(.37,.13)); float f=a.r*.46+(1.-a.g)*.26+(1.-a.a)*.30+(1.-b.a)*.16+(b.r-.5)*.2;     // holes ride with the water
  float th=mix(.43,.68,sat(tear))+vQ.x*vQ.x*.05, hole=smoothstep(th-.05,th+.09,f); float al=hole*smoothstep(-.25,.15,y)*smoothstep(1.35,.8,tear)*sat(gp/.4)*smoothstep(1.,7.,vZ); if(al<.01) discard;
  vec3 n=normalize(cross(dFdx(vRel),dFdy(vRel))), V=-normalize(vRel); n=normalize(n+(vec3(a.r,b.r,a.b)-.5)*vec3(1.3,1.3,.7)); if(dot(n,V)<0.) n=-n;
  float Fr=.03+.97*pow(1.-max(dot(n,V),0.),5.); vec2 uv=gl_FragCoord.xy/uNFR.zw+(viewMatrix*vec4(n,0.)).xy*vec2(.035,.05)*min(8./vZ,1.); float dz=texture(uDepth,uv).r; vec3 rd=normalize(-V-n*.25), bg=dz>=1.?min(sky(normalize(vec3(rd.x,max(rd.y,.01),rd.z))),vec3(12.)):texture(uScene,uv).rgb;     // what is behind, bent by the water
  vec3 R=reflect(-V,n); R.y=abs(R.y)+.02; vec3 rf=min(sky(normalize(R)),vec3(12.)); float fwd=pow(max(dot(-V,uSunDir),0.),5.);
  vec3 clear=mix(bg*vec3(.80,.93,.94)+vec3(.010,.05,.05)*(uSunE*.10+uSkyE*.35),rf,Fr)+uSunE*pow(max(dot(normalize(V+uSunDir),n),0.),220.)*3.;
  float wh=sat(.05+tear*.80+(1.-smoothstep(th+.02,th+.20,f))*.40+vQ.x*.25); vec3 foam=vec3(.80)/PI*(uSunE*(.35+.65*sat(dot(n,uSunDir)*.5+.5)+fwd*1.6)+uSkyE*1.15); vec3 col=mix(clear,foam,wh); al*=mix(.34,.80,smoothstep(.0,.75,wh)+.25*Fr); gl_FragColor=vec4(col*al,al); }`;
/* Droplets (above) and bubbles (below): launched once, then the graphics chip works out where each one is. */
const DROP_VS = VCOM + /* glsl */`attribute vec4 iA,iB; uniform float uNow,uH; varying vec2 vU; varying vec3 vRel; varying float vZ,vA,vS;
void main(){ float a=uNow-iA.w, s=iB.w; if(a<0.||s<=0.){ gl_Position=vec4(2.,2.,2.,1.); return; }
#ifdef BELOW
  float k=2.6, e=exp(-k*a), up=.9+s*7., life=1.3+fract(s*917.)*2.6; vec3 v=iB.xyz*e; vec3 p=iA.xyz+iB.xyz*(1.-e)/k; p.y+=up*(a-(1.-e)/k); p.xz+=vec2(sin(a*7.+s*900.),cos(a*6.+s*700.))*.10*min(a,1.); v.y+=up*(1.-e); float al=smoothstep(life,life*.7,a)*smoothstep(-.02,-.35,p.y); s*=1.+.25*sin(a*13.+s*500.);
#else
  float k=.28+.030/s, e=exp(-k*a), q=(1.-e)/k; vec3 v=iB.xyz*e-vec3(0.,9.81*q,0.), p=iA.xyz+iB.xyz*q; p.y-=9.81*(a-q)/k; float al=p.y<0.&&v.y<0.?0.:smoothstep(3.6,2.8,a);
#endif
  if(al<=0.){ gl_Position=vec4(2.,2.,2.,1.); return; } vec4 wp=modelMatrix*vec4(p,1.); vRel=wp.xyz-uCam; vec4 c=viewMatrix*wp; vZ=-c.z; if(vZ<.6){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec3 w=mat3(viewMatrix)*v*.013; vec2 t=w.xy; float l=length(t); t=l>1e-4?t/l:vec2(0.,1.); float mist=step(.22,s); if(mist>.5){ s*=1.+a*1.7; al*=smoothstep(0.,.12,a)*smoothstep(2.4,.5,a); l=0.; } float px=vZ/(uH*projectionMatrix[1][1]*.5), r=max(s,px*.9); vA=al*min(1.,s*s/(r*r)*1.5+.06)*smoothstep(1.,7.+mist*9.,vZ); vS=mist;
#ifdef BELOW
  l=0.;
#endif
  c.xy+=t*position.y*(r+l)+vec2(-t.y,t.x)*position.x*r; vU=position.xy; gl_Position=projectionMatrix*c; }`;
const DROP_FS = COMMON + ZT + /* glsl */`varying vec2 vU; varying vec3 vRel; varying float vZ,vA,vS;
#ifdef BELOW
uniform vec3 uSeaW,uSeaL,uKw;
#endif
void main(){ if(gap(vZ)<0.) discard; float r=length(vU); if(r>1.) discard;
#ifdef BELOW
  float e=smoothstep(.5,.92,r)*smoothstep(1.,.92,r), h=smoothstep(.36,.0,length(vU-vec2(-.32,.42))), y=vRel.y+uCam.y; vec3 L=exp(min(y,0.)*uKw); vec3 c=(uSeaW*3.2+uSeaL*.10)*L; float a=vA*exp(-vZ*.018); gl_FragColor=vec4(c*(.22+e*1.0+h*1.7)*a,a*(.20+.30*e));
#else
  vec3 V=-normalize(vRel); float fwd=pow(max(dot(-V,uSunDir),0.),6.), f=1.-r*r; vec3 c=uSkyE*.34+uSunE*(.12+.9*fwd)+uSunE*smoothstep(.45,.0,length(vU-vec2(-.25,.35)))*.5; float a=vA*sat(f*1.8)*.85; if(vS>.5){ a=vA*f*f*.13*(.6+.8*texture(uNoise,vU*.22+vRel.xz*.03).r)*sat(gap(vZ)/1.5); c=vec3(.36,.40,.45)*(uSunE*(.80+1.4*fwd)+uSkyE*1.7); a*=.95; } gl_FragColor=vec4(c*a,a*.9);
#endif
}`;
/* The pocket of air a fast dive drags down behind it. It opens, then the water closes it again; seen from inside the sea it is a mirror. */
const CAV_VS = VCOM + /* glsl */`attribute vec2 aC; varying vec3 vRel,vN; varying vec2 vC; varying float vZ; void main(){ vec4 w=modelMatrix*vec4(position,1.); vRel=w.xyz-uCam; vN=normal; vC=aC; vec4 v=viewMatrix*w; vZ=-v.z; gl_Position=projectionMatrix*v; }`;
const CAV_FS = COMMON + ZT + /* glsl */`uniform vec3 uSeaW,uSeaL,uKw; varying vec3 vRel,vN; varying vec2 vC; varying float vZ;
void main(){ float gp=gap(vZ); if(gp<0.) discard; vec3 V=-normalize(vRel), n=normalize(vN); if(dot(n,V)<0.) n=-n; float y=vRel.y+uCam.y; vec4 a=texture(uNoise,vec2(vC.x,vRel.y*.03+vC.y*.35+uTime*.12)), b=texture(uNoise,vec2(vC.x*2.,vC.y*.9-uTime*.25)); n=normalize(n+(vec3(a.r,b.r,a.b)-.5)*1.1);
  vec3 R=reflect(-V,n), L=exp(min(y,0.)*uKw); float up=R.y; vec3 c=uSeaW*L*(.5+2.6*smoothstep(-.3,.8,up))+uSeaL*L*(pow(sat(up),8.)*.8+smoothstep(.62,.8,b.g*.6+a.r*.5)*.35); float age=vC.y, fr=smoothstep(.25+age*.75,.45+age*.75,a.g*.6+b.r*.5+(1.-age)*.55); float al=fr*smoothstep(0.,-.4,y)*smoothstep(.8,3.,vZ)*sat(gp)*.86*exp(-vZ*.006); if(al<.01) discard; gl_FragColor=vec4(c*al,al); }`;

class Pool { // ring buffer of droplets
  constructor(n, mat) { const g = this.g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); this.n = n; this.i = 0; this.b = new THREE.InstancedInterleavedBuffer(new Float32Array(n * 8), 8, 1); this.b.setUsage(THREE.DynamicDrawUsage); g.setAttribute('iA', new THREE.InterleavedBufferAttribute(this.b, 4, 0)); g.setAttribute('iB', new THREE.InterleavedBufferAttribute(this.b, 4, 4)); g.instanceCount = n; this.m = new THREE.Mesh(g, mat); this.m.frustumCulled = false; this.m.visible = false; this.o = new V3(); this.last = -99; this.now = 0; this.dirty = false; }
  add(x, y, z, vx, vy, vz, s, delay = 0) { if (this.now - this.last > 6 || abs(x - this.o.x) + abs(z - this.o.z) > 4000) { this.o.set(floor(x), 0, floor(z)); this.b.array.fill(0); } this.last = this.now + delay; const a = this.b.array, k = this.i * 8; this.i = (this.i + 1) % this.n; a[k] = x - this.o.x; a[k + 1] = y; a[k + 2] = z - this.o.z; a[k + 3] = this.now + delay; a[k + 4] = vx; a[k + 5] = vy; a[k + 6] = vz; a[k + 7] = s; this.dirty = true; }
  step(t) { this.now = t; this.m.visible = t - this.last < 5; this.m.position.copy(this.o); if (this.dirty) { this.dirty = false; this.b.needsUpdate = true; } }
}

export class Splash {
  constructor(engine) {
    const q = this.q = LEVEL[engine.qn], U = engine.u, v = (x) => ({ value: x }); this.e = engine; this.t = 0; this.above = new THREE.Scene(); this.below = new THREE.Scene(); this.active = 0; this.src = []; this.acc = 0; this.ox = this.oz = 0;
    const rt = () => { const r = new THREE.WebGLRenderTarget(q.n, q.n, { type: THREE.HalfFloatType, depthBuffer: false }); return r; }; this.A = rt(); this.B = rt(); this.wm = new THREE.ShaderMaterial({ vertexShader: FSQ, fragmentShader: WAVES, uniforms: { uP: v(null), uShift: v(new THREE.Vector2()), uDt: v(1 / 60), uPx: v(1 / q.n), uDx: v(SPAN / q.n), uS: v(Array.from({ length: 8 }, () => new V4())), uF: v(new Float32Array(8)) }, depthTest: false, depthWrite: false });
    U.uRip.value = this.A.texture; U.uRipPx.value = 1 / q.n; this.clear();
    const S = engine.sea ? engine.sea.u : {}; this.z = { uDepth: v(null), uScene: v(null), uNFR: v(new V4()) }; const mk = (vs, fs, un = {}, d = {}) => new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: '#define FRAG\n' + fs, uniforms: { ...S, ...U, ...this.z, ...un }, defines: d, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }); this.mk = mk;
    const P = [], I = [], n = q.ring, m = q.rows; for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) P.push(i / n, j / m, 0); for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; I.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); } this.sg = new THREE.BufferGeometry(); this.sg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); this.sg.setIndex(I);
    this.sheets = Array.from({ length: 10 }, () => { const u = { uT: v(0), uEnd: v(.1), uW: v(1), uEl: v(1), uSh: v(0), uR0: v(1), uU: v(0), uDec: v(0), uSeed: v(0), uGrow: v(0), uKx: v(5), uQk: v(1), uDir: v(new THREE.Vector2(0, 1)) }, m = new THREE.Mesh(this.sg, mk(SHEET_VS, SHEET_FS, u)); m.frustumCulled = false; m.visible = false; this.above.add(m); return { u, m, on: false, wait: 0, open: false }; });
    const du = { uNow: v(0), uH: v(600) }; this.du = du; this.drops = new Pool(q.drops, mk(DROP_VS, DROP_FS, du)); this.above.add(this.drops.m); this.bubs = new Pool(q.under, mk(DROP_VS, DROP_FS, du, { BELOW: 1 })); this.below.add(this.bubs.m);
    // air pocket: rings along the path
    { const R = this.CR = 26, C = this.CC = 18, g = new THREE.BufferGeometry(), ix = []; for (let j = 0; j < R - 1; j++) for (let i = 0; i < C; i++) { const a = j * (C + 1) + i; ix.push(a, a + 1, a + C + 1, a + 1, a + C + 2, a + C + 1); } this.cp = new Float32Array(R * (C + 1) * 3); this.cn = new Float32Array(R * (C + 1) * 3); this.cc = new Float32Array(R * (C + 1) * 2); const at = (k, a, s) => g.setAttribute(k, new THREE.BufferAttribute(a, s).setUsage(THREE.DynamicDrawUsage)); at('position', this.cp, 3); at('normal', this.cn, 3); at('aC', this.cc, 2); g.setIndex(ix); this.cav = new THREE.Mesh(g, mk(CAV_VS, CAV_FS)); this.cav.frustumCulled = false; this.cav.visible = false; this.below.add(this.cav); this.path = []; }
    this.v = new V3();
  }
  clear() { const r = this.e.r, c = r.getRenderTarget(); for (const t of [this.A, this.B]) { r.setRenderTarget(t); r.setClearColor(0, 1); r.clear(); } r.setRenderTarget(c); this.active = 0; this.e.u.uRipO.value.w = 0; }
  get busy() { return this.active > 0; }
  attach(sim) {
    this.sim = sim; sim.on('skim', (p, V) => this.plough(p, V)); sim.on('skimEnd', () => { for (const s of this.sheets) if (s.open) { s.open = false; s.u.uEnd.value = max(s.u.uT.value, .05); } });
    sim.on('splash', (at, s, kind) => { if (kind === 'animal') this.crown(at.x, at.z, 4.5 + s * 3.2, .5 + s * .55, 1.15, 0, 0, 1, s * .7); else if (kind === 'in') this.plunge(sim.player); else if (kind === 'touch') this.touch(sim.player); else this.burst(sim.player); });
    sim.on('breakup', (p) => { const V = p.speed; p.inV = V * 1.25; p.inA = max(p.inA || 0, .35); this.plunge(p); this.cavOn = false; this.hole = null; const dx = sin(p.heading), dz = -cos(p.heading); this.sheet(p.pos.x + dx * 4, p.pos.z + dz * 4, { w: 5 + V * .11, el: .62, sh: .8, r: 2.4, dur: .3, u: V * .6, dec: 90, life: 2.6, grow: 2.5, dx, dz }); this.spray(p.pos.x, p.pos.z, 6 + V * .14, 2, .9, 620, dx, dz, false, V * 1.6); this.mist(p.pos.x + dx * 5, p.pos.z + dz * 5, 40, 4, V * .10, dx, dz, V * .25); });
  }
  push(x, z, r, a, foam) { if (this.src.length < 8) this.src.push([x, z, r, a, foam]); this.active = 9; }
  sheet(x, z, o) { let s = this.sheets.find((q) => !q.on); if (!s) s = this.sheets.reduce((a, b) => (a.u.uT.value > b.u.uT.value ? a : b)); const u = s.u; s.on = true; s.wait = o.wait || 0; s.open = !!o.open; s.life = o.life; u.uT.value = 0; u.uEnd.value = o.open ? 9 : o.dur; u.uW.value = o.w; u.uEl.value = o.el; u.uSh.value = o.sh || 0; u.uR0.value = o.r; u.uU.value = o.u || 0; u.uDec.value = o.dec || 0; u.uGrow.value = o.grow ?? 1.2; u.uKx.value = o.kx || max(2, Math.round(o.r * 1.5)); u.uQk.value = o.open ? 0 : 1.7; u.uSeed.value = random() * 9; u.uDir.value.set(o.dx || 0, o.dz ?? 1); s.m.position.set(x, 0, z); this.active = max(this.active, 6); }
  /** Droplets off the rim of a sheet. */
  spray(x, z, w, r, el, n, dx, dz, side, u = 0) { n *= this.q.drops / 1600; for (let i = 0; i < n; i++) { const a = side ? (random() < .5 ? 1 : -1) * (PI / 2 + (random() - .5) * 1.5) : random() * TAU, c = cos(a), s = sin(a), X = dx * c - dz * s, Z = dz * c + dx * s, e = el + (random() - .5) * .6, k = w * (.55 + random() * .75); this.drops.add(x + X * r, .1, z + Z * r, X * cos(e) * k + dx * u * .35 * random(), sin(e) * k, Z * cos(e) * k + dz * u * .35 * random(),   .012 + random() ** 3 * .05, random() * .12); } }
  mist(x, z, n, r, v, dx = 0, dz = 0, u = 0) { n *= .5 + this.q.drops / 3200; for (let i = 0; i < n; i++) { const a = random() * TAU, k = v * random(); this.drops.add(x + cos(a) * r, .4 + random() * r * .5, z + sin(a) * r, cos(a) * k + dx * u, v * (.25 + random() * .8), sin(a) * k + dz * u, .45 + random() * 1.0, random() * .25); } }
  crown(x, z, w, r, el, dx, dz, sizeK, foam) { this.sheet(x, z, { w, el, r, dur: .10 + r * .05, life: 2 * w * sin(el) / 9.8 + .3, dx, dz: dz || 1 }); this.spray(x, z, w * 1.05, r, el, 130 * sizeK * min(1.4, w / 9), dx, dz || 1, false); this.push(x, z, r * 1.7, -w * 9, 5 * foam); this.mist(x, z, 12 * sizeK, r, w * .45); }

  /** Flat landing: two long curtains peel off the hull for as long as it ploughs. */
  plough(p, V) { const dx = sin(p.heading), dz = -cos(p.heading); this.sheet(p.pos.x + dx * 1.5, p.pos.z + dz * 1.5, { open: true, dur: 9, w: V * .088 + 1.5, el: .88, sh: 1, r: 1.3, u: V, dec: 7 + .0021 * V * V * .7, grow: .3, kx: 5, life: 2.6, dx, dz }); this.spray(p.pos.x, p.pos.z, V * .10 + 2, 1.4, .8, 220, dx, dz, true, V); this.skimT = 0; }
  /** Nose goes under: a crown as tall as the speed deserves, thrown forward if the angle was flat, then the jet that shoots up when the hole closes. */
  plunge(p) {
    const V = max(p.inV || p.speed, 12), steep = clamp((p.inA || 0) / 1.1, .12, 1), dx = sin(p.heading), dz = -cos(p.heading), x = p.pos.x, z = p.pos.z, w = 4 + V * (.078 + .045 * steep), r = 1.5 + V * .010, vn = V * (.3 + .7 * steep);
    this.sheet(x, z, { w, el: 1.12 + .18 * steep, sh: (1 - steep) * .75, r, dur: .16 + V * .0011, u: V * .5 * (1 - steep), dec: 60, life: 2 * w / 9.8 + .5, grow: 2.2, dx, dz }); this.sheet(x + dx * 1.2, z + dz * 1.2, { w: w * .62, el: .72, sh: (1 - steep) * .6, r: r * 1.35, dur: .12, u: V * .4 * (1 - steep), dec: 60, life: w * .14 + .5, grow: 1.5, dx, dz });
    this.spray(x, z, w * 1.1, r, 1.1, 380 * min(1.5, V / 70), dx, dz, false, V * (1 - steep)); const jw = 4 + vn * .085, jt = .42 + vn * .0035; this.sheet(x + dx * 2, z + dz * 2, { w: jw, el: 1.49, r: .55, dur: .22, wait: jt, life: 2 * jw / 9.8 + .4, grow: .2, kx: 3 }); for (let i = 0; i < 90 * this.q.drops / 1600; i++) this.drops.add(x + dx * 2, .2, z + dz * 2, (random() - .5) * 2.4, jw * (.5 + random() * .7), (random() - .5) * 2.4, .03 + random() ** 2 * .08, jt + random() * .2);
    this.push(x, z, 2.6 + V * .012, -30 - vn * 1.1, 26); this.mist(x, z, 46, r * 1.4, w * .55, dx, dz, V * .12); this.hole = { x: x + dx * 2, z: z + dz * 2, t: jt, a: 26 + vn }; this.path.length = 0; this.cavV = vn; this.cavT = 0; this.cavOn = true; this.pt = 0;
    const n = this.q.under * .34 * min(1.4, V / 70); for (let i = 0; i < n; i++) { const a = random() * TAU, d = r * 1.3 * sqrt(random()), k = random() ** 1.6 * .8, s = 2 + random() * 5; this.bubs.add(x + cos(a) * d, -.3 - random() * 1.5, z + sin(a) * d, p.vel.x * k + cos(a) * s, p.vel.y * k - 1 - random() * 4, p.vel.z * k + sin(a) * s, .022 + random() ** 3 * .16, random() * .18); }
  }
  /** Keel meets water on a proper landing. */
  touch(p) { const V = p.speed, dx = sin(p.heading), dz = -cos(p.heading); this.sheet(p.pos.x, p.pos.z, { w: 2 + V * .10, el: .72, sh: 1, r: 1.1, dur: .3, u: V, dec: 14, life: 1.8, grow: .4, kx: 4, dx, dz }); this.spray(p.pos.x, p.pos.z, 2 + V * .10, 1.2, .8, 200, dx, dz, true, V); this.mist(p.pos.x, p.pos.z, 14, 1.6, V * .07, dx, dz, V * .3); this.push(p.pos.x, p.pos.z, 2.2, -20 - V * .5, 8); this.wk = .2; }
  /** Bursting out: a cone of water lifted along the climb, and rivers off the wings. */
  burst(p) {
    const V = p.speed, dx = sin(p.heading), dz = -cos(p.heading), x = p.pos.x, z = p.pos.z, w = 2.6 + min(V, 50) * .085;       // the back breaks the surface: water sheds off to both sides and pours from the wings
    this.sheet(x, z, { w, el: .85, sh: .8, r: 1.7, dur: .42, u: V, dec: 40, life: w * .2 + .6, grow: 1.0, kx: 4, dx, dz }); this.sheet(x + dx * 3, z + dz * 3, { w: w * .9, el: .7, sh: .55, r: 1.2, dur: .25, wait: .16, u: V * .8, dec: 50, life: w * .18 + .5, grow: 1.2, dx, dz }); this.spray(x, z, w * 1.1, 1.6, .9, 240, dx, dz, true, V); this.push(x, z, 3.2, 40 + V * .5, 14); this.wetT = 1.7; this.mist(x, z, 7, 2.4, w * .4, dx, dz, V * .3); this.wk = .5;
  }

  _hull(dt, p) { // what the craft itself does to the water, frame by frame
    const dx = sin(p.heading), dz = -cos(p.heading), n = this.q.drops / 1600; if (p.skim) { const V = p.speed; this.push(p.pos.x, p.pos.z, 1.9, -26 - V * .35, 7); this.push(p.pos.x - dx * 4, p.pos.z - dz * 4, 1.4, 18, 5); if (random() < dt * 34) this.mist(p.pos.x - dx * 3, p.pos.z - dz * 3, 1.4, 2.2, V * .05, dx, dz, V * .25); this.skimA = (this.skimA || 0) + dt * V * 8 * n; while (this.skimA > 1) { this.skimA--; const s = random() < .5 ? 1 : -1, k = V * (.04 + random() * .09) + 1, b = random() * V * dt, up = .4 + random() * .6; this.drops.add(p.pos.x - dx * b - dz * s * 1.2, .15, p.pos.z - dz * b + dx * s * 1.2, -dz * s * k + dx * V * .28, k * up * 1.3, dx * s * k + dz * V * .28, .010 + random() ** 3 * .045); } }
    else if (p.float) { const V = p.speed; this.push(p.pos.x + dx * 1.5, p.pos.z + dz * 1.5, 2.0, -5 - V * .95, V > 6 ? 2.5 + V * .06 : 0); if (p.skV < -1.6 && p.pos.y < 1) this.push(p.pos.x, p.pos.z, 3, -44, 9);
      if (V > 11 && p.pos.y < 1.15) { this.wk = (this.wk || 0) - dt; if (this.wk <= 0) { this.wk = .36; this.sheet(p.pos.x + dx * 1.2, p.pos.z + dz * 1.2, { w: 1.6 + V * .085 * (1 - .45 * max(0, (V - 26) / 20)), el: .70, sh: 1, r: .95, dur: .40, u: V, dec: 0, life: 1.1 + V * .012, grow: .3, kx: 4, dx, dz }); if (random() < .8) this.mist(p.pos.x - dx * 3, p.pos.z - dz * 3, 2, 1.6, V * .05, dx, dz, V * .2); }
        this.skimA = (this.skimA || 0) + dt * V * 5 * n; while (this.skimA > 1) { this.skimA--; const s = random() < .5 ? 1 : -1, k = V * (.04 + random() * .09) + 1, b = random() * V * dt, up = .4 + random() * .6; this.drops.add(p.pos.x - dx * b - dz * s, .15, p.pos.z - dz * b + dx * s, -dz * s * k + dx * V * .28, k * up * 1.3, dx * s * k + dz * V * .28, .010 + random() ** 3 * .035); } } }
    else if (p.wet && this.sim.time - p.medT < 2.6 && (this.trA = (this.trA || 0) + dt * 330 * this.q.under / 1400 * (1 - (this.sim.time - p.medT) / 2.6)) > 1) { while (this.trA > 1) { this.trA--; const a = random() * TAU, d = .5 + random() * .9, b = 2 + random() * (3 + p.speed * dt), x = p.ax; this.bubs.add(p.pos.x - x[6] * b + (x[0] * cos(a) + x[3] * sin(a)) * d, p.pos.y - x[7] * b + (x[1] * cos(a) + x[4] * sin(a)) * d, p.pos.z - x[8] * b + (x[2] * cos(a) + x[5] * sin(a)) * d, p.vel.x * .3 + (random() - .5) * 3, p.vel.y * .3 + (random() - .5) * 3, p.vel.z * .3 + (random() - .5) * 3, .02 + random() ** 3 * .11); } }
    if (p.wet && p.pos.y > -7 && p.speed > 8) this.push(p.pos.x, p.pos.z, 2.6, (7 + p.pos.y) * p.speed * .05, p.pos.y > -2.5 ? 2.2 : 0); else if (!p.wet && !p.float && p.alive && p.pos.y < 9 && p.speed > 25 && this.sim.world.isWater(p.pos.x, p.pos.z)) this.push(p.pos.x - dx * 5, p.pos.z - dz * 5, 3, -(9 - p.pos.y) * 1.6, p.pos.y < 4 ? 1.2 : 0);     // the bulge it carries just below, and jet wash just above
    if (this.wetT > 0) { this.wetT -= dt; this.wetA = (this.wetA || 0) + dt * 260 * n * this.wetT; const a = p.ax; while (this.wetA > 1) { this.wetA--; const s = (random() * 2 - 1) * 4.1, b = 1 + random() * 1.2, f = random() * dt; this.drops.add(p.pos.x + a[0] * s - a[6] * b - p.vel.x * f, p.pos.y + a[1] * s - a[7] * b - p.vel.y * f, p.pos.z + a[2] * s - a[8] * b - p.vel.z * f, p.vel.x * .72 + (random() - .5) * 2, p.vel.y * .72 - random() * 2, p.vel.z * .72 + (random() - .5) * 2, .010 + random() ** 3 * .035); } }
  }
  _cavity(dt, p) { // each slice of the hole widens and closes on its own clock, as in Logvinovich's rule for bodies entering water
    this.cavT += dt; const Tc = .42 + this.cavV * .0052, P = this.path, H = this.CR, C = this.CC; this.pt -= dt; if (p.wet && this.cavT < .9 + this.cavV * .006 && p.speed > 24 && this.pt <= 0) { this.pt = .028; P.unshift({ x: p.pos.x - p.ax[6] * 2.4, y: p.pos.y - p.ax[7] * 2.4, z: p.pos.z - p.ax[8] * 2.4, a: 0, v: min(p.speed / 60, 1.7), s: random() }); if (P.length > H) P.pop(); }
    let live = 0; for (const s of P) { const was = s.a; s.a += dt; if (was < Tc && s.a >= Tc) for (let i = 0; i < 9 * this.q.under / 1400; i++) { const a = random() * TAU, d = random() * .8; this.bubs.add(s.x + cos(a) * d, s.y + (random() - .5), s.z + sin(a) * d, cos(a) * 1.5, random() * 2, sin(a) * 1.5, .03 + random() ** 2 * .17); } if (s.a < Tc) live++; }
    this.cav.visible = live > 1; if (live < 2) { if (this.cavT > 1.5) this.cavOn = false; return; } const o = this.cav.position.set(floor(P[0].x), 0, floor(P[0].z)), n = P.length;
    for (let j = 0; j < H; j++) { const i = min(j, n - 1), s = P[i], u = P[min(i + 1, n - 1)], w = P[max(i - 1, 0)]; let tx = w.x - u.x, ty = w.y - u.y, tz = w.z - u.z; const l = hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l; let ax = tz, az = -tx; const m = hypot(ax, az) || 1; ax /= m; az /= m; const bx = ty * az, by = tz * ax - tx * az, bz = -ty * ax, q = clamp(s.a / Tc, 0, 1), R = j >= n ? 0 : sqrt(max(0, .55 * (1 - q) ** 2 + (1.75 * s.v) ** 2 * (1 - (2 * q - 1) ** 2))); for (let c = 0; c <= C; c++) { const a = c / C * TAU, k = (j * (C + 1) + c) * 3, g = R * (1 + .10 * sin(a * 3 + s.s * 6 + this.t * 9) * q), X = ax * cos(a) + bx * sin(a), Y = by * sin(a), Z = az * cos(a) + bz * sin(a); this.cp[k] = s.x - o.x + X * g; this.cp[k + 1] = s.y + Y * g; this.cp[k + 2] = s.z - o.z + Z * g; this.cn[k] = X; this.cn[k + 1] = Y; this.cn[k + 2] = Z; this.cc[k / 3 * 2] = c / C; this.cc[k / 3 * 2 + 1] = q; } }
    for (const a of ['position', 'normal', 'aC']) this.cav.geometry.attributes[a].needsUpdate = true;
  }
  /** Once a frame, before drawing. */
  update(dt, p) {
    this.t += dt; this.src.length = 0; if (!p) return; if (dt > 0) { if (p.P?.diver) this._hull(dt, p); if (this.hole && (this.hole.t -= dt) <= 0) { this.push(this.hole.x, this.hole.z, 1.8, this.hole.a * 5, 14); this.hole = null; } for (const [x, z, r, a, f] of this.q_ || []) this.push(x, z, r, a, f); this.q_ = null; if (this.cavOn) this._cavity(dt, p); }
    for (const s of this.sheets) { if (!s.on) continue; if (s.wait > 0) { s.wait -= dt; s.m.visible = false; continue; } s.u.uT.value += dt; s.m.visible = s.u.uT.value > .01; if (!s.open && s.u.uT.value > s.u.uEnd.value + s.life) { s.on = false; s.m.visible = false; } }
    this.du.uNow.value = this.t; this.drops.step(this.t); this.bubs.step(this.t); if (this.active > 0 && dt > 0) { this.active -= dt; this._waves(dt, p); if (this.active <= 0) this.clear(); }
  }
  _waves(dt, p) {
    const n = this.q.n, dx = SPAN / n, u = this.wm.uniforms, O = this.e.u.uRipO.value; let X = this.ox, Z = this.oz; const cx = this.src.length ? this.src[0][0] : X + SPAN / 2, cz = this.src.length ? this.src[0][1] : Z + SPAN / 2, off = max(abs(cx - X - SPAN / 2), abs(cz - Z - SPAN / 2)); if (!O.w || off > SPAN) { this.clearKeep(); X = floor((cx - SPAN / 2) / dx) * dx; Z = floor((cz - SPAN / 2) / dx) * dx; this.active = max(this.active, 9); } else if (off > SPAN * .20) { X = floor((X + (cx - X - SPAN / 2) * min(1, dt * 6)) / dx) * dx; Z = floor((Z + (cz - Z - SPAN / 2) * min(1, dt * 6)) / dx) * dx; }     // whole cells only, so nothing blurs
    u.uShift.value.set((X - this.ox) / SPAN, (Z - this.oz) / SPAN); if (!O.w) u.uShift.value.set(0, 0); this.ox = X; this.oz = Z; for (let i = 0; i < 8; i++) { const s = this.src[i]; if (s) { u.uS.value[i].set((s[0] - X) / SPAN, (s[1] - Z) / SPAN, s[2] / SPAN, s[3]); u.uF.value[i] = s[4]; } else u.uS.value[i].z = 0; }
    const k = clamp(Math.round(dt * 60), 1, 4); u.uDt.value = min(dt / k, 1 / 50); for (let i = 0; i < k; i++) { u.uP.value = this.A.texture; this.e.pass(this.wm, this.B); [this.A, this.B] = [this.B, this.A]; u.uShift.value.set(0, 0); } this.e.u.uRip.value = this.A.texture; O.set(X, Z, 1 / SPAN, 1);
  }
  clearKeep() { const a = this.active; this.clear(); this.active = a; }
  /** Draw over the finished picture: sheets and drops above, air and bubbles below. */
  draw(cam, scene, depth, target, w, h) { const S = target.below ? this.below : this.above; if (!S.children.some((c) => c.visible)) return; const r = this.e.r; this.z.uDepth.value = depth; this.z.uScene.value = scene; this.z.uNFR.value.set(cam.near, cam.far, w, h); this.du.uH.value = h; r.setRenderTarget(target.rt); r.render(S, cam); }
  warm(r, cam) { r.compile(this.above, cam); r.compile(this.below, cam); this.e.fsMesh.material = this.wm; r.compile(this.e.fsScene, this.e.fsCam); }
  dispose() { this.A.dispose(); this.B.dispose(); this.sg.dispose(); }
}

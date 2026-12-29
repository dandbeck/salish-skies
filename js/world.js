// Streaming world: terrain quadtree, water, trees, buildings, bridges, landmarks.
import * as THREE from 'three';
import { COMMON, SEA } from './shaders.js';
import { RIPPLE } from './splash.js';

export const ORIGIN_E = 511920, ORIGIN_N = 5426920, WORLD = 163840, HALF = 81920;
const DATA = new URL('../data/', import.meta.url).href;
import { Local, LOC_VS, LOC_FS, FINE } from './local.js';
import { Seabed } from './seabed.js';
const G = 64, MAXL = 7;

/* ---------- decode worker ---------- */
function decodeGeo(u8, m, parts, cell) {
  const n = parts === 4 ? m * 2 - 1 : m, H = new Float32Array(n * n), T = new Uint8Array(n * n * 4), mm = m * m;
  const v = new Int32Array(mm); let lo = 1e9, hi = -1e9;
  for (let p = 0; p < parts; p++) {
    const o = p * mm * 2, ox = (p & 1) * (m - 1), oy = (p >> 1) * (m - 1);
    for (let y = 0, i = 0; y < m; y++) for (let x = 0; x < m; x++, i++) {
      let z = u8[o + i] | (u8[o + mm + i] << 8); if (z & 0x8000 && z > 65000) { /* tiny wrap guard */ }
      let d = (z >>> 1) ^ -(z & 1);
      if (y && x) d += v[i - 1] + v[i - m] - v[i - m - 1]; else if (x) d += v[i - 1]; else if (y) d += v[i - m];
      d &= 0xffff; v[i] = d;
      const h = d < 4000 ? d / 20 : 200 + (d - 4000) / 2, k = (oy + y) * n + ox + x;
      H[k] = h; T[k * 4 + 2] = d >> 8; T[k * 4 + 3] = d & 255; if (h < lo) lo = h; if (h > hi) hi = h;
    }
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const x0 = x ? x - 1 : 0, x1 = x < n - 1 ? x + 1 : x, y0 = y ? y - 1 : 0, y1 = y < n - 1 ? y + 1 : y;
    const dx = (H[y * n + x1] - H[y * n + x0]) / ((x1 - x0) * cell), dz = (H[y1 * n + x] - H[y0 * n + x]) / ((y1 - y0) * cell);
    const l = 1 / Math.sqrt(dx * dx + dz * dz + 1), k = (y * n + x) * 4;
    T[k] = Math.round((-dx * l * .5 + .5) * 255); T[k + 1] = Math.round((-dz * l * .5 + .5) * 255);
  }
  return { H, T, n, lo, hi };
}
async function gunzip(buf) {
  const s = new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip')));
  return new Uint8Array(await s.arrayBuffer());
}
let worker = null, wid = 0; const wcb = new Map();
try {
  const src = `${decodeGeo.toString()}\n${gunzip.toString()}\nonmessage=async e=>{const {id,buf,m,parts,cell}=e.data;try{const r=decodeGeo(await gunzip(buf),m,parts,cell);postMessage({id,r},[r.H.buffer,r.T.buffer]);}catch(x){postMessage({id,err:String(x)});}}`;
  worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  worker.onmessage = e => { const c = wcb.get(e.data.id); wcb.delete(e.data.id); e.data.err ? c.j(new Error(e.data.err)) : c.r(e.data.r); };
  worker.onerror = () => { worker = null; for (const c of wcb.values()) c.j(new Error('worker')); wcb.clear(); };
} catch { worker = null; }
async function geo(buf, m, parts, cell) {
  if (worker) try { return await new Promise((r, j) => { const id = ++wid; wcb.set(id, { r, j }); worker.postMessage({ id, buf, m, parts, cell }); }); } catch { }
  return decodeGeo(await gunzip(buf), m, parts, cell);
}
async function net(path, type) {
  for (let i = 0; ; i++) try { const r = await fetch(DATA + path); if (!r.ok) throw new Error(r.status + ' ' + path); return await r[type](); } catch (e) { if (i > 2) throw e; await new Promise(r => setTimeout(r, 400 << i)); }
}
// Tiles live in packs of neighbours (tools/pack.py). A few recent packs stay in memory; the browser cache holds the rest.
function frame(buf, o, n) { // one frame of a multi-frame WebP as a still image
  const src = new Uint8Array(buf, o, n), alpha = src[0] === 65, x = alpha ? 18 : 0, h = new Uint8Array(12 + x), d = new DataView(h.buffer), put = (s, p) => { for (let i = 0; i < 4; i++) h[p + i] = s.charCodeAt(i); };
  put('RIFF', 0); d.setUint32(4, 4 + x + n, true); put('WEBP', 8); if (alpha) { put('VP8X', 12); d.setUint32(16, 10, true); h[20] = 16; h.set(new Uint8Array(buf, o - 10, 6), 24); }   // size comes from the frame header
  return new Blob([h, src], { type: 'image/webp' });
}
let where = null; const packs = new Map();
async function get(path, type = 'arrayBuffer') {
  where ||= net('packs.json', 'json').then(j => { const m = new Map(); for (const k in j) for (const [f, o, n] of j[k]) m.set(f, [k, o, n]); return m; });
  const w = (await where).get(path); if (!w) return net(path, type); const [k, o, n] = w; let p = packs.get(k);
  if (p) packs.delete(k); else { p = net('pk/' + k, 'arrayBuffer'); p.catch(() => packs.delete(k)); if (packs.size >= 14) packs.delete(packs.keys().next().value); } packs.set(k, p);
  const b = await p; return type === 'blob' ? frame(b, o, n) : b.slice(o, o + n);
}
async function loadImg(path) {
  const b = await get(path, 'blob');
  const bm = await createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(bm); t.flipY = false; t.premultiplyAlpha = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true; t.onUpdate = () => { bm.close(); t.onUpdate = null; }; return t;
}
function geoTex(g) {
  const t = new THREE.DataTexture(g.T, g.n, g.n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; t.onUpdate = () => { t.image = { width: g.n, height: g.n, data: null }; g.T = null; t.onUpdate = null; }; return t;
}

/* ---------- shaders ---------- */
const GEO_GLSL = /* glsl */`
uniform sampler2D uGeo; uniform vec4 uGeoR; // texel origin xy, texels across node, texture size
float gh(ivec2 p){ vec4 t=texelFetch(uGeo,clamp(p,ivec2(0),ivec2(int(uGeoR.w)-1)),0); float v=floor(t.b*255.+.5)*256.+floor(t.a*255.+.5); return v<4000.?v/20.:200.+(v-4000.)*.5; }
float ghb(vec2 f){ vec2 p=uGeoR.xy+f*uGeoR.z; ivec2 i=ivec2(floor(p)); vec2 q=p-vec2(i); return mix(mix(gh(i),gh(i+ivec2(1,0)),q.x),mix(gh(i+ivec2(0,1)),gh(i+ivec2(1,1)),q.x),q.y); }
`;
const T_VS = COMMON.replace('precision highp sampler3D;', '') + GEO_GLSL + '#ifdef LOCAL\nvarying vec2 vLq;\n' + LOC_VS + '#endif\n' + /* glsl */`
attribute float skirt; uniform float uSize; uniform vec4 uImgR; varying vec2 vF,vI; varying vec3 vRel;
void main(){
  vec2 f=position.xz; float h=gh(ivec2(uGeoR.xy+f*uGeoR.z+.5));
#ifdef LOCAL
  vLq=(modelMatrix[3].xz-uLoc.xy+f*uSize)/uLoc.z; h=ghb(f); float lw=locW(vLq); if(lw>0.) h=mix(h,locH(vLq),lw);
#endif
  vec3 p=vec3(f.x*uSize,h-skirt*uSize*.03,f.y*uSize); vec3 rel=(modelMatrix*vec4(p,1.)).xyz-uCam;
  float drop=dot(rel.xz,rel.xz)/(2.*RE); p.y-=drop; rel.y-=drop;
  vF=f; vI=uImgR.xy+f*uImgR.z; vRel=rel; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}`;
const T_FS = COMMON + '#ifdef LOCAL\nvarying vec2 vLq;\n' + LOC_FS + '#endif\n' + /* glsl */`
#ifdef REFLECT_HILLS
#define WAVE_IT 3
#else
#define WAVE_IT 1
#endif
uniform sampler2D uImg,uGeo,uWave,uH,uOver; uniform vec4 uGeoR; uniform vec4 uRw[3]; uniform vec2 uRwW[3]; uniform float uWind;
${SEA}
${RIPPLE}
varying vec2 vF,vI; varying vec3 vRel;
float rwLight=0.;
vec3 runway(vec3 alb, vec2 p, float d){
  for(int k=0;k<3;k++){ if(uRwW[k].x<1.) continue; vec2 a=uRw[k].xy, ab=uRw[k].zw-a; float L=length(ab); vec2 u=ab/L; vec2 r=p-a; float x=dot(r,u), y=dot(r,vec2(-u.y,u.x)); float W=uRwW[k].x*.5;
    float aa=max(fwidth(y),.04), ax=max(fwidth(x),.04);
    #define BX(v,c,h,s) (1.-smoothstep((h)-(s)*.5,(h)+(s)*.5,abs((v)-(c))))
    float in_=BX(x,L*.5,L*.5+60.,ax)*BX(y,0.,W+7.,aa); if(in_<=0.) continue;
    vec2 q=vec2(x,y); vec4 n=texture(uNoise,q/61.), n2=texture(uNoise,q/7.3), n3=texture(uNoise,vec2(q.x/900.,q.y/23.));
    float main_=BX(x,L*.5,L*.5,ax)*BX(y,0.,W,aa);
    vec3 c=mix(vec3(.105,.103,.098),vec3(.072,.072,.075),main_)*(.8+.4*n.r)*(.86+.28*n2.a);
    c*=1.-.10*step(.985,fract(x/37.5))*main_;
    float e=min(x,L-x); 
    c*=1.-.45*smoothstep(900.,250.,abs(e-420.))*exp(-pow(abs(abs(y)-4.)/3.2,2.))*n3.r*1.6*main_;
    float m=0.;
    m+=BX(y,0.,.5,aa)*step(fract(x/61.),.5)*step(130.,e);
    m+=BX(abs(y),W-1.4,.5,aa);
    if(e>8.&&e<54.){ float s=abs(y)-2.; m+=step(0.,s)*step(abs(y),W-5.)*BX(fract(s/3.6),.5,.26,aa/3.6); }
    m+=BX(e,410.,24.,ax)*BX(abs(y),8.5,3.2,aa);
    m+=BX(e,215.,11.,ax)*BX(abs(y),7.,1.6,aa)+BX(e,560.,11.,ax)*BX(abs(y),6.4,1.,aa);
    c=mix(c,vec3(.52,.52,.5)*(.7+.35*n2.r),sat(m)*main_*(.62+.38*n.g));
    vec2 lp=vec2(fract(x/60.)*60.-30.,abs(y)-W-1.6); rwLight+=smoothstep(.45,.1,length(lp))*step(d,2500.)*(.15+uNight)*8.;
    alb=mix(alb,c,in_); }
  return alb; }
void main(){
  float d=length(vRel); vec3 V=-vRel/d; vec3 wp=vRel+uCam; wp.y=vRel.y+uCam.y+dot(vRel.xz,vRel.xz)/(2.*RE);
  vec4 t=texture(uImg,vI); vec3 alb=dec(t.rgb); float water=(1.-smoothstep(.6,.8,t.a))*(1.-smoothstep(.10,.2,dot(alb,vec3(.33)))*step(300.,wp.y));   // bright pixels high up are ice, whatever the water mask says
  vec2 gt=(uGeoR.xy+vF*uGeoR.z+.5)/uGeoR.w; vec2 ng=texture(uGeo,gt).rg*2.-1.; vec3 n=normalize(vec3(ng.x,sqrt(max(.02,1.-dot(ng,ng))),ng.y));
  float sun=min(hillShadow(wp),cloudShadow(wp)); vec3 col; float wf=0.;
#ifdef LOCAL
  float lw=locW(vLq); vec4 le=(texture(uLe,vLq)*255.-128.)/127.*1.4; vec3 lc=dec(texture(uLc,vLq).rgb); water=mix(water,smoothstep(.12,-.12,le.a),lw);
#endif
  if(water<.995){
    float lum=dot(alb,vec3(.3,.6,.1)); float veg=sat((alb.g-max(alb.r,alb.b*1.05))*45.); float forest=veg*smoothstep(.075,.04,lum); alb=mix(alb,vec3(lum)*vec3(.98,1.04,.72),veg*.34);
    vec4 a=texture(uNoise,wp.xz/23.7), b=texture(uNoise,wp.xz/141.), c=texture(uNoise,wp.xz/5.3), e=texture(uNoise,wp.xz/890.);
    float k0=exp(-d/900.),k1=exp(-d/4200.),k2=exp(-d/16000.);
    // forest canopy: crowns as small domes
    float cr=(a.g-.5)*k1*1.5+(b.g-.45)*k2*.9; float gr=(c.r-.5)*k0+(a.r-.5)*k1*.6+(b.r-.5)*k2*.5;
    alb*=1.+mix(gr*.75,cr*1.35,forest)+ (e.r-.5)*.18*(1.-water);
    if(forest>.02){ vec2 q=wp.xz/23.7; float s=1./256.; vec2 g=vec2(texture(uNoise,q+vec2(s,0.)).g-a.g,texture(uNoise,q+vec2(0.,s)).g-a.g)*k1*9.*forest; vec2 q2=wp.xz/141.; g+=vec2(texture(uNoise,q2+vec2(s*2.,0.)).g-b.g,texture(uNoise,q2+vec2(0.,s*2.)).g-b.g)*k2*6.*forest; n=normalize(n-vec3(g.x,0.,g.y)); }
    // cliffs: strata and cracks where it is steep
    float steep=smoothstep(.78,.55,n.y)*(1.-forest*.7); if(steep>.01){ float st=texture(uNoise,vec2((wp.x+wp.z)/310.,wp.y/47.)).r; float s2=texture(uNoise,vec2((wp.x-wp.z)/53.,wp.y/19.)).a; alb*=mix(1.,.55+.9*st*(.6+.7*s2),steep*(k2*.8+.2)); n=normalize(n+vec3(st-.5,0.,s2-.5)*steep*.9*k2); }
    if(d<9000.) alb=runway(alb,wp.xz,d);
    float sm=shadowMap(vRel,vec3(0.,1.,0.));
#ifdef LOCAL
    if(lw>0.){ float lc_=lw*(1.-.8*smoothstep(uLfar*.7,uLfar,d)); vec2 ln=texture(uLh,(vLq*576.+.5)/577.).rg*2.-1.; alb=mix(alb,locGround(lc,vLq*uLoc.z,le,d),lc_); lum=mix(lum,.1,lw); forest*=1.-lc_; n=normalize(mix(n,vec3(ln.x,sqrt(max(.02,1.-dot(ln,ln))),ln.y),lw)); sm=mix(sm,locSM(vRel,vec3(0.,1.,0.)),step(.5,lw)); }
#endif
 float ndl=max(dot(n,uSunDir),0.); float snow=smoothstep(.22,.45,lum);
    col=alb/PI*(uSunE*ndl*sun*sm+ambient(n)); 
    // snow and ice: sky sheen at a glance, a broad sun gloss, tight highlights on wind-polished ice, and sparkle close up
    float ice=snow*smoothstep(350.,900.,wp.y); col+=snow*(1.-ice)*uSunE*sun*pow(max(dot(n,normalize(V+uSunDir)),0.),30.)*.02;
    if(ice>.01){ vec4 i1=texture(uNoise,wp.xz/311.), i2=texture(uNoise,wp.xz/43.); vec3 ni=normalize(n+vec3(i1.r-.5,0.,i1.b-.5)*.30+vec3(i2.r-.5,0.,i2.b-.5)*.22*k1); vec3 H=normalize(V+uSunDir); float nh=max(dot(ni,H),0.), nv=max(dot(ni,V),0.02), nl=max(dot(ni,uSunDir),0.), fr=.10+.90*pow(1.-max(dot(H,V),0.),5.);
      float pol=smoothstep(.42,.62,i1.b*.6+i2.a*.25+smoothstep(.95,.7,n.y)*.2);
      float a1=.11, d1=nh*nh*(a1-1.)+1., a3=.014, d3=nh*nh*(a3-1.)+1.; float g=a1/(PI*d1*d1)*.9+a3/(PI*d3*d3)*pol*.8;
      vec3 R=reflect(-V,ni); R.y=abs(R.y)+.02; col+=ice*sky(normalize(R))*(.07+.80*pow(1.-nv,4.))*(.35+.65*pol);
      col+=ice*min(uSunE*sun*sm*nl*g*(fr*1.8+.03)/(4.*max(nv*nl,.05)),uSunE*2.2);
      if(d<2500.){ float s1=texture(uNoise,wp.xz/2.9+V.xz*.35).a*texture(uNoise,wp.zx/3.7-V.zx*.3).g; col+=ice*uSunE*sun*sm*nl*smoothstep(.52,.72,s1)*exp(-d/900.)*1.1*smoothstep(.5,.92,nh); } }
    // sunlight glowing through foliage when looking toward the sun
    col+=forest*alb*uSunE*sun*sm*pow(sat(dot(-V,uSunDir)),4.)*.22;
    // slightly wet dark edge by the shore
    col*=mix(1.,.72,sat(water*3.));
    col+=rwLight*vec3(1.,.72,.35);
  } 
  if(water>.005){
    vec2 p=wp.xz; vec2 wr=seaWarp(p); float gl=uWind*seaGust(p,wr);
#ifdef LOCAL
    gl*=1.-.8*lw;
#endif
    vec4 sw=sea(p,wr,d,gl);
    if(d<700.){ vec2 pd=V.xz/max(V.y,.10); float k=1.-smoothstep(350.,700.,d); for(int i=0;i<WAVE_IT;i++){ p=wp.xz+pd*clamp(sw.w,-1.2,1.2)*k; sw=sea(p,wr,d,gl); } }          // waves have height: shift the look-up along the view ray
    float f1=exp(-d/3800.),f2=exp(-d/1200.),f3=exp(-d/330.),f5=exp(-d/60.); vec3 rpl=ripple(wp.xz); vec2 sl=sw.xy+rpl.xy;
    vec3 wn=normalize(vec3(-sl.x,1.,-sl.y)); vec3 dx=dFdx(wn),dy=dFdy(wn);
    float var_=(.0022+.0045*(1.-f1)+.0075*(1.-f2)+.0085*(1.-f3))*gl*gl+min(.18*(dot(dx,dx)+dot(dy,dy)),.02);                                                      // widen the highlight where waves are finer than a pixel
    float nv=max(dot(wn,V),.0); // average fresnel over unresolved slopes
    float Fr=.02+.98*pow(1.-max(nv,sqrt(var_)*.55),5.)/(1.+9.*sqrt(var_));
    vec3 R=reflect(-V,wn); R.y=abs(R.y)+sqrt(var_)*.35; R=normalize(R); 
    vec3 refl=sky(R);
    { // clouds in the mirror
      float tc=(2000.-wp.y)/max(R.y,.05); vec2 q=wp.xz+R.xz*tc; float w=smoothstep(.06,.4,weather(q))*sat(R.y*7.); float mu=sat(dot(R,uSunDir)); refl=mix(refl,uSunE*(.05+.3*pow(mu,10.))+uSkyE*.15,w*.5); }
    #ifdef REFLECT_HILLS
    if(d<60000.){ vec3 rr=normalize(vec3(R.x,max(R.y*.8,.004),R.z)); float s=90.; for(int i=0;i<14;i++){ vec3 q=wp+rr*s; vec2 u=q.xz/163840.+.5; float h=textureLod(uH,u,0.).r; if(h>q.y+4.){ vec3 oa=dec(textureLod(uOver,u,0.).rgb); vec3 hc=oa/PI*(uSunE*.55*sat(dot(normalize(vec3(-rr.x,.7,-rr.z)),uSunDir)+.25)+uSkyE); vec3 T=exp(-airTau(10.,.02,s)); vec3 hz=sky(normalize(vec3(rr.x,.03,rr.z))); refl=mix(refl,hc*T+hz*(1.-T),smoothstep(0.,60.,h-q.y)); break; } s*=1.52; } }
    #endif
    float sm=shadowMap(vRel,vec3(0.,1.,0.));
    vec3 ow=dec(textureLod(uOver,wp.xz/163840.+.5,0.).rgb); vec3 wa=mix(alb,min(ow,alb*1.35+.002),smoothstep(.98,1.,water)); float wl=dot(wa,vec3(.33));       // the smooth regional colour: the detailed tiles carry compression blocks
     vec3 ba=max(mix(vec3(wl),wa,.85)-vec3(.0045,.0055,.0085),vec3(.0012,.0028,.003)); vec3 body=ba*.8/PI*(uSunE*max(uSunDir.y,0.)*sun*mix(1.,sm,.5)+uSkyE);
    body*=1.+(texture(uNoise,(p+wr*2.)*mat2(.7986,.6018,-.6018,.7986)/9100.).r-.5)*.3;
    body+=vec3(.004,.020,.019)*(uSunE*sun*sm*.16+uSkyE*.5)*smoothstep(.05,.9,sw.w)*(.35+pow(sat(dot(-V,uSunDir)*.5+.5),3.))*f2;                                    // light through the crests
    // sun glitter: GGX on the slope variance
    vec3 Hh=normalize(V+uSunDir); float nh=max(dot(wn,Hh),0.); float a2=max(var_*2.1,.00045); float den=nh*nh*(a2-1.)+1.; float D=a2/(PI*den*den);
    float gli=1.; if(d<5000.){ float g=texture(uNoise,p/3.1+uTime*.21).a*texture(uNoise,p.yx/4.7-uTime*.17).g; gli=mix(1.,smoothstep(.18,.62,g)*2.4,f2*smoothstep(60.,420.,d)); }
    vec3 spec=uSunE*D*(.02+.98*pow(1.-max(dot(Hh,V),0.),5.))*.25/max(nv,.12)*max(dot(wn,uSunDir),0.)*sun*sm*gli*smoothstep(0.,.03,uSunDir.y);
    vec3 wc=mix(body,refl,sat(Fr))+min(spec,vec3(26.));
    // whitecaps and shoreline wash
    float fo=smoothstep(.80,.95,texture(uNoise,p/vec2(38.,61.)+uTime*vec2(.006,.009)).r*.75+texture(uNoise,p/vec2(9.,17.)+uTime*.012).b*.45)*f1*smoothstep(.95,1.7,gl);
    if(d<900.){ float ff=texture(uNoise,p/5.3+uTime*.02).b*.55+texture(uNoise,p/1.7-uTime*.03).a*.45; fo=max(fo,smoothstep(.42,1.05,sw.w+ff*.55-.18)*smoothstep(.38,.62,ff)*(1.-smoothstep(300.,900.,d))*.8); }          // foam on the steepest crests
    if(rpl.z>.01){ vec2 fp=p+(texture(uNoise,p/9.).rb-.5)*2.2; float rf=texture(uNoise,p/13.-uTime*.004).r*.62+(1.-texture(uNoise,fp/19.+uTime*.002).a)*.26+(1.-texture(uNoise,fp/8.3).a)*.22+(1.-texture(uNoise,fp/2.9).a)*.12; fo=max(fo,smoothstep(.74-rpl.z*.42,.95-rpl.z*.40,rf)*1.1); wc+=vec3(.012,.075,.075)*(uSunE*max(uSunDir.y,.1)*.35+uSkyE*.6)*min(rpl.z,1.2)*(1.-Fr); }      // churned water: foam on top, pale with air below
    float shore=smoothstep(.02,.5,1.-water)*smoothstep(.35,.75,texture(uNoise,p/17.+uTime*.013).r+.18*sin(uTime*.7+(p.x+p.y)*.05))*exp(-d/3000.);
    wc=mix(wc,vec3(.62)/PI*(uSunE*max(uSunDir.y,.22)*sun+uSkyE*1.3),sat(fo*.85+shore*.5));
    col=mix(col,wc,water); if(water>=.995) col=wc; wf=water*sat(Fr);
  }
  gl_FragColor=vec4(col,1.-wf);
}`;

const SURF = /* glsl */`
#ifdef FRAG
vec3 flatN(vec3 rel){ vec3 n=normalize(cross(dFdx(rel),dFdy(rel))); return dot(n,rel)>0.?-n:n; }
#endif
vec3 c565(float c){ c=floor(c+.5); return dec(vec3(floor(c/2048.)/31.,mod(floor(c/32.),64.)/63.,mod(c,32.)/31.)); }
`;
const DEPTH_FS = `precision highp float; void main(){ gl_FragColor=vec4(1.); }`;
const H_VS = COMMON.replace('precision highp sampler3D;', '') + SURF + /* glsl */`
attribute vec4 iA,iB; attribute float part; varying vec3 vRel,vC,vL; varying vec4 vK; uniform float uFar; uniform vec4 uHide;
void main(){
  vec2 hq=modelMatrix[3].xz-uHide.xy+iA.xy/12.5; if(uHide.w>0.&&min(hq.x,hq.y)>8.&&max(hq.x,hq.y)<uHide.z-8.){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float seed=hash12(iA.xy*.017+iB.zz); float L=iA.z*.1,W=iA.w*.1,h=iB.x*.1; float a=iB.y/65535.*PI; float c=cos(a),s=sin(a);
  float gab=step(.24,fract(seed*7.3)); float ev=mix(h,max(h-min(W*.36,h*.45),h*.5),gab);
  vec3 p=position; float y=p.y<.5?-3.:(p.y<1.5?ev:h); vec2 sz=vec2(L,W)*.5; if(part>.5) sz+=.45; 
  if(p.y>1.5){ sz=vec2(L*.5+(part>.5?.45:0.),0.); if(gab<.5){ sz.y=W*.5+.45; } }
  vec2 q=p.xz*sz; if(p.y>1.5) q=vec2(p.x*sz.x,p.z*sz.y);
  if(part>.5&&p.y<1.5&&gab>.5) y-=.28;
  vec3 wp=vec3(iA.x/12.5+q.x*c-q.y*s, iB.z*.1+y, iA.y/12.5+q.x*s+q.y*c);
  vec3 rel=(modelMatrix*vec4(wp,1.)).xyz-uCam; float dd=length(rel.xz); float k=1.-smoothstep(uFar*.86,uFar,dd); wp.y=mix(iB.z*.1-4.,wp.y,k);
  float drop=dd*dd/(2.*RE); wp.y-=drop; rel=(modelMatrix*vec4(wp,1.)).xyz-uCam;
  vRel=rel; vC=c565(iB.w); vK=vec4(seed,part,abs(p.x)>.9&&part<.5?q.y:q.x,y); vL=vec3(q.x,y,q.y);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(wp,1.);
}`;
const H_FS = COMMON + SURF + /* glsl */`
varying vec3 vRel,vC,vL; varying vec4 vK;
void main(){
  vec3 n=flatN(vRel); float d=length(vRel); vec3 V=-vRel/d; vec3 wp=vRel+uCam; vec3 alb; float s=vK.x; vec3 em=vec3(0.);
  if(vK.y>.5){ vec3 pal=s<.3?vec3(.09,.09,.095):s<.55?vec3(.15,.145,.14):s<.72?vec3(.12,.075,.055):s<.86?vec3(.06,.062,.066):vec3(.2,.19,.18); alb=mix(vC,pal,.55)*(.82+.36*texture(uNoise,vL.xz/6.1).a); alb*=1.-.13*step(.86,fract(vL.z/.9))*exp(-d/160.); if(n.y>.99) alb*=.9; }
  else { vec3 pal=s<.35?vec3(.55,.53,.48):s<.5?vec3(.36,.33,.27):s<.62?vec3(.22,.27,.3):s<.75?vec3(.3,.18,.13):s<.88?vec3(.45,.45,.44):vec3(.18,.22,.17); alb=pal*.8;
    vec2 g=vec2(vK.z/2.7+s*3.,vL.y/2.75); vec2 f=abs(fract(g)-.5); vec2 fw=fwidth(g); vec2 w=1.-smoothstep(vec2(.24,.25)-fw*.5,vec2(.24,.25)+fw*.5,f); float win=w.x*w.y*step(.2,vL.y); win=mix(win,.22,sat(max(fw.x,fw.y)*1.4)); float r=hash12(floor(g)+s*91.);
    vec3 gl=vec3(.018)+sky(reflect(-V,n))*.16; alb=mix(alb,vec3(.03),win); em=win*gl*(1.-uNight)+win*step(.55,r)*uNight*vec3(1.,.62,.28)*.35; }
  float sun=min(hillShadow(wp),cloudShadow(wp))*shadowMap(vRel,n); 
  vec3 col=alb/PI*(uSunE*max(dot(n,uSunDir),0.)*sun+ambient(n)*mix(.62,1.,sat(vL.y*.2+.2)))+em;
  gl_FragColor=vec4(col,1.);
}`;
const P_VS = COMMON.replace('precision highp sampler3D;', '') + SURF + /* glsl */`
attribute vec4 aA; attribute vec2 aB; varying vec3 vRel,vC,vP; varying vec4 vA; varying float vS;
void main(){ vec3 p=position; vec3 rel=(modelMatrix*vec4(p,1.)).xyz-uCam; float dr=dot(rel.xz,rel.xz)/(2.*RE); p.y-=dr; rel.y-=dr; vRel=rel; vA=aA; vC=c565(aB.x); vS=aB.y; vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`;
const P_FS = COMMON + SURF + /* glsl */`
varying vec3 vRel,vC,vP; varying vec4 vA; varying float vS;
void main(){
  vec3 n=flatN(vRel); float d=length(vRel); vec3 V=-vRel/d; vec3 wp=vRel+uCam; float H=vA.z, y=vP.y-vA.w; float s=vS; vec3 alb,em=vec3(0.); float glass=0.;
  if(vA.y>.5){ alb=vC*(.8+.4*texture(uNoise,vP.xz/17.).r); alb=mix(alb,vec3(dot(alb,vec3(.33)))*1.1,.35);
    vec2 q=vP.xz/7.; float u=hash12(floor(q)+s*31.); vec2 f=abs(fract(q)-.5); float bx=step(.86,u)*step(max(f.x,f.y),.28); alb=mix(alb,vec3(.28)*(.6+u*.5),bx*exp(-d/2600.)*.8); n=vec3(0.,1.,0.); }
  else {
    float tower=step(24.,H); float fl=mix(3.6,3.05,tower); float bw=mix(3.4,1.55,tower)*(.85+.5*fract(s*13.7));
    vec2 g=vec2(vA.x/bw,y/fl); vec2 fw=fwidth(g); vec2 f=fract(g); float id=hash12(floor(g)+floor(s*977.)); float fade=sat(1.6-max(fw.x,fw.y)*1.5);
    bool curtain=s<mix(.12,.62,tower);
    vec3 fr=curtain?(fract(s*37.)<.5?vec3(.36,.37,.37):vec3(.5,.5,.48)):(fract(s*51.)<.3?vec3(.42,.38,.32):fract(s*51.)<.5?vec3(.24,.13,.10):fract(s*51.)<.75?vec3(.5,.49,.46):vec3(.3,.3,.3));
    vec2 hw=curtain?vec2(.44,.36):vec2(.27,.27); vec2 a=abs(f-vec2(.5,curtain?.56:.52)); vec2 w=1.-smoothstep(hw-fw*.5,hw+fw*.5,a); float win=mix(curtain?.62:.29,w.x*w.y,fade); if(y<fl*.95) win*=.75; if(H-y<1.2) win=0.;
    // balcony stripes on condo towers
    if(tower>.5&&fract(s*7.7)<.6){ float b=step(.55,fract(vA.x/11.+s)); fr=mix(fr,vec3(.55),b*.5); win*=1.-b*.28; }
    vec3 tint=fract(s*19.)<.45?vec3(.55,.8,.78):fract(s*19.)<.75?vec3(.55,.68,.85):vec3(.6,.6,.58);
    fr*=.62+.55*fract(s*83.); alb=mix(fr*.8*(.82+.3*texture(uNoise,vec2(vA.x,y)/31.).r),tint*.02,win); alb*=1.-.35*smoothstep(.06,.0,abs(f.y-.02))*fade*(1.-win); glass=win;
    vec3 bn=normalize(n+vec3(id-.5,(fract(id*7.)-.5)*.6,fract(id*13.)-.5)*.035*fade); vec3 R=reflect(-V,bn); float F=.09+.91*pow(1.-max(dot(bn,V),0.),5.); 
    vec3 rs=R.y>0.?sky(R):uSkyE*.05; rs=mix(rs,vec3(.05)*(uSunE*.2+uSkyE),smoothstep(.12,-.05,R.y)*.7);
    float ss=min(hillShadow(wp),cloudShadow(wp)); vec3 Hh=normalize(V+uSunDir); rs+=uSunE*ss*pow(max(dot(bn,Hh),0.),900.)*60.*smoothstep(0.,.05,dot(n,uSunDir));
    float blind=step(.72,fract(id*17.)); em=win*(rs*tint*mix(F,1.,curtain?.16:.05)+blind*(1.-F)*vec3(.10,.095,.085)*(uSunE*.06*sat(dot(n,uSunDir)+.3)+uSkyE*.3)*fade); em+=win*step(.52,id)*uNight*mix(vec3(1.,.7,.38),vec3(.8,.9,1.),step(.8,fract(id*31.)))*.42;
  }
  float sun=min(hillShadow(wp),cloudShadow(wp))*shadowMap(vRel,n);
  float ao=vA.y>.5?1.:mix(.32,1.,sat(y/30.));
  gl_FragColor=vec4(alb/PI*(uSunE*max(dot(n,uSunDir),0.)*sun+ambient(n)*ao)+em,1.);
}`;
const S_VS = COMMON.replace('precision highp sampler3D;', '') + /* glsl */`
attribute vec3 color; varying vec3 vRel,vCol; void main(){ vec3 p=position; vec3 rel=(modelMatrix*vec4(p,1.)).xyz-uCam; float dr=dot(rel.xz,rel.xz)/(2.*RE); p.y-=dr; rel.y-=dr; vRel=rel; vCol=color; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`;
const S_FS = COMMON + SURF + /* glsl */`
varying vec3 vRel,vCol; void main(){ vec3 n=flatN(vRel); vec3 wp=vRel+uCam; vec3 V=-normalize(vRel); float sun=min(hillShadow(wp),cloudShadow(wp))*shadowMap(vRel,n); float b=.88+.2*texture(uNoise,vec2(wp.x+wp.z,wp.y)/19.).r;
 vec3 c=vCol*b/PI*(uSunE*max(dot(n,uSunDir),0.)*sun+ambient(n)); c+=sky(reflect(-V,n)*vec3(1.,.5,1.)+vec3(0.,.4,0.))*.035; gl_FragColor=vec4(c,1.); }`;
const TR_VS = COMMON.replace('precision highp sampler3D;', '') + GEO_GLSL + /* glsl */`
uniform sampler2D uImg; uniform vec4 uImgR,uPatch,uHide; uniform float uSize,uTreeR,uCells; varying vec3 vRel,vN,vA; varying float vY;
void main(){
  float id=float(gl_InstanceID); vec2 c=vec2(mod(id,uCells),floor(id/uCells)); vec2 wc=uPatch.zw*uCells+c; vec2 r=hash22(mod(wc,8192.)+3.1); vec2 r2=hash22(mod(wc,8192.)+71.7);
  float cs=320./uCells; vec2 loc=uPatch.xy+(c+.08+r*.84)*cs; vec2 f=loc/uSize;
  vec4 t=textureLod(uImg,uImgR.xy+f*uImgR.z,1.); vec3 a=dec(t.rgb); float lum=dot(a,vec3(.3,.6,.1));
  float veg=sat((a.g-max(a.r*1.0,a.b*1.05))*95.); float p=veg*smoothstep(.105,.045,lum); 
  bool on=t.a>.86&&r2.x<p*1.08;
  if(uHide.w>0.){ vec2 hq=modelMatrix[3].xz-uHide.xy+loc; hq=min(hq,uHide.z-hq); if(min(hq.x,hq.y)>45.*r2.y) on=false; }
  float y=ghb(f); vec3 b=vec3(loc.x,y,loc.y); vec3 rel=(modelMatrix*vec4(b,1.)).xyz-uCam; float d=length(rel.xz); if(!on||d>uTreeR||y<.9){ gl_Position=vec4(2.,2.,2.,1.); vRel=vec3(0.);vN=vec3(0.);vA=vec3(0.);vY=0.; return; }
  float dense=smoothstep(.06,.03,lum); float H=mix(7.,14.,dense)*(.65+.8*r2.y)*smoothstep(uTreeR,uTreeR*.8,d)*mix(1.,.6,smoothstep(900.,1700.,y)); float W=H*mix(.46,.29,dense)*(.85+.4*r.x);
  float an=r.y*6.28; float ca=cos(an),sa=sin(an); vec3 q=position; q.xz=mat2(ca,-sa,sa,ca)*q.xz; vec3 lp=q*vec3(W,H,W); lp.y-=.4;
  vec3 wn=normalize(vec3(normal.x*ca-normal.z*sa,normal.y,normal.x*sa+normal.z*ca));
  b+=lp; b.y-=d*d/(2.*RE); vRel=(modelMatrix*vec4(b,1.)).xyz-uCam; vN=wn; vA=mix(a,vec3(.028,.045,.02),.35)*(.75+.6*r2.y)*vec3(1.+.25*(r.x-.5),1.,1.); vY=position.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(b,1.);
}`;
const TR_FS = COMMON + /* glsl */`
varying vec3 vRel,vN,vA; varying float vY; void main(){ vec3 wp=vRel+uCam; vec3 n=normalize(vN); vec3 V=normalize(vRel); float d=length(vRel); vec4 t=texture(uNoise,vec2(wp.x*.7+wp.z*.7,wp.y)/6.); float sun=min(hillShadow(wp),cloudShadow(wp))*shadowMap(vRel,n);
 float nd=dot(n,uSunDir); float lit=max(nd*.75+.25,0.); vec3 a=vA*mix(1.,.55+.95*t.a,exp(-d/900.)); vec3 c=a/PI*(uSunE*lit*sun*mix(.45,1.2,vY)+ambient(n)*mix(.35,1.05,vY)); c+=a*uSunE*sun*pow(max(dot(V,uSunDir),0.),5.)*.28*vY; gl_FragColor=vec4(c,1.); }`;

/* ---------- world ---------- */
const keyOf = (L, x, y) => L + '/' + x + '_' + y;
export class World {
  constructor(renderer, shared, q) {
    this.r = renderer; this.u = shared; this.q = q; this.scene = new THREE.Scene(); this.scene.matrixWorldAutoUpdate = true;
    this.quads = new Map(); this.uploads = []; this.inflight = 0; this.want = []; this.frame = 0; this.leaves = []; this.pool = []; this.cells = new Map(); this.stats = {}; this.ready = 0;
    this.frustum = new THREE.Frustum(); this.box = new THREE.Box3(); this.m4 = new THREE.Matrix4(); this.local = new Local(this);
    this.sea = new Seabed(this, async p => (await where)?.has(p) ? gunzip(await get(p)) : null);   // loads nothing until a Puffin flies
  }
  async init(onProgress) {
    const [idx, geoj, wb, rb, over] = await Promise.all([get('index.json', 'json'), get('geo.json', 'json'), get('world.bin'), get('root.bin'), loadImg('img/root.webp')]);
    onProgress?.(.3); this.hi5 = new Set(idx.i5); this.hi6 = new Set(idx.i6); this.bldIndex = new Set(idx.b); this.geo = geoj;
    const w = await gunzip(wb), N = 1024, H = this.H = new Float32Array(N * N), half = new Uint16Array(N * N); this.HN = N;
    for (let i = 0; i < N * N; i++) { const v = w[i] | w[i + N * N] << 8; H[i] = v < 4000 ? v / 20 : 200 + (v - 4000) / 2; half[i] = THREE.DataUtils.toHalfFloat(H[i]); }
    this.hTex = new THREE.DataTexture(half, N, N, THREE.RedFormat, THREE.HalfFloatType); this.hTex.magFilter = this.hTex.minFilter = THREE.LinearFilter; this.hTex.needsUpdate = true;
    const g = await geo(rb, 129, 1, WORLD / 128);
    this.rootQ = { ox: -HALF, oz: -HALF, size: WORLD, img: over, geo: geoTex(g), H: g.H, n: g.n, lo: g.lo, hi: g.hi }; this.overTex = over;
    this.root = this.node(0, 0, 0, -HALF, -HALF, WORLD, this.rootQ, this.rootQ);
    this.runways = geoj.runways; this.landmarks = geoj.landmarks.map(l => ({ name: l[0], x: l[1], y: l[2], z: l[3], kind: l[4] }));
    this.materials(); this.buildStatics(); onProgress?.(.5);
    this.far = []; for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (x !== 1 || y !== 1) this.far.push({ x, y, ox: -HALF + (x - 1) * WORLD, oz: -HALF + (y - 1) * WORLD, nodes: null, st: 0 });
  }
  node(L, x, y, ox, oz, size, iq, gq) { return { L, x, y, ox, oz, size, iq, gq, kids: null }; }
  materials() {
    const defs = {}; if (this.q.shadows) defs.USE_SM = 1; const u = this.u; u.uHide = this.local.hide;
    const mk = (vs, fs, un = {}, d = {}) => new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: '#define FRAG\n' + fs, uniforms: { ...u, ...un }, defines: { ...defs, ...d } });
    this.mk = mk; u.uH.value = this.hTex; u.uOver.value = this.overTex;
    const td = this.q.hillReflect ? { REFLECT_HILLS: 1 } : {};
    this.terrainMat = loc => { const m = mk(T_VS, T_FS, { ...(loc && this.local.u), uImg: { value: null }, uGeo: { value: null }, uGeoR: { value: new THREE.Vector4() }, uImgR: { value: new THREE.Vector4() }, uSize: { value: 1 } }, loc ? { ...td, LOCAL: 1 } : td); return m; };
    this.houseMat = mk(H_VS, H_FS, { uFar: { value: this.q.houseR } }); this.polyMat = mk(P_VS, P_FS); this.statMat = mk(S_VS, S_FS); this.statMat.side = THREE.DoubleSide; this.houseMat.side = THREE.DoubleSide;
    this.depthMats = new Map([[this.houseMat, mk(H_VS, DEPTH_FS, { uFar: this.houseMat.uniforms.uFar })], [this.polyMat, mk(P_VS, DEPTH_FS)], [this.statMat, mk(S_VS, DEPTH_FS)]]);
    for (const m of this.depthMats.values()) { m.side = THREE.DoubleSide; m.colorWrite = false; }
    // shared grid with skirts
    const P = [], S = [], I = [], n = G + 1; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { P.push(x / G, 0, y / G); S.push(0); }
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { const a = y * n + x; I.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
    const edge = (f) => { const b = P.length / 3; for (let i = 0; i < n; i++) { const [x, y] = f(i); P.push(x / G, 0, y / G); S.push(1); } for (let i = 0; i < G; i++) { const [x, y] = f(i), [x2, y2] = f(i + 1), a = y * n + x, c = y2 * n + x2; I.push(a, c, b + i, c, b + i + 1, b + i); } };
    edge(i => [i, 0]); edge(i => [G - i, G]); edge(i => [0, G - i]); edge(i => [G, i]);
    const g = this.grid = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('skirt', new THREE.Float32BufferAttribute(S, 1)); g.setIndex(I);
    // tree: stacked cones
    const tp = [], tn = [], cone = (y0, y1, r, k) => { for (let i = 0; i < k; i++) { const a = i / k * 6.2832, b = (i + 1) / k * 6.2832, m = (a + b) / 2; tp.push(Math.cos(a) * r, y0, Math.sin(a) * r, 0, y1, 0, Math.cos(b) * r, y0, Math.sin(b) * r); tn.push(Math.cos(a), .35, Math.sin(a), Math.cos(m) * .5, .9, Math.sin(m) * .5, Math.cos(b), .35, Math.sin(b)); } };
    if (this.q.treeLod > 1) { cone(.06, .55, .5, 6); cone(.34, .8, .36, 6); cone(.6, 1, .22, 5); } else { cone(.05, .7, .5, 5); cone(.45, 1, .3, 4); }
    this.treeCells = this.q.treeCells; const tg = this.treeGeo = new THREE.InstancedBufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3)); tg.setAttribute('normal', new THREE.Float32BufferAttribute(tn, 3)); tg.instanceCount = this.treeCells ** 2;
    this.treePool = [];
    // gable house
    const hp = [], hq = [], quad = (a, b, c, d, k) => { hp.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) hq.push(k); }, tri = (a, b, c, k) => { hp.push(...a, ...b, ...c); hq.push(k, k, k); };
    quad([-1, 0, -1], [1, 0, -1], [1, 1, -1], [-1, 1, -1], 0); quad([-1, 0, 1], [1, 0, 1], [1, 1, 1], [-1, 1, 1], 0); quad([-1, 0, -1], [-1, 0, 1], [-1, 1, 1], [-1, 1, -1], 0); quad([1, 0, -1], [1, 0, 1], [1, 1, 1], [1, 1, -1], 0);
    tri([-1, 1, -1], [-1, 1, 1], [-1, 2, 0], 0); tri([1, 1, -1], [1, 1, 1], [1, 2, 0], 0); quad([-1, 1, -1], [1, 1, -1], [1, 2, 0], [-1, 2, 0], 1); quad([-1, 1, 1], [1, 1, 1], [1, 2, 0], [-1, 2, 0], 1);
    this.hPos = new THREE.Float32BufferAttribute(hp, 3); this.hPart = new THREE.Float32BufferAttribute(hq, 1);
  }
  /* --- heights for physics --- */
  heightAt(x, z) {
    if (x < -HALF || x > HALF || z < -HALF || z > HALF) { // beyond the detailed map: the coarse ring, then open sea
      const i = Math.floor((x + HALF) / WORLD) + 1, j = Math.floor((z + HALF) / WORLD) + 1; if (i < 0 || j < 0 || i > 2 || j > 2) return 0;
      const f = this.far[(j * 3 + i) - (j * 3 + i > 4 ? 1 : 0)]; return f && f.H ? bil(f.H, f.n, (x - f.ox) / WORLD * (f.n - 1), (z - f.oz) / WORLD * (f.n - 1)) * .1 : 0;
    }
    const u = (x + HALF) / 10240, v = (z + HALF) / 10240, i = Math.floor(u), j = Math.floor(v);
    if (i >= 0 && j >= 0 && i < 16 && j < 16) { const q = this.quads.get(keyOf(4, i, j)); if (q && q.H && q.n === 513) return bil(q.H, 513, (u - i) * 512, (v - j) * 512); }
    const a = (x + HALF) / 160 - .5, b = (z + HALF) / 160 - .5; return this.H ? bil(this.H, this.HN, a, b) : 0;
  }
  isWater(x, z) { return this.heightAt(x, z) < .6; }
  obstacleAt(x, z) {
    const g = this.heightAt(x, z), c = this.cells.get(Math.floor((x + HALF) / 5120) + '_' + Math.floor((z + HALF) / 5120)); if (!c || !c.grid) return g;
    const lx = x - c.ox, lz = z - c.oz, l = c.grid.get(Math.floor(lx / 80) * 1000 + Math.floor(lz / 80)); let top = g; if (l) for (const p of l) if (p.y > top && !(p.loc && this.local.on) && pip(c.V, p.s, p.n, lx, lz)) top = p.y; return top;
  }
  /* --- streaming --- */
  request(key, pri, L, x, y) {
    let q = this.quads.get(key); if (q) { q.used = this.frame; q.pri = pri; return q; }
    q = { key, L, x, y, st: 0, used: this.frame, pri, img: null, geo: null, H: null }; this.quads.set(key, q); this.want.push(q); return q;
  }
  async load(q) {
    q.st = 1; this.inflight++;
    try {
      const { L, x, y } = q, hasI = L <= 4 || (L === 5 ? this.hi5 : this.hi6).has(x + '_' + y), hasG = L <= 4, sz = WORLD / 2 ** L; q.size = sz; q.ox = -HALF + x * sz; q.oz = -HALF + y * sz;
      const m = L === 4 ? 257 : 129; const [img, gb] = await Promise.all([hasI ? loadImg(`img/${L}/${x}_${y}.webp`) : null, hasG ? get(`hgt/${L}/${x}_${y}.bin`).then(b => geo(b, m, 4, sz / 2 / (m - 1))) : null]);
      if (q.dead) { img?.dispose(); return; }
      if (gb) { q.geo = geoTex(gb); q.n = gb.n; q.lo = gb.lo; q.hi = gb.hi; if (L === 4) q.H = gb.H; }
      q.img = img; this.uploads.push(q); q.st = 2;
    } catch (e) { console.warn(e); q.st = 9; q.retry = this.frame + 300; } finally { this.inflight--; }
  }
  pump() {
    for (const q of this.quads.values()) if (q.st === 9 && this.frame > q.retry) { q.st = 0; this.want.push(q); }
    this.want = this.want.filter(q => q.st === 0 && !(q.used < this.frame - 60 && this.quads.delete(q.key)));
    this.want.sort((a, b) => a.pri - b.pri); while (this.inflight < this.q.net && this.want.length) this.load(this.want.shift());
    const k = this.uploads.length > 12 ? 3 : 1; for (let i = 0; i < k && this.uploads.length; i++) { this.uploads.sort((a, b) => a.pri - b.pri); const q = this.uploads.shift(); if (q.dead) continue; if (q.img) { q.img.anisotropy = this.q.aniso; this.r.initTexture(q.img); } if (q.geo) this.r.initTexture(q.geo); q.st = 3; }
    if (this.quads.size > this.q.maxQuads && this.frame % 20 === 0) { const l = [...this.quads.values()].filter(q => q.st === 3 && q.used < this.frame - 90).sort((a, b) => a.used - b.used); for (const q of l.slice(0, Math.max(0, this.quads.size - this.q.maxQuads))) { q.dead = true; q.img?.dispose(); q.geo?.dispose(); this.quads.delete(q.key); } }
  }
  visit(n, cx, cy, cz) {
    const gq = n.gq, dx = Math.max(n.ox - cx, 0, cx - n.ox - n.size), dz = Math.max(n.oz - cz, 0, cz - n.oz - n.size), dy = Math.max(cy - gq.hi, gq.lo - cy, 0), d = Math.hypot(dx, dy, dz);
    if (n.L < (this.local.hit(n) ? FINE : MAXL) && d < n.size * this.q.lod * (n.L < 8 ? 1 : n.L === 9 && !this.q.shadows ? .3 : .75)) {
      const L = n.L, hasOwn = L <= 4 || (L === 5 && this.hi5.has(n.x + '_' + n.y)) || (L === 6 && this.hi6.has(n.x + '_' + n.y)); let q = null, ok = true;
      if (hasOwn) { q = this.request(keyOf(L, n.x, n.y), d / n.size + L * .15, L, n.x, n.y); ok = q.st === 3; }
      if (ok) {
        if (!n.kids || n.kq !== q) { const s = n.size / 2; n.kq = q; n.kids = [0, 1, 2, 3].map(i => this.node(L + 1, n.x * 2 + (i & 1), n.y * 2 + (i >> 1), n.ox + (i & 1) * s, n.oz + (i >> 1) * s, s, q?.img ? q : n.iq, q?.geo ? q : n.gq)); }
        else for (const k of n.kids) { if (!q?.img) k.iq = n.iq; if (!q?.geo) k.gq = n.gq; }
        for (const k of n.kids) this.visit(k, cx, cy, cz); return;
      }
    }
    this.leaves.push(n);
  }
  bind(u, n) {
    const i = n.iq, g = n.gq, s = n.size; u.uImg.value = i.img; u.uGeo.value = g.geo; u.uSize.value = s; u.uImgR.value.set((n.ox - i.ox) / i.size, (n.oz - i.oz) / i.size, s / i.size, 0);
    const c = (g.n - 1) / g.size; u.uGeoR.value.set((n.ox - g.ox) * c, (n.oz - g.oz) * c, s * c, g.n);
  }
  update(cam) {
    this.frame++; this.local.update(cam); const p = cam.position, cx = p.x, cy = p.y, cz = p.z; this.leaves.length = 0;
    this.visit(this.root, cx, cy, cz);
    for (const f of this.far) {
      if (f.st === 0 && this.inflight < 3 && this.ready > 20) { f.st = 1; const sz = WORLD; Promise.all([loadImg(`img/far/${f.x}_${f.y}.webp`), get(`hgt/far/${f.x}_${f.y}.bin`).then(b => geo(b, 257, 4, 320))]).then(([img, g]) => { const q = { ox: f.ox, oz: f.oz, size: sz, img, geo: geoTex(g), n: g.n, lo: g.lo, hi: g.hi }; f.nodes = [0, 1, 2, 3].map(i => this.node(9, 0, 0, f.ox + (i & 1) * sz / 2, f.oz + (i >> 1) * sz / 2, sz / 2, q, q)); f.n = g.n; f.H = Int16Array.from(g.H, h => h * 10); f.st = 3; }).catch(() => { f.st = 0; }); }
      if (f.nodes) this.leaves.push(...f.nodes);
    }
    this.pump(); this.ready = 0; for (const q of this.quads.values()) if (q.st === 3) this.ready++;
    this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.m4);
    let k = 0, kl = 0; this.nearLeaves = [];
    for (const n of this.leaves) {
      const far = Math.max(Math.abs(n.ox + n.size / 2 - cx), Math.abs(n.oz + n.size / 2 - cz)) + n.size, drop = far * far / 12742000; this.box.min.set(n.ox, n.gq.lo - 60 - drop, n.oz); this.box.max.set(n.ox + n.size, n.gq.hi + 40, n.oz + n.size); if (n.L >= 5 && n.size < 6000) this.nearLeaves.push(n);
      if (!this.frustum.intersectsBox(this.box)) continue;
      const loc = this.local.hit(n), pool = loc ? this.local.pool : this.pool; let m = pool[loc ? kl : k]; if (!m) { m = new THREE.Mesh(this.grid, this.terrainMat(loc)); m.frustumCulled = false; m.matrixAutoUpdate = false; pool.push(m); this.scene.add(m); } if (loc) kl++; else k++;
      m.visible = true; this.bind(m.material.uniforms, n); m.matrix.makeTranslation(n.ox, 0, n.oz); m.matrixWorldNeedsUpdate = true; m.renderOrder = n.size;
    }
    for (let i = k; i < this.pool.length; i++) this.pool[i].visible = false; for (let i = kl; i < this.local.pool.length; i++) this.local.pool[i].visible = false; this.stats.tiles = k + kl; this.stats.quads = this.quads.size;
    this.trees(cx, cy, cz); this.buildings(cx, cy, cz); this.nearRunways(cx, cz);
  }
  get loading() { return this.want.length + this.inflight + this.uploads.length; }
  trees(cx, cy, cz) {
    let k = 0; const R = this.q.treeR, S = 320; const agl = cy - this.heightAt(cx, cz);
    if (R && agl < R * 1.2) { const i0 = Math.floor((cx + HALF - R) / S), i1 = Math.floor((cx + HALF + R) / S), j0 = Math.floor((cz + HALF - R) / S), j1 = Math.floor((cz + HALF + R) / S);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = i * S - HALF, z = j * S - HALF, ddx = x + 160 - cx, ddz = z + 160 - cz; if (ddx * ddx + ddz * ddz > (R + 160) ** 2 || this.local.covers(x, z, S)) continue;
        let n = null; for (const l of this.nearLeaves) if (x >= l.ox && z >= l.oz && x < l.ox + l.size && z < l.oz + l.size) { n = l; break; } if (!n || n.gq.hi < 1) continue;
        const h = this.heightAt(x + 160, z + 160); this.box.min.set(x, h - 190, z); this.box.max.set(x + S, h + 220, z + S); if (!this.frustum.intersectsBox(this.box)) continue;
        let m = this.treePool[k]; if (!m) { const mt = this.mk(TR_VS, TR_FS, { uImg: { value: null }, uGeo: { value: null }, uGeoR: { value: new THREE.Vector4() }, uImgR: { value: new THREE.Vector4() }, uSize: { value: 1 }, uPatch: { value: new THREE.Vector4() }, uTreeR: { value: R }, uCells: { value: this.treeCells } }); mt.side = THREE.DoubleSide; m = new THREE.Mesh(this.treeGeo, mt); m.frustumCulled = false; m.matrixAutoUpdate = false; this.treePool.push(m); this.scene.add(m); } k++;
        m.visible = true; this.bind(m.material.uniforms, n); m.material.uniforms.uPatch.value.set(x - n.ox, z - n.oz, i, j); m.matrix.makeTranslation(n.ox, 0, n.oz); m.matrixWorldNeedsUpdate = true;
      } }
    for (let i = k; i < this.treePool.length; i++) this.treePool[i].visible = false; this.stats.trees = k;
  }
  buildings(cx, cy, cz) {
    const R = this.q.polyR, S = 5120; if (this.frame % 6 === 0) {
      const ci = Math.floor((cx + HALF) / S), cj = Math.floor((cz + HALF) / S), n = Math.ceil(R / S); let best = null, bd = 1e9;
      for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) { const k = i + '_' + j; if (!this.bldIndex.has(k) || this.cells.has(k)) continue; const d = Math.hypot(-HALF + (i + .5) * S - cx, -HALF + (j + .5) * S - cz); if (d < R && d < bd) { bd = d; best = [i, j, k]; } }
      if (best && !this.bldBusy) { this.bldBusy = true; this.loadCell(...best).catch(e => { console.warn(e); this.cells.delete(best[2]); }).finally(() => { this.bldBusy = false; }); }
      for (const [k, c] of this.cells) if (c.ready && Math.hypot(c.ox + S / 2 - cx, c.oz + S / 2 - cz) > R + S * 1.3) { for (const m of c.meshes) { this.scene.remove(m); m.geometry.dispose(); } this.cells.delete(k); }
    }
    const hR = this.q.houseR; for (const c of this.cells.values()) if (c.ready) for (const m of c.meshes) if (m.userData.house) m.visible = Math.hypot(m.userData.x - cx, m.userData.z - cz) < hR + 900 && cy < 5000;
  }
  async loadCell(i, j, k) {
    const c = { ox: -HALF + i * 5120, oz: -HALF + j * 5120, meshes: [], ready: false }; this.cells.set(k, c); const b = await gunzip(await get(`bld/${k}.bin`)), dv = new DataView(b.buffer, b.byteOffset), nh = dv.getUint32(0, true), np = dv.getUint32(4, true), nv = dv.getUint32(8, true); let o = 12;
    const R = []; for (let a = 0; a < 17; a++, o += 4) R.push(dv.getUint32(o, true)); const u16 = n => { const a = new Uint16Array(b.buffer.slice(b.byteOffset + o, b.byteOffset + o + n * 2)); o += n * 2; return a; };
    const f = []; for (let a = 0; a < 8; a++) f.push(u16(nh)); // cx cz L W h ang base col
    for (let s = 0; s < 16; s++) { const n = R[s + 1] - R[s]; if (!n) continue; const A = new Uint16Array(n * 4), B = new Uint16Array(n * 4); let lo = 1e9, hi = 0; for (let a = 0; a < n; a++) { const q = R[s] + a; A[a * 4] = f[0][q]; A[a * 4 + 1] = f[1][q]; A[a * 4 + 2] = f[2][q]; A[a * 4 + 3] = f[3][q]; B[a * 4] = f[4][q]; B[a * 4 + 1] = f[5][q]; B[a * 4 + 2] = f[6][q]; B[a * 4 + 3] = f[7][q]; lo = Math.min(lo, f[6][q] / 10); hi = Math.max(hi, f[6][q] / 10 + 14); }
      const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', this.hPos); g.setAttribute('part', this.hPart); g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4)); g.instanceCount = n;
      const x = (s & 3) * 1280 + 640, z = (s >> 2) * 1280 + 640; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, (lo + hi) / 2, z), 930 + (hi - lo) / 2); const m = new THREE.Mesh(g, this.houseMat); m.position.set(c.ox, 0, c.oz); m.userData = { house: true, x: c.ox + x, z: c.oz + z }; m.visible = false; this.scene.add(m); c.meshes.push(m); }
    if (np) { const cnt = u16(np), ht = u16(np), bs = u16(np), col = u16(np); u16(np); const vx = u16(nv), vz = u16(nv), V = c.V = new Float32Array(nv * 2); for (let a = 0; a < nv; a++) { V[a * 2] = vx[a] / 11.5 - 200; V[a * 2 + 1] = vz[a] / 11.5 - 200; }
      let tv = 0; for (let a = 0; a < np; a++) tv += cnt[a] * 5; const P = new Float32Array(tv * 3), A = new Float32Array(tv * 4), B = new Float32Array(tv * 2), Ia = [], Il = []; let v = 0, s = 0; c.grid = new Map(); let hi = 0, lo = 1e9; const put = (x, y, z, u, r, h, b0, cl, sd) => { P[v * 3] = x; P[v * 3 + 1] = y; P[v * 3 + 2] = z; A[v * 4] = u; A[v * 4 + 1] = r; A[v * 4 + 2] = h; A[v * 4 + 3] = b0; B[v * 2] = cl; B[v * 2 + 1] = sd; return v++; };
      let t0 = performance.now(); for (let a = 0; a < np; a++) { const n = cnt[a]; if (bs[a] > 16500) { s += n; continue; }          // map errors: nothing is built on the glaciers above 1,650 m
        const h = ht[a] / 10, b0 = bs[a] / 10, y1 = b0 + h, sd = ((V[s * 2] * 12.9898 + V[s * 2 + 1] * 78.233) * 43.7585 % 1 + 1) % 1; const loc = this.local.inside(V[s * 2] + c.ox, V[s * 2 + 1] + c.oz, 8), I = loc ? Il : Ia; let u = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; const ring = []; hi = Math.max(hi, y1); lo = Math.min(lo, b0);
        for (let e = 0; e < n; e++) { const p = s + e, q = s + (e + 1) % n, ax = V[p * 2], az = V[p * 2 + 1], bx = V[q * 2], bz = V[q * 2 + 1], l = Math.hypot(bx - ax, bz - az), i0 = put(ax, b0 - 5, az, u, 0, h, b0, col[a], sd); put(bx, b0 - 5, bz, u + l, 0, h, b0, col[a], sd); put(bx, y1, bz, u + l, 0, h, b0, col[a], sd); put(ax, y1, az, u, 0, h, b0, col[a], sd); u += l; I.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3); ring.push(new THREE.Vector2(ax, az)); x0 = Math.min(x0, ax); x1 = Math.max(x1, ax); z0 = Math.min(z0, az); z1 = Math.max(z1, az); }
        const r0 = v; for (const w of ring) put(w.x, y1, w.y, 0, 1, h, b0, col[a], sd); for (const t of THREE.ShapeUtils.triangulateShape(ring, [])) I.push(r0 + t[0], r0 + t[2], r0 + t[1]);
        const rec = { s, n, y: y1, loc }; for (let gx = Math.floor(x0 / 80); gx <= Math.floor(x1 / 80); gx++) for (let gz = Math.floor(z0 / 80); gz <= Math.floor(z1 / 80); gz++) { const kk = gx * 1000 + gz; let l = c.grid.get(kk); if (!l) c.grid.set(kk, l = []); l.push(rec); } s += n;
        if (performance.now() - t0 > 6) { await new Promise(r => setTimeout(r)); t0 = performance.now(); } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aA', new THREE.BufferAttribute(A, 4)); g.setAttribute('aB', new THREE.BufferAttribute(B, 2)); const nI = Ia.length; for (const i of Il) Ia.push(i); g.setIndex(Ia); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(2560, (lo + hi) / 2, 2560), 3750 + (hi - lo) / 2); for (const at of [g.attributes.position, g.attributes.aA, g.attributes.aB, g.index]) at.onUpload(function () { this.array = null; });
      const m = new THREE.Mesh(g, this.polyMat); this.polyMat.side = THREE.DoubleSide; m.position.set(c.ox, 0, c.oz); this.scene.add(m); c.meshes.push(m); if (Il.length) { m.userData.nI = nI; if (this.local.on) g.setDrawRange(0, nI); } }
    c.ready = true;
  }
  /** Show or hide the ordinary buildings where the detailed square has its own. */
  setLocal(on) { for (const c of this.cells.values()) for (const m of c.meshes) if (m.userData.nI !== undefined) m.geometry.setDrawRange(0, on ? m.userData.nI : Infinity); }
  nearRunways(x, z) { if (this.frame % 30 !== 1) return; const d = r => { const ax = r[0], az = r[1], bx = r[3] - ax, bz = r[4] - az, t = Math.min(1, Math.max(0, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz))); return Math.hypot(ax + bx * t - x, az + bz * t - z); }; const l = this.runways.map(r => [d(r), r]).sort((a, b) => a[0] - b[0]); for (let i = 0; i < 3; i++) { const r = l[i][1]; this.u.uRw.value[i].set(r[0], r[1], r[3], r[4]); this.u.uRwW.value[i].set(l[i][0] < 12000 ? r[6] : 0, 0); } }
  /* --- bridges and landmark buildings --- */
  buildStatics() {
    const P = [], C = []; const v = (a, c) => { P.push(a[0], a[1], a[2]); C.push(...c); }, quad = (a, b, c, d, k) => { v(a, k); v(b, k); v(c, k); v(a, k); v(c, k); v(d, k); };
    const beam = (a, b, w, h, k) => { const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], hl = Math.hypot(dx, dz) || 1e-3; let sx = -dz / hl * w / 2, sz = dx / hl * w / 2; if (hl < .1) { sx = w / 2; sz = 0; } const L = Math.hypot(dx, dy, dz), ux = hl < .1 ? 0 : -dx * dy / hl / L * h / 2, uy = hl < .1 ? 0 : hl / L * h / 2, uz = hl < .1 ? h / 2 : -dz * dy / hl / L * h / 2; const f = (p, i, j) => [p[0] + sx * i + ux * j, p[1] + uy * j, p[2] + sz * i + uz * j]; const A = [f(a, -1, -1), f(a, 1, -1), f(a, 1, 1), f(a, -1, 1)], B = [f(b, -1, -1), f(b, 1, -1), f(b, 1, 1), f(b, -1, 1)]; for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(A[i], A[j], B[j], B[i], k); } quad(...A, k); quad(...B, k); };
    const conc = [.34, .33, .31], steel = [.16, .30, .24], white = [.62, .62, .6], road = [.07, .07, .075], cab = [.3, .32, .3];
    for (const b of this.geo.bridges) {
      const pts = b.path, S = [0]; for (let i = 1; i < pts.length; i++) S.push(S[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); const L = S.at(-1); if (L < 100) continue;
      const at = s => { let i = 1; while (i < S.length - 1 && S[i] < s) i++; const t = (s - S[i - 1]) / (S[i] - S[i - 1]); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; };
      const h0 = this.heightAt(...pts[0]), h1 = this.heightAt(...pts.at(-1)), T = b.at.map(t => t * L), m0 = T.length ? T[0] : L * .35, m1 = T.length ? T.at(-1) : L * .65; const sm = t => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
      const dk = s => { const c = s < m0 ? Math.max(h0, h0 + (b.deck - h0) * sm(s / m0 * 1.0)) : s > m1 ? h1 + (b.deck - h1) * sm((L - s) / (L - m1)) : b.deck; return c + (s >= m0 && s <= m1 ? Math.sin((s - m0) / (m1 - m0) * Math.PI) * 2.5 : 0); };
      const N = Math.ceil(L / 24), D = []; for (let i = 0; i <= N; i++) { const s = L * i / N, a = at(Math.max(0, s - 3)), c = at(Math.min(L, s + 3)), l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, p = at(s); D.push({ s, x: p[0], z: p[1], y: dk(s), nx: -(c[1] - a[1]) / l, nz: (c[0] - a[0]) / l }); }
      const w = b.width / 2, col = b.type === 'susp' || b.type === 'arch' ? steel : b.type === 'truss' ? [.3, .33, .34] : conc, E = (d, o, y) => [d.x + d.nx * o, d.y + y, d.z + d.nz * o];
      for (let i = 0; i < N; i++) { const a = D[i], c = D[i + 1]; quad(E(a, -w, 0), E(a, w, 0), E(c, w, 0), E(c, -w, 0), road); quad(E(a, -w, -2.6), E(a, w, -2.6), E(c, w, -2.6), E(c, -w, -2.6), conc); for (const o of [-w, w]) quad(E(a, o, -2.6), E(a, o, 1.1), E(c, o, 1.1), E(c, o, -2.6), col);
        const g = this.heightAt(a.x, a.z), span = a.s > m0 - 1 && a.s < m1 + 1 && b.type !== 'plain'; if (i % 3 === 1 && !span && a.y - g > 5) { for (const o of [-w * .6, w * .6]) beam([a.x + a.nx * o, g - 4, a.z + a.nz * o], [a.x + a.nx * o, a.y - 2.4, a.z + a.nz * o], 2.6, 2.6, conc); beam(E(a, -w * .9, -3.2), E(a, w * .9, -3.2), 2.4, 1.8, conc); } }
      const near = s => D[Math.min(N, Math.max(0, Math.round(s / L * N)))];
      for (const t of T) { const d = near(t), legs = b.type === 'cable' && b.name.startsWith('Port') ? [0] : [-w - .8, w + .8]; if (b.type !== 'truss' && b.type !== 'arch') { for (const o of legs) beam([d.x + d.nx * o, -6, d.z + d.nz * o], [d.x + d.nx * o * .92, b.tower, d.z + d.nz * o * .92], 4, 5, b.type === 'susp' ? steel : conc); if (legs.length > 1) for (const y of b.type === 'susp' ? [d.y - 6, d.y + 17, b.tower - 3] : [d.y - 6, b.tower * .8]) { const a = [d.x - d.nx * w, y, d.z - d.nz * w], c = [d.x + d.nx * w, y, d.z + d.nz * w]; beam(a, c, 3, 3.4, b.type === 'susp' ? steel : conc); } } else for (const o of legs) beam([d.x + d.nx * o, -6, d.z + d.nz * o], [d.x + d.nx * o, d.y, d.z + d.nz * o], 6, 8, conc); }
      if (b.type === 'susp') { const side = 200, top = b.tower - 1, cb = s => s < T[0] ? near(s).y + 2 + (top - near(s).y - 2) * Math.pow(Math.max(0, 1 - (T[0] - s) / side), 1.15) : s > T[1] ? near(s).y + 2 + (top - near(s).y - 2) * Math.pow(Math.max(0, 1 - (s - T[1]) / side), 1.15) : b.deck + 5 + (top - b.deck - 5) * ((2 * (s - T[0]) / (T[1] - T[0]) - 1) ** 2); let pr = null; for (let s = Math.max(0, T[0] - side); s <= Math.min(L, T[1] + side); s += 12) { const p = at(s), d = near(s), y = cb(s); for (const o of [-w - .8, w + .8]) { const q = [p[0] + d.nx * o, y, p[1] + d.nz * o]; if (pr) beam([pr[0][0] + pr[1].nx * o, pr[2], pr[0][1] + pr[1].nz * o], q, .8, .8, cab); if (y - d.y > 3) beam(q, [q[0], d.y, q[2]], .28, .28, cab); } pr = [p, d, y]; }
        for (let i = 0; i < N; i++) { const a = D[i], c = D[i + 1]; if (a.s < T[0] - side || c.s > T[1] + side) continue; for (const o of [-w, w]) { beam(E(a, o, -2.6), E(c, o, 1.6), .5, .5, steel); beam(E(a, o, 1.6), E(c, o, 1.6), .6, .6, steel); } } }
      if (b.type === 'cable') { for (const t of T) { const d = near(t), top = b.tower - 4, reach = Math.min(T.length > 1 ? (T[1] - T[0]) / 2 - 5 : 200, 240); for (let i = 1; i <= 13; i++) for (const sg of [-1, 1]) { const s = t + sg * reach * i / 13; if (s < 0 || s > L) continue; const e = near(s), p = at(s), y0 = d.y + (top - d.y) * (.42 + .58 * i / 13); for (const o of [-w + 1, w - 1]) beam([d.x + d.nx * o * (b.name.startsWith('Port') ? .06 : .94), y0, d.z + d.nz * o * (b.name.startsWith('Port') ? .06 : .94)], [p[0] + e.nx * o, e.y, p[1] + e.nz * o], .42, .42, white); } } }
      if (b.type === 'truss' || b.type === 'arch') { const a0 = m0 - (m1 - m0) * .35, a1 = m1 + (m1 - m0) * .35, up = b.tower - b.deck; for (let i = 0; i < N; i++) { const a = D[i], c = D[i + 1]; if (a.s < a0 || c.s > a1) continue; const y = s => { const k = Math.min(Math.abs(s - m0), Math.abs(s - m1)) / ((m1 - m0) / 2); return b.type === 'arch' ? 4 + up * Math.sin(Math.PI * Math.min(1, Math.max(0, (s - a0) / (a1 - a0)))) : 7 + (up - 7) * Math.max(0, 1 - k) ** 1.4; }; for (const o of [-w, w]) { beam(E(a, o, y(a.s)), E(c, o, y(c.s)), 1, 1, col); beam(E(a, o, 0), E(a, o, y(a.s)), .7, .7, col); beam(i & 1 ? E(a, o, y(a.s)) : E(a, o, 0), i & 1 ? E(c, o, 0) : E(c, o, y(c.s)), .6, .6, col); } } }
    }
    const LL = (lo, la) => { // UTM10 forward, good to ~1 m here
      const a = 6378137, e2 = .00669438, k0 = .9996, f = la * Math.PI / 180, A = (lo + 123) * Math.PI / 180 * Math.cos(f), Nn = a / Math.sqrt(1 - e2 * Math.sin(f) ** 2), t = Math.tan(f) ** 2, c = .00673949674 * Math.cos(f) ** 2; const M = a * ((1 - e2 / 4 - 3 * e2 * e2 / 64) * f - (3 * e2 / 8 + 3 * e2 * e2 / 32) * Math.sin(2 * f) + 15 * e2 * e2 / 256 * Math.sin(4 * f)); return [500000 + k0 * Nn * (A + (1 - t + c) * A ** 3 / 6) - ORIGIN_E, ORIGIN_N - k0 * (M + Nn * Math.tan(f) * (A * A / 2 + (5 - t + 9 * c) * A ** 4 / 24))]; };
    this.LL = LL;
    // BC Place: white cable dome with mast ring
    { const [x, z] = LL(-123.1120, 49.2768); for (let i = 0; i < 36; i++) { const a = i / 36 * 6.2832, b = (i + 1) / 36 * 6.2832, e = (t, r, y) => [x + Math.cos(t) * 112 * r, y, z + Math.sin(t) * 92 * r]; quad(e(a, 1, 0), e(b, 1, 0), e(b, 1.02, 34), e(a, 1.02, 34), [.45, .46, .47]); quad(e(a, 1.02, 34), e(b, 1.02, 34), e(b, .55, 47), e(a, .55, 47), white); quad(e(a, .55, 47), e(b, .55, 47), e(b, .02, 50), e(a, .02, 50), white); beam(e(a, 1.03, 28), e(a, 1.1, 66), 1.6, 1.6, white); beam(e(a, 1.1, 66), e(a, .5, 48), .4, .4, cab); } }
    // Canada Place: five sails on the pier
    { const [x, z] = LL(-123.1112, 49.2888), ang = -.72, cx = Math.cos(ang), cz = Math.sin(ang); for (let s = 0; s < 5; s++) { const o = (s - 2) * 25, px = x + cx * o, pz = z + cz * o, R = 8; for (let i = -R; i < R; i++) for (let j = -R; j < R; j++) { const e = (i, j) => { const u = i / R, w = j / R, y = 17 + 25 * Math.exp(-Math.abs(u) * 3.2) * (1 - .55 * w * w) - 3 * w * w; return [px + cx * u * 12.5 - cz * w * 24, y, pz + cz * u * 12.5 + cx * w * 24]; }; quad(e(i, j), e(i + 1, j), e(i + 1, j + 1), e(i, j + 1), [.78, .78, .76]); } beam([px, 10, pz], [px, 46, pz], .8, .8, white); } }
    // Science World geodesic dome
    { const [x, z] = LL(-123.1038, 49.2734); const g = new THREE.IcosahedronGeometry(23, 3).getAttribute('position'); for (let i = 0; i < g.count; i += 3) { const k = [.4 + .25 * ((i * 7) % 5) / 5, .43 + .2 * ((i * 3) % 4) / 4, .5]; for (let j = 0; j < 3; j++) v([x + g.getX(i + j), 22 + g.getY(i + j), z + g.getZ(i + j)], k); } }
    // Harbour Centre lookout, BC Parliament dome
    { const cyl = (x, z, y0, y1, r0, r1, k, n = 20) => { for (let i = 0; i < n; i++) { const a = i / n * 6.2832, b = (i + 1) / n * 6.2832, e = (t, r, y) => [x + Math.cos(t) * r, y, z + Math.sin(t) * r]; quad(e(a, r0, y0), e(b, r0, y0), e(b, r1, y1), e(a, r1, y1), k); quad(e(a, r1, y1), e(b, r1, y1), [x, y1, z], [x, y1, z], k); } };
      let [x, z] = LL(-123.1121, 49.2846); let h = this.heightAt(x, z); cyl(x, z, h + 90, h + 128, 5, 5, conc); cyl(x, z, h + 124, h + 129, 7, 17, [.5, .5, .5]); cyl(x, z, h + 129, h + 137, 17, 17, [.2, .24, .28]); cyl(x, z, h + 137, h + 142, 17, 6, [.5, .5, .5]); cyl(x, z, h + 142, h + 177, .8, .3, white, 6);
      [x, z] = LL(-123.3703, 48.4194); h = this.heightAt(x, z); const st = [.36, .34, .3], cu = [.13, .27, .22]; cyl(x, z, h, h + 26, 8, 8, st, 8); cyl(x, z, h + 26, h + 30, 8, 7, cu); cyl(x, z, h + 30, h + 36, 7, 5, cu); cyl(x, z, h + 36, h + 40, 5, 1.5, cu); cyl(x, z, h + 40, h + 50, .8, .3, [.8, .6, .2], 6); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    // re-base into chunks so floats stay small
    const chunks = new Map(); for (let i = 0; i < P.length; i += 9) { const kx = Math.floor(P[i] / 4000), kz = Math.floor(P[i + 2] / 4000), k = kx + ',' + kz; let c = chunks.get(k); if (!c) chunks.set(k, c = { x: kx * 4000, z: kz * 4000, p: [], c: [] }); for (let j = 0; j < 9; j += 3) { c.p.push(P[i + j] - c.x, P[i + j + 1], P[i + j + 2] - c.z); c.c.push(C[i + j], C[i + j + 1], C[i + j + 2]); } }
    for (const c of chunks.values()) { const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(c.p, 3)); q.setAttribute('color', new THREE.Float32BufferAttribute(c.c, 3)); q.computeBoundingSphere(); const m = new THREE.Mesh(q, this.statMat); m.position.set(c.x, 0, c.z); this.scene.add(m); }
  }
}
function bil(H, n, x, y) { x = Math.min(n - 1.001, Math.max(0, x)); y = Math.min(n - 1.001, Math.max(0, y)); const i = x | 0, j = y | 0, u = x - i, v = y - j, k = j * n + i; return (H[k] * (1 - u) + H[k + 1] * u) * (1 - v) + (H[k + n] * (1 - u) + H[k + n + 1] * u) * v; }
function pip(V, s, n, x, z) { let c = false; for (let i = 0, j = n - 1; i < n; j = i++) { const xi = V[(s + i) * 2], zi = V[(s + i) * 2 + 1], xj = V[(s + j) * 2], zj = V[(s + j) * 2 + 1]; if (zi > z !== zj > z && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; }

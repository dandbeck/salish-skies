// A high-detail square of Langford: 2.5 m terrain, painted ground, real roof shapes, trees, fences and parked cars.
// Loaded only when the camera is near. Data in data/local/, made by tools/local/ from LidarBC and OpenStreetMap.
import * as THREE from 'three';
import { COMMON } from './shaders.js';

export const BOX = { x: -52000, z: 64160, s: 1440 };          // aligned to the terrain quadtree's 160 m grid
export const FINE = 10;                                        // quadtree depth inside the square: 2.5 m between vertices
const N = 577, CELL = 2.5, LOAD = 7500, DROP = 12000, DATA = new URL('../data/local/', import.meta.url).href;
const VCOM = COMMON.replace('precision highp sampler3D;', '');
const edge = (x, z) => Math.min(x - BOX.x, z - BOX.z, BOX.x + BOX.s - x, BOX.z + BOX.s - z);
const weight = e => { const t = Math.min(1, Math.max(0, (e - 8) / 112)); return t * t * (3 - 2 * t); };

/* ---------- shared GLSL ---------- */
const W_GLSL = /* glsl */`uniform vec4 uLoc; float locW(vec2 q){ vec2 a=min(q,1.-q)*uLoc.z; return smoothstep(8.,120.,min(a.x,a.y))*uLoc.w; }
`;
export const LOC_VS = W_GLSL + /* glsl */`uniform sampler2D uLh;
float locH(vec2 q){ vec4 t=texelFetch(uLh,ivec2(clamp(q*576.+.5,vec2(0.),vec2(576.))),0); return 40.+(floor(t.b*255.+.5)*256.+floor(t.a*255.+.5))*.01; }
`;
// the engine's shadow lookup needs 7 m between caster and ground; houses are lower than that
const SHADOW = /* glsl */`
#if defined(USE_SM) && defined(FRAG)
float locSM(vec3 rel, vec3 n){
  if(uSMon<.5) return 1.;
  vec3 c=(uSMat*vec4(rel+n*1.1,1.)).xyz; vec2 e=abs(c.xy); float ed=max(e.x,e.y); c=c*.5+.5; if(ed>.98||c.z>1.) return 1.;
  float r=0., a=hash12(gl_FragCoord.xy)*6.283; vec2 rt=vec2(cos(a),sin(a))/2048.;
  for(int i=0;i<4;i++){ vec2 o=i==0?rt:i==1?-rt:i==2?vec2(-rt.y,rt.x)*.6:vec2(rt.y,-rt.x)*.6; r+=step(c.z-.00022,texture(uSM,c.xy+o*1.1).r); }
  return mix(r*.25,1.,smoothstep(.85,.98,ed)); }
#else
float locSM(vec3 rel, vec3 n){ return 1.; }
#endif
`;
export const LOC_FS = W_GLSL + SHADOW + /* glsl */`uniform sampler2D uLh,uLc,uLe; uniform float uLfar;   // beyond uLfar no trees are drawn, so the ground goes back to the ordinary forest colours
#define LN(v,h,s) (1.-smoothstep((h)-(s)*.5,(h)+(s)*.5,abs(v)))
// ground close up: crisp road edges and lines from the edge fields, texture from noise. a = painted colour, e = signed distances (m) to asphalt, concrete, centre line, water
vec3 locGround(vec3 a, vec2 p, vec4 e, float d){
  float k0=exp(-d/45.), k1=exp(-d/260.), k2=exp(-d/1300.); vec4 n1=texture(uNoise,p/2.3), n2=texture(uNoise,p/11.7), n3=texture(uNoise,p/61.);
  float fw=max(fwidth(e.r),.02), fc=max(fwidth(e.g),.02); float as=1.-smoothstep(-fw*.5,fw*.5,e.r), co=(1.-smoothstep(-fc*.5,fc*.5,e.g))*(1.-as);
  float lum=dot(a,vec3(.33)); vec3 gr=a*(1.+(n1.a-.42)*1.15*k0+(n1.r-.5)*.7*k1+(n2.r-.5)*.62*k2+(n3.r-.5)*.25); gr=mix(gr,gr*vec3(1.18,1.05,.72),sat((n2.b-.5)*2.2)*k2*.6);     // tufts, dry patches
  vec3 tar=vec3(mix(lum,.11,.55*k1))*vec3(1.,.995,.98)*(1.+(n1.a-.42)*.42*k0+(n1.g-.5)*.22*k1+(n2.r-.5)*.24*k2); tar*=1.-.2*smoothstep(.035,.0,abs(n2.r-.5))*smoothstep(.5,.62,n3.r)*k1;   // patches and sealed cracks
  vec3 cem=mix(a,vec3(.36,.345,.315),.6*k2)*(1.+(n1.r-.5)*.26*k1+(n2.a-.42)*.2*k1);
  float near=smoothstep(900.,350.,d); vec3 c=mix(gr,mix(a,tar,near),as); c=mix(c,cem,co*near);
  float kb=LN(e.r-.09,.09,fw)*(1.-co); c=mix(c,vec3(.28,.275,.26),kb*.7*smoothstep(700.,250.,d)); c*=1.-.28*LN(e.r+.22,.16,fw)*k1;      // kerb and gutter
  float fl=max(fwidth(e.b),.015); c=mix(c,vec3(.55,.36,.07),LN(abs(e.b)-.13,.06,fl)*step(abs(e.b),.6)*as*.85);
  return c; }
`;

const HOUSE_VS = VCOM + /* glsl */`
attribute vec4 aU, aK; varying vec3 vRel,vP; varying vec4 vU; flat varying vec4 vK;
void main(){ vec3 p=position; vec3 rel=(modelMatrix*vec4(p,1.)).xyz-uCam; float dr=dot(rel.xz,rel.xz)/(2.*RE); p.y-=dr; rel.y-=dr; vRel=rel; vU=aU; vK=aK; vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`;
const FLATN = /* glsl */`vec3 fN(vec3 rel){ vec3 n=normalize(cross(dFdx(rel),dFdy(rel))); return dot(n,rel)>0.?-n:n; }
`;
// aU: metres along the wall, metres up, wall length, wall top. aK: kind, seed, lowest visible height, front flag
const HOUSE_FS = COMMON + SHADOW + FLATN + /* glsl */`
varying vec3 vRel,vP; varying vec4 vU; flat varying vec4 vK;
#define AAB(v,h,f) (1.-smoothstep((h)-(f)*.5,(h)+(f)*.5,abs(v)))
vec3 wallCol(float s){ s=fract(s*17.31); return s<.16?vec3(.50,.49,.46):s<.30?vec3(.25,.26,.265):s<.42?vec3(.085,.09,.10):s<.52?vec3(.06,.085,.125):s<.62?vec3(.34,.29,.22):s<.72?vec3(.20,.235,.17):s<.82?vec3(.19,.24,.28):s<.90?vec3(.42,.37,.28):s<.96?vec3(.16,.105,.07):vec3(.26,.07,.05); }
void main(){
  float d=length(vRel); vec3 V=-vRel/d, n=fN(vRel), wp=vRel+uCam; float kind=floor(vK.x+.5), s=vK.y; vec3 a, em=vec3(0.); float gloss=0.;
  vec3 wc=wallCol(s), trim=mix(vec3(.62,.61,.58),vec3(.05),step(.78,fract(s*91.7))*step(.3,wc.g)); float fade=exp(-d/420.);
  if(kind==1.||kind==7.){ float t=fract(s*53.9); a=t<.42?vec3(.052,.053,.056):t<.64?vec3(.085,.082,.078):t<.80?vec3(.078,.058,.045):t<.92?vec3(.115,.11,.10):vec3(.05,.057,.053);
    vec4 q=texture(uNoise,vP.xz/9.); vec2 g=vU.xy/vec2(.33,.145); g.x+=step(1.,mod(floor(g.y),2.))*.5; float h=hash12(floor(g)+floor(s*777.)); float f=sat(1.4-max(fwidth(g.x),fwidth(g.y))*1.1);
    if(kind==1.) a*=(.82+.36*q.r)*(1.+(h-.5)*.55*f)*(1.-.38*smoothstep(.16,.0,fract(g.y))*f)*(1.+.25*smoothstep(.22,.05,vU.w-vU.y)); else a=vec3(.17,.17,.165)*(.75+.5*q.r); }
  else if(kind==2.) a=trim;
  else if(kind==3.){ vec2 g=vec2(vU.x/vU.z*(vU.z>3.5?8.:4.),vU.y/vU.w*4.); vec2 fw=fwidth(g), f=abs(fract(g)-.5); float pn=AAB(max(f.x-.40,f.y-.33),.001,.04+max(fw.x,fw.y)); float t=fract(s*37.); vec3 dc=t<.6?vec3(.58,.57,.54):t<.8?wc*1.25:vec3(.09); a=dc*(1.-.22*pn*sat(1.5-max(fw.x,fw.y)*2.)); a*=1.-.35*AAB(fract(g.y+.5)-.5,.035,fw.y);
    if(g.y>3.&&t<.75){ float w=AAB(f.x,.36,fw.x)*AAB(f.y,.28,fw.y); a=mix(a,vec3(.02),w); gloss=w*.6; em=w*uNight*vec3(1.,.62,.28)*.12; } }
  else if(kind==4.){ float t=fract(s*23.); a=t<.3?vec3(.28,.04,.03):t<.55?vec3(.05,.07,.11):t<.75?vec3(.16,.08,.035):vec3(.05); vec2 f=abs(vec2(vU.x/vU.z,vU.y/vU.w)-vec2(.5,.68)); float w=AAB(f.x,.27,.05)*AAB(f.y,.17,.03); a=mix(a,vec3(.03),w); em=w*uNight*vec3(1.,.66,.32)*.4; }
  else if(kind==5.){ float g=vU.x/.145, fw=fwidth(g); float h=hash12(vec2(floor(g),floor(s*999.))); a=(fract(s*7.)<.72?vec3(.215,.15,.095):vec3(.17,.155,.135))*(.78+.44*mix(.5,h,sat(1.5-fw)))*(1.-.6*AAB(fract(g)-.5,.06,fw)*sat(1.3-fw)); a*=.8+.3*texture(uNoise,vP.xz/7.).r; a*=.72+.28*sat(vU.y*2.); }
  else { // siding, windows, stone at the foot of the front wall
    float L=vU.z, top=vU.w, v0=vK.z; a=wc; float sd=fract(s*61.3); vec2 q=vU.xy; float fv=fwidth(q.y), fu=fwidth(q.x);
    if(kind==6.){ float g=q.x/.4; a=mix(wc,trim,step(.6,sd)*.85); a*=1.-.3*AAB(fract(g)-.5,.07,fwidth(g))*sat(1.2-fwidth(g)); }
    else { float g=q.y/.17, f=sat(1.3-fwidth(g)); a*=1.-.30*smoothstep(.22,.0,fract(g))*f; if(vK.w>.5&&sd<.6&&q.y<1.05){ vec2 st=q/vec2(.42,.2); st.x+=floor(st.y)*.37; float h=hash12(floor(st)+7.); a=mix(vec3(.2,.19,.175),vec3(.33,.30,.26),h)*(1.-.5*max(AAB(fract(st.x)-.04,.03,fwidth(st.x)),AAB(fract(st.y)-.06,.07,fwidth(st.y)))*fade); } }
    a*=.9+.2*texture(uNoise,vec2(q.x+s*90.,q.y)/11.).r;
    float cn=max(AAB(q.x,.09,fu),AAB(q.x-L,.09,fu)); if(kind==0.) a=mix(a,trim,cn*.9);
    float fl=floor(q.y/2.75), fy=q.y-fl*2.75-1.52; float nc=max(1.,floor(L/2.7)), cw=L/nc, ci=floor(q.x/cw), fx=q.x-(ci+.5)*cw; float h=hash12(vec2(ci+fl*13.,floor(s*4096.))), h2=fract(h*57.);
    bool ok=kind==0.&&L>1.7&&q.y>0.&&fl*2.75+2.3<top&&fl*2.75+.6>v0&&h>.16; float hw=min(cw*.36,h2<.35?.95:h2<.75?.72:.45), hh=h2<.35?.72:.62;
    if(kind==6.){ ok=L>4.5&&sd<.45; fx=q.x-L*.5; fy=q.y-top-.62; hw=.42; hh=.36; h=s; }
    if(ok){ float fr=AAB(fx,hw+.11,fu)*AAB(fy,hh+.11,fv), gl=AAB(fx,hw,fu)*AAB(fy,hh,fv); float mu=AAB(fx,.03,fu)*step(.5,hw); gl*=1.-mu*.9; a=mix(a,trim*.95,fr); float bl=step(.45,fract(h*31.)); vec3 inside=mix(vec3(.018),vec3(.30,.28,.24),bl*step(-hh*.1+(fract(h*7.)-.5)*hh,fy)*.75); a=mix(a,inside,gl); gloss=gl; em=gl*uNight*step(.42,fract(h*91.))*mix(vec3(1.,.60,.26),vec3(1.,.82,.56),fract(h*11.))*.5; a*=1.-.3*AAB(fy+hh+.13,.05,fv)*(1.-gl)*AAB(fx,hw+.11,fu); }
    a*=.70+.30*smoothstep(0.,.5,top-q.y+step(5.5,kind)*3.); a*=.78+.22*sat(q.y*1.2);                                  // shade under the eaves and at the ground
  }
  float sun=min(hillShadow(wp),cloudShadow(wp))*locSM(vRel,n); vec3 c=a/PI*(uSunE*(max(dot(n,uSunDir),0.)*sun+vec3(.05,.045,.034)*max(uSunDir.y,0.)*(1.2-n.y))+ambient(n)*vec3(1.08,1.,.86))+em;   // light bounced off the ground
  if(gloss>0.){ vec3 R=reflect(-V,n); float F=.05+.95*pow(1.-max(dot(n,V),0.),5.); vec3 rs=R.y>0.?sky(R):uSkyE*.08; rs=mix(rs*.55,rs,smoothstep(.02,.35,R.y)); vec3 H=normalize(V+uSunDir); c+=gloss*(rs*(F*.9+.05)+uSunE*sun*pow(max(dot(n,H),0.),500.)*10.); }
  gl_FragColor=vec4(c,1.);
}`;

const CAR_VS = VCOM + /* glsl */`
attribute vec4 iA,iB; attribute float part; varying vec3 vRel,vN; varying float vPt; flat varying float vS;
void main(){ float c=cos(iB.x),s=sin(iB.x); vec3 q=position*vec3(iB.y/4.6,iB.z/1.5,1.); vec3 p=iA.xyz+vec3(q.x*c-q.z*s,q.y,q.x*s+q.z*c); vN=vec3(normal.x*c-normal.z*s,normal.y,normal.x*s+normal.z*c);
 vec3 rel=(modelMatrix*vec4(p,1.)).xyz-uCam; float dr=dot(rel.xz,rel.xz)/(2.*RE); p.y-=dr; rel.y-=dr; vRel=rel; vPt=part; vS=iB.w; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`;
const CAR_FS = COMMON + SHADOW + /* glsl */`
varying vec3 vRel,vN; varying float vPt; flat varying float vS;
void main(){ vec3 n=normalize(vN), V=-normalize(vRel), wp=vRel+uCam; float s=vS; vec3 a=s<.24?vec3(.55):s<.42?vec3(.022):s<.60?vec3(.17,.175,.18):s<.72?vec3(.32,.33,.34):s<.81?vec3(.22,.018,.015):s<.91?vec3(.025,.06,.15):s<.95?vec3(.08,.11,.07):vec3(.35,.30,.22);
 float g=.6; if(vPt>.5&&vPt<1.5){ a=vec3(.012); g=1.; } else if(vPt>1.5){ a=vec3(.014); g=0.; }
 float sun=min(hillShadow(wp),cloudShadow(wp))*locSM(vRel,n); vec3 R=reflect(-V,n), H=normalize(V+uSunDir); vec3 rs=R.y>0.?sky(R):uSkyE*.06; float F=.05+.95*pow(1.-max(dot(n,V),0.),5.);
 vec3 c=a/PI*(uSunE*max(dot(n,uSunDir),0.)*sun+ambient(n)*.85)+g*(rs*F*.8+uSunE*sun*pow(max(dot(n,H),0.),260.)*2.5); gl_FragColor=vec4(c,1.); }`;

// Trees: every one has a measured place, height and crown width. uTr holds two texels each: x y z height / radius kind tint seed
const TREE_VS = VCOM + /* glsl */`
attribute float iI, aT; uniform sampler2D uTr; uniform float uFar; varying vec3 vRel,vN,vA,vL; varying float vY,vT;
void main(){
  int i=int(iI+.5); ivec2 t=ivec2((i&127)*2,i>>7); vec4 A=texelFetch(uTr,t,0),B=texelFetch(uTr,t+ivec2(1,0),0); float s=B.w, k=B.y; float a=s*6.283+k; float c=cos(a),sn=sin(a);
  vec3 q=position; float ring=1.+.22*sin(atan(q.z,q.x+1e-5)*2.+s*40.)*step(-.5,aT); q.xz*=ring; q.xz=mat2(c,-sn,sn,c)*q.xz; float R=B.x; if(k>1.5&&aT>-.5) q.y=1.03-(1.03-q.y)*min(1.,R*3.4/A.w); vec3 p=q*vec3(R,A.w,R); if(aT<-.5) p.xz=q.xz*(A.w*.55+1.);
  p.xz+=vec2(sin(s*91.),cos(s*57.))*q.y*q.y*A.w*.025; p+=A.xyz; vec3 rel=(modelMatrix*vec4(p,1.)).xyz-uCam; float d=length(rel.xz); p.y=mix(A.y-2.,p.y,smoothstep(uFar,uFar*.86,d)); float dr=d*d/(2.*RE); p.y-=dr; rel=(modelMatrix*vec4(p,1.)).xyz-uCam;
  vN=normalize(vec3(normal.x*c-normal.z*sn,normal.y,normal.x*sn+normal.z*c)); vRel=rel; vL=vec3(q.x*R,q.y*A.w,q.z*R)+s*37.; vY=position.y; vT=aT;
  vA=k<.5?vec3(.023,.043,.021):k<1.5?vec3(.036,.059,.023):k<2.5?vec3(.041,.066,.021):vec3(.036,.053,.024); vA*=(.72+.5*B.z)*(.85+.3*fract(s*7.7)); vA=mix(vA,vA*vec3(1.35,1.02,.7),fract(s*3.3)*.55);
  if(aT<-.5) vA=k>2.5?vec3(.16,.065,.035):vec3(.065,.05,.038);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`;
const TREE_FS = COMMON + SHADOW + /* glsl */`
varying vec3 vRel,vN,vA,vL; varying float vY,vT;
void main(){ vec3 wp=vRel+uCam, n=normalize(vN), V=normalize(vRel); float d=length(vRel); vec3 a=vA; float lf=step(-.5,vT);
#ifdef CONE
  vec4 t=texture(uNoise,vec2(vL.x+vL.z*.7,vL.y*1.1-vL.z*.35)/3.1);
#else
  vec3 q=vL/2.7, gx=dFdx(q), gy=dFdy(q), an=abs(n); vec4 t=an.y>max(an.x,an.z)?textureGrad(uNoise,q.xz,gx.xz,gy.xz):an.x>an.z?textureGrad(uNoise,q.zy,gx.zy,gy.zy):textureGrad(uNoise,q.xy,gx.xy,gy.xy); if(d<220.){ q*=2.9; gx*=2.9; gy*=2.9; vec4 u=an.y>max(an.x,an.z)?textureGrad(uNoise,q.xz,gx.xz,gy.xz):an.x>an.z?textureGrad(uNoise,q.zy,gx.zy,gy.zy):textureGrad(uNoise,q.xy,gx.xy,gy.xy); t=mix(t,u,.5*smoothstep(220.,120.,d)); }
#endif
#ifndef CUT
#elif defined(CONE)
  if(vT>.5&&t.a<(vT-.5)*1.05*exp(-d/500.)) discard;
#else
  float f=1.-abs(dot(n,V)); if(lf>.5&&d<700.&&t.a<(.17+f*f*.75)*exp(-d/380.)) discard;
#endif
  float k=exp(-d/350.); n=normalize(n+lf*(vec3(t.r,t.g,t.b)-.5)*1.1*k); float sun=min(hillShadow(wp),cloudShadow(wp))*locSM(vRel,normalize(vN)); float nd=dot(n,uSunDir), lit=mix(max(nd,0.),max(nd*.72+.28,0.),lf);
  
#ifdef CONE
  a*=mix(1.,.42+1.35*t.a,k*lf);
#else
  a*=mix(1.,.18+1.75*t.a*(.6+.8*t.r),k*lf); if(!gl_FrontFacing) a*=mix(1.,.6,lf);
#endif
#ifdef CONE
  a*=mix(1.,mix(.42,1.25,sat(vT)),lf);
#endif
  vec3 c=a/PI*(uSunE*lit*sun*mix(.55,1.15,vY)+ambient(n)*mix(mix(.62,.42,k),1.05,vY))*mix(1.28,1.,k); c+=lf*a*uSunE*sun*pow(max(dot(V,uSunDir),0.),5.)*.28*vY; gl_FragColor=vec4(c,1.); }`;
const DEPTH = `precision highp float; void main(){ gl_FragColor=vec4(1.); }`;

/* ---------- geometry ---------- */
function geoOf(P, Q, T) { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Q, 3)); g.setAttribute('aT', new THREE.Float32BufferAttribute(T, 1)); return g; }
function trunk(P, Q, T, top, r, k) { for (let i = 0; i < k; i++) { const a = i / k * 6.2832, b = (i + 1) / k * 6.2832; for (const [x, z, y] of [[Math.cos(a), Math.sin(a), -.03], [Math.cos(b), Math.sin(b), -.03], [0, 0, top]]) { P.push(x * r, y, z * r); Q.push(x || .1, 0, z); T.push(-1); } } }
function conifer(layers, spokes, base, bark) {      // whorls of drooping boughs, each ring a star
  const P = [], Q = [], T = [], j = i => (Math.sin(i * 127.1) * 43758.5 % 1 + 1) % 1;
  for (let l = 0; l < layers; l++) {
    const f = l / layers, st = (1 - base) / layers, y = base + (1 - base) * f, top = Math.min(1, y + st * (l === layers - 1 ? 1 : 2.1)), R = Math.pow(1 - f * .97, .82) * (l ? 1 : .86), n = spokes * 2, o = l * 1.7;
    const pt = i => { const m = i % n, a = m / n * 6.2832 + o, r = R * (m & 1 ? .62 : .92 + .16 * j(l * 31 + m)), dy = m & 1 ? .012 : -.03 * R - .02 * j(l * 7 + m); return [Math.cos(a) * r, y + dy, Math.sin(a) * r, a, m & 1 ? .55 : 1]; };
    for (let i = 0; i < n; i++) { const a = pt(i), b = pt(i + 1), m = (i + .5) / n * 6.2832 + o; P.push(0, top, 0, b[0], b[1], b[2], a[0], a[1], a[2]); T.push(0, b[4], a[4]); Q.push(Math.cos(m) * .45, .89, Math.sin(m) * .45, Math.cos(b[3]) * .85, .5, Math.sin(b[3]) * .85, Math.cos(a[3]) * .85, .5, Math.sin(a[3]) * .85); }
  }
  if (bark) trunk(P, Q, T, .8, .022, bark); return geoOf(P, Q, T);
}
function round(blobs, det, bark) {
  const P = [], Q = [], T = [], v = new THREE.Vector3(), u = new THREE.Vector3();
  for (const [x, y, z, r] of blobs) { const g = new THREE.IcosahedronGeometry(1, det), p = g.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).normalize(); const w = 1 + .16 * Math.sin(v.x * 7 + v.y * 5 + x * 9) * Math.cos(v.z * 6 - v.y * 4); P.push(x + v.x * r * w, y + v.y * r * .52 * w, z + v.z * r * w); u.set(x, (y - .55) * 1.4, z).multiplyScalar(.5).add(v).normalize(); Q.push(u.x, u.y * .9 + .15, u.z); T.push(0); } g.dispose(); }
  if (bark) trunk(P, Q, T, .72, .03, bark); return geoOf(P, Q, T);
}
function carGeo() {
  const P = [], Q = [], K = [], a = new THREE.Vector3(), b = new THREE.Vector3(); const quad = (p, q, r, s, k) => { a.set(r[0] - p[0], r[1] - p[1], r[2] - p[2]); b.set(s[0] - q[0], s[1] - q[1], s[2] - q[2]); a.cross(b).normalize(); const cx = (p[0] + r[0]) / 2, cy = (p[1] + r[1]) / 2 - .7, cz = (p[2] + r[2]) / 2; if (a.x * cx * .3 + a.y * cy + a.z * cz < 0) a.negate(); for (const v of [p, q, r, p, r, s]) { P.push(...v); Q.push(a.x, a.y, a.z); K.push(k); } };
  const X = [[-2.28, .32, .62, .86], [-2.1, .30, .86, .90], [1.1, .30, .84, .90], [2.12, .32, .70, .84], [2.3, .36, .56, .74]];   // x, floor, deck, half width
  for (let i = 0; i < X.length - 1; i++) { const p = X[i], q = X[i + 1]; for (const s of [-1, 1]) quad([p[0], p[1], s * p[3]], [q[0], q[1], s * q[3]], [q[0], q[2], s * q[3] * .97], [p[0], p[2], s * p[3] * .97], 0); quad([p[0], p[2], -p[3] * .97], [q[0], q[2], -q[3] * .97], [q[0], q[2], q[3] * .97], [p[0], p[2], p[3] * .97], 0); }
  for (const p of [X[0], X.at(-1)]) quad([p[0], p[1], -p[3]], [p[0], p[1], p[3]], [p[0], p[2], p[3]], [p[0], p[2], -p[3]], 0);
  const c = [[-1.95, .86], [-1.45, 1.47], [.25, 1.5], [1.12, .86]], w = [.82, .64, .64, .80]; for (let i = 0; i < 3; i++) quad([c[i][0], c[i][1], -w[i]], [c[i + 1][0], c[i + 1][1], -w[i + 1]], [c[i + 1][0], c[i + 1][1], w[i + 1]], [c[i][0], c[i][1], w[i]], i === 1 ? 0 : 1); for (const s of [-1, 1]) quad([c[0][0], c[0][1], s * w[0]], [c[3][0], c[3][1], s * w[3]], [c[2][0], c[2][1], s * w[2]], [c[1][0], c[1][1], s * w[1]], 1);
  for (const x of [-1.42, 1.42]) for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const R = .34, e = i / 6 * 6.2832, f = (i + 1) / 6 * 6.2832; P.push(x, R, s * .915, x + Math.cos(e) * R, R + Math.sin(e) * R, s * .915, x + Math.cos(f) * R, R + Math.sin(f) * R, s * .915); for (let q = 0; q < 3; q++) { Q.push(0, 0, s); K.push(2); } }
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Q, 3)); g.setAttribute('part', new THREE.Float32BufferAttribute(K, 1)); return g;
}
/** Roof height of one part above the building's base at local (u, v); 0 outside. Used for walls and for collisions. */
function roofAt(p, u, v) {
  if (u < p[0] || u > p[1] || v < p[2] || v > p[3]) return 0; let q, a, b; if (p[6]) { q = Math.min(u - p[0], p[1] - u); a = v - p[2]; b = p[3] - v; } else { q = Math.min(v - p[2], p[3] - v); a = u - p[0]; b = p[1] - u; }
  if (p[7]) q = Math.min(q, a); if (p[8]) q = Math.min(q, b); return p[4] + p[5] * q;
}
const INS = .42;                                    // eaves overhang
class Mesher {
  constructor() { this.P = []; this.U = []; this.K = []; }
  tri(a, b, c, k) { for (const v of [a, b, c]) { this.P.push(v[0], v[1], v[2]); this.U.push(v[3] || 0, v[4] || 0, v[5] || 0, v[6] || 0); this.K.push(k[0], k[1], k[2], k[3]); } }
  quad(a, b, c, d, k) { this.tri(a, b, c, k); this.tri(a, c, d, k); }
  house(o) {
    const c = Math.cos(o.a), s = Math.sin(o.a), W = (u, y, v, ...q) => [o.x + u * c - v * s, o.y + y, o.z + u * s + v * c, ...q], lo = o.lo - o.base - 1.2, sd = o.seed, d = o.door;
    for (const p of o.parts) {
      const [x0, x1, y0, y1, e, sl, ax] = p, flat = sl < .06, w = ax ? x1 - x0 : y1 - y0, l = ax ? y1 - y0 : x1 - x0, hw = w / 2, rise = flat ? 0 : sl * hw, h0 = p[7] && !flat ? Math.min(hw, l * (p[8] ? .5 : .95)) : 0, h1 = p[8] && !flat ? Math.min(hw, l * (p[7] ? .5 : .95)) : 0;
      const Q = (t, y, r, ...q) => ax ? W(x0 + hw + r, y, y0 + t, ...q) : W(x0 + t, y, y0 + hw + r, ...q);      // t along the ridge, r across it
      const rl = Math.hypot(hw, rise), K = [1, sd, 0, 0], KT = [2, sd, 0, 0], e2 = e - .2;
      if (flat) this.quad(Q(0, e, -hw), Q(l, e, -hw), Q(l, e, hw), Q(0, e, hw), [7, sd, 0, 0]);
      else {
        for (const r of [-1, 1]) this.quad(Q(0, e, r * hw, 0, 0, 0, rl), Q(l, e, r * hw, l, 0, 0, rl), Q(l - h1, e + rise, 0, l - h1, rl, 0, rl), Q(h0, e + rise, 0, h0, rl, 0, rl), K);
        if (h0) this.tri(Q(0, e, -hw, 0, 0, 0, rl), Q(0, e, hw, w, 0, 0, rl), Q(h0, e + rise, 0, hw, rl, 0, rl), K); if (h1) this.tri(Q(l, e, -hw, 0, 0, 0, rl), Q(l, e, hw, w, 0, 0, rl), Q(l - h1, e + rise, 0, hw, rl, 0, rl), K);
      }
      for (const r of [-1, 1]) { this.quad(Q(0, e2, r * hw), Q(l, e2, r * hw), Q(l, e + .02, r * hw), Q(0, e + .02, r * hw), KT); this.quad(Q(0, e2, r * hw), Q(l, e2, r * hw), Q(l, e2, r * (hw - INS)), Q(0, e2, r * (hw - INS)), KT); }
      for (const [t, h, q] of [[0, h0, 1], [l, h1, -1]]) if (h || flat) { this.quad(Q(t, e2, -hw), Q(t, e2, hw), Q(t, e + .02, hw), Q(t, e + .02, -hw), KT); this.quad(Q(t, e2, -hw), Q(t, e2, hw), Q(t + q * INS, e2, hw), Q(t + q * INS, e2, -hw), KT); }
      else for (const r of [-1, 1]) this.quad(Q(t, e2, r * hw), Q(t, e + rise - .2, 0), Q(t, e + rise + .02, 0), Q(t, e + .02, r * hw), KT);
      // walls, cut where another part of the house covers them
      const i = Math.min(INS, w * .2, l * .2), up = flat ? 0 : sl * i;
      const side = (P0, P1, L, top, gable, front) => {
        const at = t => [P0[0] + (P1[0] - P0[0]) * t / L, P0[1] + (P1[1] - P0[1]) * t / L], cov = t => { const [u, v] = at(t); let h = 0; for (const q of o.parts) if (q !== p && u > q[0] + INS && u < q[1] - INS && v > q[2] + INS && v < q[3] - INS) h = Math.max(h, roofAt(q, u, v)); return h; };
        const put = (a, b, k, h) => { if (k === 2 || b - a < .25) return; const v0 = k ? Math.max(lo, h - 2.2) : lo, A = at(a), B = at(b), len = b - a; this.quad(W(A[0], v0, A[1], 0, v0, len, top), W(B[0], v0, B[1], len, v0, len, top), W(B[0], top, B[1], len, top, len, top), W(A[0], top, A[1], 0, top, len, top), [0, sd, k ? h : 0, front ? 1 : 0]); };
        const n = Math.max(2, Math.round(L / .5)); let t0 = 0, st = -1, hi = 0; for (let j = 0; j < n; j++) { const h = cov((j + .5) / n * L), k = h <= 0 ? 0 : h > top - .5 ? 2 : 1; if (k !== st) { if (st >= 0) put(t0, j / n * L, st, hi); st = k; t0 = j / n * L; hi = 0; } hi = Math.max(hi, h); } put(t0, L, st, hi);
        if (gable) { const m = at(L / 2); this.tri(W(P0[0], top, P0[1], 0, top, L, top), W(P1[0], top, P1[1], L, top, L, top), W(m[0], e + rise - .03, m[1], L / 2, e + rise, L, top), [6, sd, 0, front ? 1 : 0]); }
      };
      const ax0 = x0 + i, ax1 = x1 - i, ay0 = y0 + i, ay1 = y1 - i, F = (a, g) => d && d.ax === a && d.sg === g, T = e + up - .03, g0 = !flat && !p[7], g1 = !flat && !p[8];
      side([ax0, ay0], [ax0, ay1], ay1 - ay0, T, !ax && g0, F(0, -1)); side([ax1, ay0], [ax1, ay1], ay1 - ay0, T, !ax && g1, F(0, 1)); side([ax0, ay0], [ax1, ay0], ax1 - ax0, T, ax && g0, F(1, -1)); side([ax0, ay1], [ax1, ay1], ax1 - ax0, T, ax && g1, F(1, 1));
    }
    if (!d) return;                                 // garage door, and a front door beside it when there is wall for one
    let own = null; for (const p of o.parts) { const f = d.ax ? (d.sg > 0 ? p[3] : p[2]) : (d.sg > 0 ? p[1] : p[0]); if (Math.abs(f - d.f) < .3 && d.o > (d.ax ? p[0] : p[2]) && d.o < (d.ax ? p[1] : p[3])) own = p; } if (!own) return;
    const l0 = (d.ax ? own[0] : own[2]) + INS, l1 = (d.ax ? own[1] : own[3]) - INS, i = Math.min(INS, (own[1] - own[0]) * .2, (own[3] - own[2]) * .2), f = d.f - d.sg * (i - .05), gy = o.g; const R = (a, b, ya, yb, k, off = 0) => { const G = (q, y, u, v) => d.ax ? W(q, y, f + d.sg * off, u, v, b - a, yb - ya) : W(f + d.sg * off, y, q, u, v, b - a, yb - ya); this.quad(G(a, ya, 0, 0), G(b, ya, b - a, 0), G(b, yb, b - a, yb - ya), G(a, yb, 0, yb - ya), [k, sd, 0, 0]); };
    const w = Math.min(d.w - .1, l1 - l0 - .3), a = Math.min(Math.max(d.o - w / 2, l0 + .12), l1 - .12 - w), H = Math.min(2.25, own[4] - gy - .15); if (w < 2 || H < 1.8) return; R(a - .12, a + w + .12, gy - .3, gy + H + .12, 2); R(a, a + w, gy - .1, gy + H, 3, .03);
    const r = l1 - a - w, l = a - l0; if (Math.max(r, l) > 1.5) { const q = r > l ? a + w + .4 : a - 1.35; R(q - .1, q + 1.05, gy - .2, gy + 2.2, 2); R(q, q + .95, gy, gy + 2.1, 4, .03); }
  }
  fence(x0, z0, x1, z1, h, ground, sd) { const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / 2.4)); let px = x0, pz = z0, py = ground(x0, z0); for (let i = 1; i <= n; i++) { const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, y = ground(x, z), a = (i - 1) / n * L, b = t * L; this.quad([px, py - .3, pz, a, 0, L, h], [x, y - .3, z, b, 0, L, h], [x, y + h, z, b, h, L, h], [px, py + h, pz, a, h, L, h], [5, sd, 0, 0]); px = x; pz = z; py = y; } }
  geometry() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3)); g.setAttribute('aU', new THREE.Float32BufferAttribute(this.U, 4)); g.setAttribute('aK', new THREE.Float32BufferAttribute(this.K, 4)); g.computeBoundingSphere(); g.boundingSphere.radius += 8; return g; }
}

/* ---------- loading ---------- */
async function file(name, type = 'arrayBuffer') { for (let i = 0; ; i++) try { const r = await fetch(DATA + name); if (!r.ok) throw new Error(r.status + ' ' + name); return await r[type](); } catch (e) { if (i > 2) throw e; await new Promise(r => setTimeout(r, 400 << i)); } }
const unzip = b => new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip')));
async function image(name) {
  const bm = await createImageBitmap(await file(name, 'blob'), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), t = new THREE.Texture(bm);
  t.flipY = false; t.premultiplyAlpha = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; t.onUpdate = () => { bm.close(); t.onUpdate = null; }; return t;
}
const pause = () => new Promise(r => setTimeout(r));

export class Local {
  constructor(world) {
    this.w = world; this.on = false; this.st = 0; this.retry = 0; this.pool = []; this.H = null; this.meshes = []; this.lx = 1e9; this.arr = []; this.num = new Int32Array(6);
    this.u = { uLoc: { value: new THREE.Vector4(BOX.x, BOX.z, BOX.s, 1) }, uLh: { value: null }, uLc: { value: null }, uLe: { value: null }, uLfar: { value: world.q.treeR * 1.15 } };
    this.hide = { value: new THREE.Vector4(1e9, 1e9, 0, 0) };                 // switches off the ordinary trees inside the square
    // same questions, finer answers: heights and roofs match what is drawn here
    const base = this.base = world.heightAt.bind(world), obs = world.obstacleAt.bind(world);
    world.heightAt = (x, z) => { const h = base(x, z); if (!this.on) return h; const e = edge(x, z); return e <= 8 ? h : h + (this.height(x, z) - h) * weight(e); };
    world.obstacleAt = (x, z) => { const h = obs(x, z); return this.on && edge(x, z) > 0 ? Math.max(h, this.roof(x, z)) : h; };
  }
  height(x, z) { const H = this.H, a = Math.min(N - 1.001, Math.max(0, (x - BOX.x) / CELL)), b = Math.min(N - 1.001, Math.max(0, (z - BOX.z) / CELL)), i = a | 0, j = b | 0, u = a - i, v = b - j, k = j * N + i; return (H[k] * (1 - u) + H[k + 1] * u) * (1 - v) + (H[k + N] * (1 - u) + H[k + N + 1] * u) * v; }
  roof(x, z) {
    let top = -1e9; const l = this.grid?.get(((x - BOX.x) / 40 | 0) * 100 + ((z - BOX.z) / 40 | 0)); if (l) for (const o of l) { const dx = x - BOX.x - o.x, dz = z - BOX.z - o.z, u = dx * o.c + dz * o.s, v = -dx * o.s + dz * o.c; for (const p of o.parts) { const h = roofAt(p, u, v); if (h > 0 && o.y + h > top) top = o.y + h; } } return top;
  }
  hit(n) { return this.on && n.L >= 4 && n.L <= FINE && n.ox < BOX.x + BOX.s && n.ox + n.size > BOX.x && n.oz < BOX.z + BOX.s && n.oz + n.size > BOX.z; }
  inside(x, z, m = 0) { return edge(x, z) > m; }
  covers(x, z, s) { return this.on && edge(x, z) > 45 && edge(x + s, z + s) > 45; }
  get busy() { return this.st === 1 || this.st === 3 ? 1 : 0; }

  async load() {
    this.st = 1; const w = this.w, hi = w.r.capabilities.maxTextureSize >= 4096 && w.q.samples > 0;
    try {
      const [hb, ob, tb, col, ed] = await Promise.all([file('h.bin').then(b => unzip(b).arrayBuffer()), file('o.bin').then(b => unzip(b).json()), file('t.bin').then(b => unzip(b).arrayBuffer()), image(hi ? 'g4.webp' : 'g2.webp'), image('e.webp')]);
      const z8 = new Uint8Array(hb), n2 = N * N, H = new Float32Array(n2), T = new Uint8Array(n2 * 4), q = new Int32Array(n2);
      for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) { const z = z8[i] | z8[n2 + i] << 8; let d = z >>> 1 ^ -(z & 1); if (y && x) d += q[i - 1] + q[i - N] - q[i - N - 1]; else if (x) d += q[i - 1]; else if (y) d += q[i - N]; q[i] = d; H[i] = 40 + d / 100; T[i * 4 + 2] = d >> 8; T[i * 4 + 3] = d & 255; }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const x0 = Math.max(0, x - 1), x1 = Math.min(N - 1, x + 1), y0 = Math.max(0, y - 1), y1 = Math.min(N - 1, y + 1), dx = (H[y * N + x1] - H[y * N + x0]) / ((x1 - x0) * CELL), dz = (H[y1 * N + x] - H[y0 * N + x]) / ((y1 - y0) * CELL), l = 1 / Math.sqrt(dx * dx + dz * dz + 1), k = (y * N + x) * 4; T[k] = Math.round((-dx * l * .5 + .5) * 255); T[k + 1] = Math.round((-dz * l * .5 + .5) * 255); }
      const ht = new THREE.DataTexture(T, N, N, THREE.RGBAFormat, THREE.UnsignedByteType); ht.magFilter = ht.minFilter = THREE.LinearFilter; ht.needsUpdate = true;
      this.H = H; for (const t of [col, ed]) t.anisotropy = Math.max(4, w.q.aniso); this.tex = [ht, col, ed]; this.ob = ob; this.tb = new Uint8Array(tb); this.st = 2;
    } catch (e) { console.warn(e); this.st = 0; this.retry = w.frame + 600; }
  }
  materials() {
    if (this.mat) return; const w = this.w, mk = (v, f, un, d) => { const m = w.mk(v, f, un, d); m.side = THREE.DoubleSide; return m; };
    const cut = w.q.shadows ? { CUT: 1 } : {};        // cut-out foliage costs phones their early depth test
    this.uTr = { value: null }; this.treeFar = w.q.treeR * 1.15; const tu = { uTr: this.uTr, uFar: { value: this.treeFar } };
    this.mat = { house: mk(HOUSE_VS, HOUSE_FS), car: mk(CAR_VS, CAR_FS), cone: mk(TREE_VS, TREE_FS, tu, { CONE: 1, ...cut }), round: mk(TREE_VS, TREE_FS, tu, cut) };
    for (const [m, vs] of [[this.mat.house, HOUSE_VS], [this.mat.car, CAR_VS], [this.mat.cone, TREE_VS], [this.mat.round, TREE_VS]]) { const d = mk(vs, DEPTH, vs === TREE_VS ? tu : {}); d.colorWrite = false; w.depthMats.set(m, d); }
    const B = [[0, .60, 0, .60], [.50, .50, .16, .42], [-.40, .52, .40, .42], [.04, .47, -.54, .42], [-.52, .58, -.22, .36], [.24, .60, .50, .36], [-.22, .80, -.10, .36], [.22, .77, .16, .38], [.30, .68, -.34, .36]], s = w.q.treeLod > 1;
    this.lods = [conifer(s ? 11 : 9, s ? 7 : 6, .13, 5), conifer(5, 5, .16, 3), conifer(2, 3, .14, 0), round(B, 1, 5), round([[0, .66, 0, .66], [.46, .50, .20, .50], [-.40, .52, .34, .50], [.02, .50, -.48, .50]], 0, 3), round(s ? [[.12, .60, .1, .80], [-.3, .50, -.2, .62]] : [[0, .58, 0, .92]], 0, 0)];
  }
  /** Turn the loaded files into meshes a slice at a time, so no frame stalls. */
  async build() {
    this.st = 3; const w = this.w, u = this.u; this.materials(); u.uLh.value = this.tex[0]; u.uLc.value = this.tex[1]; u.uLe.value = this.tex[2]; for (const t of this.tex) { w.r.initTexture(t); await pause(); }
    const add = m => { m.matrixAutoUpdate = false; m.position.set(BOX.x, 0, BOX.z); m.updateMatrix(); m.visible = false; w.scene.add(m); this.meshes.push(m); return m; }, G = (x, z) => { const X = x + BOX.x, Z = z + BOX.z, h = this.base(X, Z); return h + (this.height(X, Z) - h) * weight(edge(X, Z)); };
    const cells = new Map(), cell = (x, z) => { const k = (x / 360 | 0) * 4 + (z / 360 | 0); let c = cells.get(k); if (!c) cells.set(k, c = new Mesher()); return c; }; this.grid = new Map(); let t0 = performance.now(); const slice = async () => { if (performance.now() - t0 > 5) { await pause(); t0 = performance.now(); } };
    for (const [X, Z, A, B, LO, , D, P] of this.ob.b) {
      const o = { x: X / 50, z: Z / 50, a: A / 1e4, base: B / 100, lo: LO / 100, parts: [], door: null, seed: (X * .7548777 + Z * .5698403) % 1 }; for (let i = 0; i < P.length; i += 7) { const f = P[i + 6]; o.parts.push([P[i] / 100, P[i + 1] / 100, P[i + 2] / 100, P[i + 3] / 100, P[i + 4] / 100, P[i + 5] / 100, f & 1, f >> 1 & 1, f >> 2 & 1]); }
      o.c = Math.cos(o.a); o.s = Math.sin(o.a); o.y = o.base + G(o.x, o.z) - this.height(o.x + BOX.x, o.z + BOX.z);           // rides with the ground in the blended border
      if (D[0]) { const k = D[0] - 1, d = o.door = { ax: k >> 1, sg: k & 1 ? 1 : -1, f: D[1] / 100, o: D[2] / 100, w: D[3] / 10 }, q = d.f + d.sg * .8, lu = d.ax ? d.o : q, lv = d.ax ? q : d.o; o.g = G(o.x + lu * o.c - lv * o.s, o.z + lu * o.s + lv * o.c) - o.y; }
      for (const p of o.parts) for (const u of [p[0], p[1]]) for (const v of [p[2], p[3]]) o.lo = Math.min(o.lo, o.base - o.y + G(o.x + u * o.c - v * o.s, o.z + u * o.s + v * o.c));       // walls reach the ground at every corner
      cell(o.x, o.z).house(o); let R = 0; for (const p of o.parts) R = Math.max(R, Math.hypot(Math.max(-p[0], p[1]), Math.max(-p[2], p[3]))); for (let i = (o.x - R) / 40 | 0; i <= ((o.x + R) / 40 | 0); i++) for (let j = (o.z - R) / 40 | 0; j <= ((o.z + R) / 40 | 0); j++) { const k = i * 100 + j; let l = this.grid.get(k); if (!l) this.grid.set(k, l = []); l.push(o); } await slice();
    }
    let i = 0; for (const f of this.ob.f) { cell(f[0] / 50, f[1] / 50).fence(f[0] / 50, f[1] / 50, f[2] / 50, f[3] / 50, f[4] / 50, G, (i++ * .37) % 1); await slice(); }
    for (const c of cells.values()) { const m = add(new THREE.Mesh(c.geometry(), this.mat.house)); m.userData.kind = 'house'; for (const a of Object.values(m.geometry.attributes)) a.onUpload(function () { this.array = null; }); await slice(); }
    { const C = this.ob.c, A = new Float32Array(C.length * 4), B = new Float32Array(C.length * 4); C.forEach((c, i) => { const x = c[0] / 50, z = c[1] / 50; A[i * 4] = x; A[i * 4 + 1] = G(x, z) + .02; A[i * 4 + 2] = z; B[i * 4] = c[2] / 1000 + (i * 7 % 2) * Math.PI; B[i * 4 + 1] = Math.max(3.9, c[3] / 20); B[i * 4 + 2] = Math.min(2.1, Math.max(1.38, c[4] / 50)); B[i * 4 + 3] = (i * .618034) % 1; });
      const g = carGeo(); g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 4)); g.instanceCount = C.length; this.cars = add(new THREE.Mesh(g, this.mat.car)); this.cars.frustumCulled = false; }
    // trees: into 80 m cells, one texel pair each
    const b = this.tb, n = b.length / 8, S = 18, cnt = this.cnt = new Uint32Array(S * S + 1), key = new Uint16Array(n); for (let i = 0; i < n; i++) { const x = (b[i] | b[n + i] << 8) / 40, z = (b[2 * n + i] | b[3 * n + i] << 8) / 40; key[i] = Math.min(S - 1, x / 80 | 0) + Math.min(S - 1, z / 80 | 0) * S; cnt[key[i] + 1]++; } for (let i = 0; i < S * S; i++) cnt[i + 1] += cnt[i];
    const pos = cnt.slice(), rows = Math.ceil(n / 128), D = this.tree = new Float32Array(rows * 256 * 4), lo = this.clo = new Float32Array(S * S).fill(1e9), hi = this.chi = new Float32Array(S * S).fill(-1e9);
    for (let i = 0; i < n; i++) { const x = (b[i] | b[n + i] << 8) / 40, z = (b[2 * n + i] | b[3 * n + i] << 8) / 40, k = pos[key[i]]++ * 8, s = (i * .7548777) % 1, e = edge(x + BOX.x, z + BOX.z), y = G(x, z), h = b[4 * n + i] / 4; D[k] = x; D[k + 1] = y; D[k + 2] = z; D[k + 3] = e < 45 * s || this.roof(x + BOX.x, z + BOX.z) > y ? 0 : h; D[k + 4] = b[5 * n + i] / 25; D[k + 5] = b[6 * n + i]; D[k + 6] = b[7 * n + i] / 255; D[k + 7] = s; lo[key[i]] = Math.min(lo[key[i]], y); hi[key[i]] = Math.max(hi[key[i]], y + h); if (i % 2000 === 0) await slice(); }
    const tt = this.uTr.value = new THREE.DataTexture(D, 256, rows, THREE.RGBAFormat, THREE.FloatType); tt.minFilter = tt.magFilter = THREE.NearestFilter; tt.needsUpdate = true; this.tex.push(tt);
    this.lists = this.lods.map((g, i) => { const a = new THREE.InstancedBufferAttribute(this.arr[i] = new Float32Array(n), 1); a.setUsage(THREE.DynamicDrawUsage); const q = new THREE.InstancedBufferGeometry(); for (const k in g.attributes) q.setAttribute(k, g.attributes[k]); q.setAttribute('iI', a); q.instanceCount = 0; const m = add(new THREE.Mesh(q, i < 3 ? this.mat.cone : this.mat.round)); m.frustumCulled = false; return m; });
    { const g = new THREE.Group(), r = w.r, rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }), old = r.getRenderTarget(); for (const m of [...this.meshes, new THREE.Mesh(w.grid, w.terrainMat(true))]) { const c = m.clone(); c.visible = true; g.add(c); } r.setRenderTarget(rt); const q = r.compileAsync(g, new THREE.Camera()); r.setRenderTarget(old); await q; rt.dispose(); }   // compile before the first frame that needs them
    this.ob = this.tb = null; this.hide.value.set(BOX.x, BOX.z, BOX.s, 1); this.lx = 1e9; this.on = true; this.st = 4; w.setLocal(true);
  }
  drop() {
    const w = this.w; this.on = false; this.st = 0; w.setLocal(false); for (const m of this.meshes) { w.scene.remove(m); m.geometry.dispose(); } for (const m of this.pool) m.visible = false; for (const t of this.tex) t.dispose(); this.meshes = []; this.arr = []; this.tex = null; this.H = this.tree = this.grid = this.cars = this.lists = null; this.hide.value.set(1e9, 1e9, 0, 0);
  }
  /** Once a frame, before the terrain is chosen. */
  update(cam) {
    const p = cam.position, w = this.w, dx = Math.max(BOX.x - p.x, 0, p.x - BOX.x - BOX.s), dz = Math.max(BOX.z - p.z, 0, p.z - BOX.z - BOX.s), d = Math.hypot(dx, dz, Math.max(0, p.y - 1500));
    if (this.st === 0) { if (d < LOAD && w.frame > this.retry) this.load(); return; }
    if (this.st === 2) {                             // the blended border needs the surrounding heights first
      if (d > DROP) { for (const t of this.tex) t.dispose(); this.tex = this.ob = this.tb = this.H = null; this.st = 0; return; }
      for (const [x, z] of [[BOX.x, BOX.z], [BOX.x + BOX.s, BOX.z + BOX.s]]) if (!w.quads.get(`4/${Math.floor((x + 81920) / 10240)}_${Math.floor((z + 81920) / 10240)}`)?.H) return; this.build().catch(e => console.warn(e)); return;
    }
    if (this.st !== 4) return; if (d > DROP) { this.drop(); return; }
    for (const m of this.meshes) if (m.userData.kind === 'house') m.visible = d < 6000;
    this.cars.visible = d < (w.q.samples ? 1500 : 800) && p.y < 1800; this.trees(cam, d);
  }
  trees(cam, d) {
    const p = cam.position, L = this.lists, R = this.treeFar; if (d > R) { for (const m of L) m.visible = false; this.lx = 1e9; return; }
    const e = cam.matrixWorld.elements, fx = -e[8], fy = -e[9], fz = -e[10]; if (Math.abs(p.x - this.lx) + Math.abs(p.y - this.ly) + Math.abs(p.z - this.lz) < 6 && fx * this.fx + fy * this.fy + fz * this.fz > .9985 && this.fov === cam.fov) return; this.lx = p.x; this.ly = p.y; this.lz = p.z; this.fx = fx; this.fy = fy; this.fz = fz; this.fov = cam.fov;
    const q = this.w.q, r0 = q.samples ? 170 : q.shadows ? 95 : 55, r1 = q.samples ? 620 : q.shadows ? 330 : 170, S = 18, D = this.tree, cx = p.x - BOX.x, cz = p.z - BOX.z, half = Math.atan(Math.tan(cam.fov * Math.PI / 360) * Math.hypot(1, cam.aspect)) + .08, sn = Math.sin(half), cs = Math.cos(half), n = this.num.fill(0), A = this.arr;
    for (let c = 0; c < S * S; c++) {
      const a = this.cnt[c], b = this.cnt[c + 1]; if (a === b) continue; const x = (c % S + .5) * 80 - cx, z = ((c / S | 0) + .5) * 80 - cz, y = (this.clo[c] + this.chi[c]) / 2 - p.y, rad = 60 + (this.chi[c] - this.clo[c]) / 2 + (q.shadows ? 35 : 6), l2 = x * x + y * y + z * z, l = Math.sqrt(l2); if (l > R + 60) continue;
      if (l > rad) { const t = x * fx + y * fy + z * fz, o = Math.sqrt(Math.max(0, l2 - t * t)); if (o * cs - t * sn > rad) continue; }                 // sphere against the view cone
      const f = l - rad > r1 ? 2 : l + rad < r0 ? 0 : l - rad > r0 && l + rad < r1 ? 1 : -1; for (let i = a; i < b; i++) { const k = i * 8; if (D[k + 3] === 0) continue; let g = f; if (g < 0) { const u = D[k] - cx, v = D[k + 2] - cz, h = D[k + 1] - p.y, m = u * u + v * v + h * h; g = m < r0 * r0 ? 0 : m < r1 * r1 ? 1 : 2; } if (D[k + 5] > 1.5) g += 3; A[g][n[g]++] = i; }
    }
    for (let i = 0; i < 6; i++) { const m = L[i], t = m.geometry.attributes.iI; m.visible = n[i] > 0; m.geometry.instanceCount = n[i]; if (n[i]) { t.clearUpdateRanges(); t.addUpdateRange(0, n[i]); t.needsUpdate = true; } }
  }
}

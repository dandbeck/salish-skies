// Everything you see under water: floor, coral, kelp, fish, whales, the surface from below, light and haze.
// The engine draws `scene` instead of the world while the camera is submerged. `life` (the animals) is drawn above water too, so whales can leap.
import * as THREE from 'three';
import { COMMON, SEA } from './shaders.js';
import { RIPPLE } from './splash.js';
import { vn, rnd } from './seabed.js';
import { KINDS } from './sim-sea.js';
import { animalShape, fishShape, GROW } from './sealife.js';

const { floor, min, max, abs, sqrt, sin, cos, hypot, random, PI, exp } = Math, TAU = PI * 2, clamp = (x, a, b) => (x < a ? a : x > b ? b : x), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const CH = 80, V3 = THREE.Vector3, VCOM = COMMON.replace('precision highp sampler3D;', '');
const LEVEL = { low: { n: 24, R: 230, coral: 150, small: 105, hi: false, fish: 420, snow: 350, bub: 160 }, med: { n: 32, R: 270, coral: 250, small: 140, hi: false, fish: 900, snow: 700, bub: 260 }, high: { n: 40, R: 310, coral: 380, small: 175, hi: true, fish: 1700, snow: 1100, bub: 420 } };

/* ---------- light ---------- */
const LIT = /* glsl */`
uniform vec3 uKd, uSeaL, uSeaA, uSeaSun, uLampP, uLampD; uniform float uLampI, uAir;
vec3 lamp(vec3 rel, vec3 n){ vec3 q=rel-uLampP; float d=length(q); q/=max(d,.01); float c=dot(q,uLampD); return vec3(1.,.92,.80)*uLampI*smoothstep(.82,.975,c)*max(dot(n,-q)*.75+.25,0.)*exp(-d*.010)*90./(90.+d*d*.10); }
vec3 seaLit(vec3 alb, vec3 n, float y, vec3 rel, float ao, float thru){
  if(uAir>.5) return alb/PI*(uSunE*max(dot(n,uSunDir),0.)+ambient(n));
  vec3 T=exp(-max(-y,0.)*uKd); float nl=dot(n,uSeaSun);
  return alb*(uSeaL*T*mix(max(nl,0.),.35+.5*abs(nl),thru)*mix(ao,1.,.4)+uSeaA*T*mix(vec3(.30,.42,.48),vec3(1.),n.y*.5+.5)*ao+vec3(.010,.022,.034)*uSeaA.g*ao+lamp(rel,n));
}
vec3 stone(vec3 wp, vec3 n, float reef, out float bump){          // rock: ledges, stains, and pink or orange crust where the reef is
  vec2 qa=wp.xz, qb=vec2((wp.x+wp.z)*.71,wp.y); float up=smoothstep(.55,.85,abs(n.y));
  vec4 a=mix(texture(uNoise,qb/9.7),texture(uNoise,qa/9.7),up), b=mix(texture(uNoise,qb/2.3),texture(uNoise,qa/2.3),up), c=mix(texture(uNoise,qb/41.),texture(uNoise,qa/41.),up); float st=texture(uNoise,vec2(qb.x/170.,wp.y/13.+c.r*.6)).r;
  vec3 k=mix(vec3(.10,.10,.095),vec3(.30,.27,.22),sat(a.r*1.1+st*.9-.55)); k*=.6+.75*b.r; bump=a.r*.6+b.b*.4;
  float g=smoothstep(.42,.62,c.r)*smoothstep(-34.,-8.,wp.y)*smoothstep(.1,.7,n.y); k=mix(k,vec3(.13,.17,.045)*(.6+b.r),g*.75);
  float p=smoothstep(.45,.58,a.r*.75+b.r*.25+reef*.13-.04)*smoothstep(.10,.75,reef)*.85; float hu=texture(uNoise,wp.xz/137.+.3).r+(b.r-.5)*.10; vec3 cr=mix(mix(vec3(.66,.13,.26),vec3(.74,.27,.05),smoothstep(.46,.50,hu)),vec3(.34,.16,.36),smoothstep(.55,.59,hu)); return mix(k,cr*(.45+.9*b.g*b.g),p*.9); }
`;
const T_VS = VCOM + /* glsl */`attribute vec2 aM; varying vec3 vRel,vN; varying vec2 vM; void main(){ vRel=(modelMatrix*vec4(position,1.)).xyz-uCam; vN=normal; vM=aM; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;
const T_FS = COMMON + LIT + /* glsl */`varying vec3 vRel,vN; varying vec2 vM;
void main(){ vec3 wp=vRel+uCam, n=normalize(vN); float d=length(vRel), k0=exp(-d/35.), bump; vec4 a=texture(uNoise,wp.xz/17.), b=texture(uNoise,wp.xz/3.1);
  vec3 rk=stone(wp,n,vM.x,bump); float rock=smoothstep(.90,.74,n.y+(a.r-.5)*.30-vM.x*.10);
  float rp=sin((wp.x*.83+wp.z*.55)*4.6+a.r*7.+b.r*1.5); vec3 sd=mix(vec3(.50,.42,.28),vec3(.27,.28,.26),smoothstep(-25.,-130.,wp.y))*(.72+.34*a.r+.20*b.b)*(1.+rp*.07*k0*(1.-rock));
  float shell=step(.80,texture(uNoise,wp.xz/1.3).a)*k0; sd=mix(sd,vec3(.8,.76,.68),shell*.5);
  vec3 alb=mix(sd,rk,rock); float h=mix(rp*.05+b.r*.5,bump*2.2,rock);
  vec3 dx=dFdx(vRel),dy=dFdy(vRel), r1=cross(dy,n), r2=cross(n,dx); float dt=dot(dx,r1); vec3 g=sign(dt)*(dFdx(h)*r1+dFdy(h)*r2); n=normalize(abs(dt)*n-g*.55*exp(-d/60.)*step(d,140.));
  gl_FragColor=vec4(seaLit(alb,n,wp.y,vRel,vM.y,0.),1.); }`;
const I_VS = VCOM + /* glsl */`
attribute vec4 aB,iP,iQ,iC; uniform float uSway,uFar; uniform vec3 uPl; varying vec3 vRel,vN,vP; varying vec4 vB,vC; varying float vS;
void main(){ vec3 b0=(modelMatrix*vec4(iP.xyz,1.)).xyz-uCam; float d=length(b0), k=1.-smoothstep(uFar*.82,uFar,d); if(k<=0.){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float s=iP.w*k, c=cos(iQ.x), e=sin(iQ.x); vec3 p=position*vec3(s,s*iC.w,s), n=normal/vec3(1.,iC.w,1.); p=vec3(p.x*c+p.z*e,p.y,-p.x*e+p.z*c); n=vec3(n.x*c+n.z*e,n.y,-n.x*e+n.z*c);
  vec3 up=vec3(iQ.y,sqrt(max(.05,1.-iQ.y*iQ.y-iQ.z*iQ.z)),iQ.z), X=normalize(vec3(up.y,-up.x,0.)), Z=cross(X,up); p=X*p.x+up*p.y+Z*p.z; n=normalize(X*n.x+up*n.y+Z*n.z);
  float w=aB.w*uSway; if(w>0.){ float t=uTime*.8+iQ.w*6.3+(iP.x+iP.z)*.045-aB.w*1.4; p+=vec3(sin(t)+.35*sin(t*2.3+1.),-.12*abs(sin(t)),.7*cos(t*.83))*w*aB.w; vec3 q=b0+p-uPl; p+=normalize(q+.01)*exp(-dot(q,q)/26.)*2.2*aB.w; }
  vec3 o=iP.xyz+p; vRel=(modelMatrix*vec4(o,1.)).xyz-uCam; vN=n; vB=aB; vC=iC; vS=iQ.w; vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(o,1.); }`;
const I_FS = COMMON + LIT + /* glsl */`varying vec3 vRel,vN,vP; varying vec4 vB,vC; varying float vS; uniform float uGlow;
void main(){ vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n; vec3 wp=vRel+uCam; float d=length(vRel); vec3 alb=vC.rgb; float ao=1., thru=0.; vec3 em=vec3(0.);
#ifdef ROCK
  float bump; float reef=smoothstep(.35,.8,vS)*smoothstep(-80.,-45.,wp.y); alb=stone(wp+vS*37.,n,reef,bump); vec3 dx=dFdx(vRel),dy=dFdy(vRel), r1=cross(dy,n), r2=cross(n,dx); float dt=dot(dx,r1); n=normalize(abs(dt)*n-sign(dt)*(dFdx(bump)*r1+dFdy(bump)*r2)*1.1*exp(-d/60.)); ao=mix(.45,1.,smoothstep(-.7,.4,n.y));
#else
  float part=vB.z, fine=texture(uNoise,vec2(vB.y*3.+vP.x*2.,vP.y*2.+vP.z*2.)*1.7).a;
  if(part<.5){ alb*=mix(.42,1.05,smoothstep(0.,.75,vP.y)); alb=mix(alb,min(alb*1.5+.16,vec3(.95)),smoothstep(.62,1.05,vP.y)*.75); alb*=.72+.5*fine; }
  else if(part<1.5){ float g=texture(uNoise,vP.xz*.55+vP.y*.4+vS).g; alb*=mix(.40,1.18,smoothstep(.50,.72,g)); ao=smoothstep(-.35,.25,vP.y)*.6+.4; }
  else if(part<2.5){ alb*=(n.y>0.?.42+.55*fine:.30); alb=mix(alb,alb*1.7+.08,smoothstep(.55,.70,length(vP.xz))); }
  else if(part<3.5){ alb*=.62+.6*fine; alb*=mix(.5,1.1,vB.x); }
  else if(part<4.5) alb*=.38; else if(part<5.5){ alb=mix(alb*.8,min(alb*1.6+.25,vec3(1.)),smoothstep(.55,1.,vB.x)); thru=.5; em=vC.rgb*smoothstep(.45,1.,vB.x)*uGlow*1.4; }
  else if(part<6.5){ alb*=mix(.4,1.15,vB.x); thru=.6; } else if(part<7.5){ alb=vec3(.20,.17,.045)*(.6+.7*vB.x); thru=.2; }
  else if(part<8.5){ alb=mix(vec3(.20,.19,.035),vec3(.36,.25,.05),vS)*(.72+.5*texture(uNoise,vec2(vB.y*.25,vB.x*1.5+vS)).r); alb*=1.-.4*smoothstep(.12,.0,abs(vB.y-.5)); thru=.85; }
  else alb*=.7+.7*step(.55,fine);
#endif
  gl_FragColor=vec4(seaLit(alb,n,wp.y,vRel,ao,thru)+em,1.); }`;
/* ---------- animals ---------- */
const A_VS = VCOM + /* glsl */`
attribute vec4 aB,iA; uniform float uL; varying vec3 vRel,vN,vP; varying vec4 vB; varying float vS;
void main(){ vec3 p=position,n=normal; float s=p.z/uL+.5, ph=iA.x;
#if MODE==0 || MODE==1
  float a=uL*iA.w*(.004+.012*s+.085*s*s*s), k=3.4, y=a*sin(ph-s*k), g=(iA.w*(.012+.255*s*s)*sin(ph-s*k)-iA.w*(.004+.012*s+.085*s*s*s)*k*cos(ph-s*k));
  #if MODE==0
  p.y+=y; n=normalize(vec3(n.x,n.y-0.*g,n.z-g*n.y)); if(abs(aB.z-2.)<.5) p.y+=aB.x*aB.x*uL*.035*sin(ph*.5+.7);
  #else
  p.x+=y; n=normalize(vec3(n.x,n.y,n.z-g*n.x));
  #endif
  p.x+=iA.y*uL*.16*(s-.38)*abs(s-.38);
#elif MODE==2
  float u=abs(p.x)/2.3; p.y+=.72*pow(u,1.5)*sin(ph*.8-u*1.5)+.1*u; p.x*=1.-.12*u*abs(sin(ph*.8-u*1.5)); n=normalize(vec3(n.x-sign(p.x)*.45*sqrt(u)*sin(ph*.8-u*1.5)*n.y,n.y,n.z));
#elif MODE==3
  if(abs(aB.z-2.)<.5){ p.y+=aB.x*.62*sin(ph*.7); p.z+=aB.x*.28*cos(ph*.7); }
#elif MODE==4
  float q=sin(ph); if(aB.z<.5){ float r=length(p.xz); p.xz*=1.-.17*q*r; p.y+=.12*q*(1.-r); } else { p.xz*=1.-.12*q; p.x+=sin(ph*.45+p.y*.8+iA.z*9.)*.42*aB.w; p.z+=cos(ph*.38+p.y*.7)*.36*aB.w; p.y+=.08*q; }
#else
  if(aB.z>4.5){ float t=aB.w; p.y+=sin(ph*1.1+t*5.+floor(aB.x*0.)+atan(p.x,p.z)*3.)*.20*t; p.x+=sin(ph*.8+t*4.+p.z)*.22*t; p.z+=cos(ph*.7+t*4.+p.x)*.22*t; } else if(aB.z<.5) p*=1.+.035*sin(ph*2.);
#endif
  vec4 o=instanceMatrix*vec4(p,1.); vRel=(modelMatrix*o).xyz-uCam; vN=normalize(mat3(instanceMatrix)*n); vP=position; vB=aB; vS=iA.z; gl_Position=projectionMatrix*modelViewMatrix*o; }`;
const A_FS = COMMON + LIT + /* glsl */`varying vec3 vRel,vN,vP; varying vec4 vB; varying float vS; uniform float uGlow;
float el(float s,float t,float s0,float t0,float a,float b){ vec2 q=vec2((s-s0)/a,(t-t0)/b); return 1.-smoothstep(.82,1.08,length(q)); }
void main(){ vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n; float s=vB.x,t=vB.y,part=vB.z; vec3 wp=vRel+uCam, em=vec3(0.), a; float gloss=.35, thru=0.; vec4 m=texture(uNoise,vec2(vP.z*.13+vS*3.,vP.y*.13+vP.x*.09)), f=texture(uNoise,vec2(vP.z,vP.y+vP.x*.6)*.9);
#if SKIN==0
  a=vec3(.018,.020,.024); if(part<.5){ float w=smoothstep(.70,.74,t-.05*sin(s*9.))*step(s,.70); w=max(w,smoothstep(.55,.60,t)*(1.-smoothstep(.15,.19,s))); w=max(w,el(s-(t-.38)*.06,t,.205,.385,.050,.060)); w=max(w,el(s-(.72-t)*.32,t,.665,.70,.075,.14)); a=mix(a,vec3(.82,.83,.80),w); a=mix(a,vec3(.20,.21,.22),el(s,t,.625,.06,.075,.17)*(.6+.5*f.r)); } else if(part>2.5&&part<3.5&&vN.y<0.) a=mix(a,vec3(.75),smoothstep(.95,.75,t)*step(.12,t));
#elif SKIN==1
  a=vec3(.045,.050,.058)*(.7+.7*m.r); if(part<.5){ float g=smoothstep(.56,.66,t)*(1.-smoothstep(.46,.56,s)); float gr=.5+.5*sin(t*130.); a=mix(a,mix(vec3(.05),vec3(.44,.45,.44),gr)*(.5+.7*f.r),g*.85); float kn=step(.80,texture(uNoise,vec2(s*5.,t*2.2)).g)*step(s,.16)*step(t,.55); a=mix(a,vec3(.12),kn); a=mix(a,vec3(.55),step(.86,f.a)*smoothstep(.35,.0,s)*.5); } else if(part>1.5&&part<2.5) a=mix(vec3(.62,.63,.62),a,smoothstep(.40,.62,m.r+(vN.y>0.?.16:-.12))); else if(part>2.5&&vN.y<0.) a=mix(a,vec3(.6),smoothstep(.4,.6,m.b));
#elif SKIN==2
  a=mix(vec3(.085,.135,.185),vec3(.17,.245,.30),smoothstep(.38,.62,m.r*.65+f.r*.35)); a=mix(a,vec3(.27,.36,.41),smoothstep(.74,.86,f.a)*.45); if(part<.5){ float g=smoothstep(.58,.68,t)*(1.-smoothstep(.50,.60,s)); a=mix(a,a*mix(.55,1.35,.5+.5*sin(t*170.)),g); a*=mix(1.,.45,smoothstep(.022,.0,abs(t-.50-s*.35))*(1.-smoothstep(.17,.2,s))); }
#elif SKIN==3
  a=mix(vec3(.055,.062,.075),vec3(.78,.79,.77),smoothstep(.62,.68,t)); a=mix(a,vec3(.34,.37,.40),smoothstep(.40,.46,t)*(1.-smoothstep(.58,.63,t))*smoothstep(.12,.2,s)); if(part>.5) a=vec3(.07,.08,.09); if(part<1.5&&part>.5) a=mix(a,vec3(.4),t);
#elif SKIN==4
  a=mix(vec3(.17,.165,.15),vec3(.36,.35,.31),smoothstep(.45,.85,t))*(.75+.5*m.r); if(part<.5&&t>.26&&t<.62&&s>.20&&s<.275) a*=1.-.75*smoothstep(.30,.12,abs(fract((s-.20)/.0125)-.5));
#elif SKIN==5
  float rd_=smoothstep(.10,.0,abs(fract(atan(vP.x,.42)*4.3+.5)-.5)); a=vec3(.040,.047,.055)*(1.+rd_*2.*step(n.y,2.)*step(part,.5)); a=mix(a,vec3(.62,.62,.60),step(.80,texture(uNoise,vP.xz*.55+vP.y).a)*.7); if(n.y<-.2) a=mix(a,vec3(.42,.36,.36),.6);
#elif SKIN==6
  float u=abs(vP.x)/2.3; a=t<.5?vec3(.022,.024,.030):vec3(.80,.80,.78); if(part<.5){ if(t<.5) a=mix(a,vec3(.62),smoothstep(.10,.03,abs(vP.z+.50-u*.5))*smoothstep(.1,.2,u)*smoothstep(.62,.45,u)); else a=mix(a,vec3(.03),step(.80,texture(uNoise,vP.xz*.35).g)*step(u,.4)+smoothstep(.78,.95,u)); }
#elif SKIN==7
  a=part<.5?mix(vec3(.85,.42,.16),vec3(.62,.12,.10),smoothstep(.1,.8,s)):part<2.5?vec3(.80,.36,.22):vec3(.75,.42,.30); a=mix(a,vec3(.55,.30,.75),step(.5,vS)*.75); a*=.7+.6*abs(sin(t*PI*16.))*step(part,.5)+.3*step(.5,part); thru=.9; gloss=.1; float rim=pow(1.-abs(dot(n,normalize(-vRel))),1.6); em=a*(.10+rim*.55)*(.25+uGlow*1.3);
#else
  float c=.5+.5*sin(uTime*.35+vS*20.); a=mix(vec3(.50,.11,.045),mix(vec3(.62,.28,.10),vec3(.42,.10,.22),c),smoothstep(.40,.62,m.r*.5+f.r*.5)); a*=.65+.6*f.g; if(part>4.5&&n.y<-.25) a=vec3(.72,.50,.42)*(.55+.6*step(.5,fract(vB.x*26.)));
#endif
  if(part>3.5&&part<4.5){ a=vec3(.008); gloss=2.5; 
#if SKIN==4
  a=vec3(.05,.32,.22); em=vec3(.02,.16,.10);
#elif SKIN==8
  a=mix(vec3(.75,.52,.16),vec3(.01),step(abs(vP.y-.53),.035));
#endif
  }
  vec3 V=-normalize(vRel), col=seaLit(a,n,wp.y,vRel,mix(.55,1.,n.y*.5+.5),thru)+em; float fr=pow(1.-max(dot(n,V),0.),4.);
  if(uAir>.5){ col+=sky(normalize(reflect(-V,n)*vec3(1.,.6,1.)+vec3(0.,.35,0.)))*(.03+.4*fr)*gloss*2.; col+=uSunE*pow(max(dot(normalize(V+uSunDir),n),0.),90.)*.35*gloss; } else { vec3 T=exp(-max(-wp.y,0.)*uKd); col+=T*uSeaL*pow(max(dot(normalize(V+uSeaSun),n),0.),40.)*.12*gloss+T*uSeaA*fr*vec3(.05,.12,.15); }
  gl_FragColor=vec4(col,1.); }`;
/* ---------- fish ---------- */
const F_VS = VCOM + /* glsl */`
attribute vec4 aB,iS; attribute float iK; uniform vec4 uSc[12],uSv[12],uSd[12],uSk[12]; uniform vec3 uPl,uPv; varying vec3 vRel,vN,vA; varying vec4 vB; varying float vS;
vec3 at(int k,float t,vec4 s){ vec4 c=uSc[k],v=uSv[k],d=uSd[k]; float w=d.z*(.7+.6*s.y), a=s.x*6.2832+t*w, r=c.w*(.25+.75*sqrt(s.y))*(1.+.12*sin(t*.7+s.z*20.)); vec3 p=vec3(cos(a)*r,(s.z-.5)*d.x+sin(t*.6+s.x*30.)*d.x*.10,sin(a)*r*d.y); float h=atan(v.x,v.z); p.xz=vec2(p.x*cos(h)+p.z*sin(h),-p.x*sin(h)+p.z*cos(h)); return p; }
void main(){ int k=int(iK+.5); vec4 sk=uSk[k]; if(sk.w<=0.){ gl_Position=vec4(2.,2.,2.,1.); return; } vec3 c=uSc[k].xyz; float t=uTime; vec3 p=at(k,t,iS), q=at(k,t+.12,iS), f=(q-p)/.12+uSv[k].xyz;
  vec3 w=c+p-uPl; float d=length(w), g=exp(-d*d/170.); p+=normalize(w+.001)*g*11.; f=normalize(f)+normalize(w)*g*2.5; f.y*=.6; f=normalize(f);
  vec3 X=normalize(cross(vec3(0.,1.,0.),-f)), U=cross(-f,X); float s=position.z+.5, wv=sin(t*(9.+8.*g)+iS.x*40.-s*4.5)*.10*s*s; vec3 l=position; l.x+=wv; l*=sk.w*(.75+.5*iS.w); vec3 o=c+p+X*l.x+U*l.y-f*l.z;
  vRel=(modelMatrix*vec4(o,1.)).xyz-uCam; vN=X*normal.x+U*normal.y-f*normal.z; vA=sk.rgb; vB=vec4(position.yz,aB.zw); vS=iS.w; gl_Position=projectionMatrix*modelViewMatrix*vec4(o,1.); if(dot(vRel,vRel)>40000.) gl_Position=vec4(2.,2.,2.,1.); }`;
const F_FS = COMMON + LIT + /* glsl */`varying vec3 vRel,vN,vA; varying vec4 vB; varying float vS;
void main(){ vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n; float y=vB.x; float silver=step(.5,1.-step(.10,abs(vA.r-vA.b))); vec3 a=mix(vA,vA*.35,smoothstep(.02,.09,y)*silver); if(silver<.5){ a=mix(a,vec3(.92,.90,.82),smoothstep(.045,.02,abs(vB.y+.18))+smoothstep(.04,.02,abs(vB.y-.10))*step(.5,vS)); a=mix(a,vec3(.03),smoothstep(.035,.02,abs(vB.y+.34))); } a=mix(a,vec3(.75),smoothstep(-.02,-.10,y)*.6);
  vec3 wp=vRel+uCam, V=-normalize(vRel); vec3 c=seaLit(a,n,wp.y,vRel,1.,.35); c+=exp(-max(-wp.y,0.)*uKd)*uSeaL*pow(max(dot(normalize(V+uSeaSun),n),0.),22.)*(.12+.6*silver); gl_FragColor=vec4(c,1.); }`;
/* ---------- the surface from below ---------- */
const S_VS = VCOM + `varying vec3 vRel; void main(){ vec3 p=(modelMatrix*vec4(position,1.)).xyz; vRel=p-uCam; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;
const S_FS = COMMON + /* glsl */`uniform sampler2D uWave; uniform float uWind,uSkyX; uniform vec3 uSeaSun,uSeaW; varying vec3 vRel;
${SEA}
${RIPPLE}
void main(){ float d=length(vRel); vec3 I=vRel/d; vec2 p=vRel.xz+uCam.xz, wr=seaWarp(p); vec3 rp=ripple(p); vec2 w=sea(p,wr,d,1.5).xy+rp.xy; vec3 n=normalize(vec3(w.x,-1.,w.y)); float c=-dot(I,n); vec3 T=refract(I,n,1.333);
  float k=1.-1.333*1.333*(1.-c*c), Fr=k<=0.?1.:mix(.02,1.,pow(1.-sqrt(k),3.));            // past 48.6 degrees the surface is a mirror
  vec3 s=vec3(0.); if(k>0.){ s=min(sky(normalize(vec3(T.x,max(T.y,.02),T.z))),vec3(8.))*uSkyX*1.25; float mu=max(dot(T,uSunDir),0.); s+=uSunE*uSkyX*(pow(mu,300.)*9.+pow(mu,22.)*.35); }
  vec3 R=reflect(I,n); vec3 m=uSeaW*(.55+1.3*sat(R.y+1.))*vec3(.9,1.,1.05); float sp=texture(uNoise,p/7.+uTime*.02).g*texture(uNoise,p/11.-uTime*.017).g; m+=uSeaW*smoothstep(.30,.62,sp)*2.2*exp(-d/60.);
  vec3 col=mix(s,m,Fr); if(rp.z>.01){ float f=texture(uNoise,p/13.-uTime*.004).r*.62+(1.-texture(uNoise,p/19.).a)*.26+(1.-texture(uNoise,p/8.3).a)*.22; float k=smoothstep(.66-rp.z*.42,.90-rp.z*.40,f); col=mix(col,uSeaW*(2.0+1.6*texture(uNoise,p/2.3).g),k*.85); }
  gl_FragColor=vec4(col,1.); }`;
/* ---------- haze, caustics and shafts ---------- */
const CAUS = /* glsl */`float caus(vec2 q,float sc){ vec2 w=q+(texture(uNoise,q/37.+uTime*.008).rb-.5)*3.; float a=1.-texture(uNoise,w/(11.*sc)+uTime*vec2(.021,.013)).g, b=1.-texture(uNoise,w.yx/(8.3*sc)-uTime*vec2(.017,.024)+.37).g; return smoothstep(.10,.34,a*b*1.6+.25*min(a,b)); }`;
export const SEA_RAYS = COMMON + /* glsl */`varying vec2 vUv; uniform sampler2D uDepth; uniform mat4 uInvPR; uniform vec2 uNF; uniform float uFrame; uniform vec3 uSeaSun; layout(location=1) out highp vec4 outAux;
void main(){ float z=textureLod(uDepth,vUv,0.).r; vec4 v=uInvPR*vec4(vUv*2.-1.,1.,1.); vec3 rd=normalize(v.xyz/v.w); vec4 vc=uInvPR*vec4(0.,0.,1.,1.); vec3 fw=normalize(vc.xyz/vc.w); float dist=z>=1.?400.:uNF.x*uNF.y/(uNF.y-z*(uNF.y-uNF.x))/dot(rd,fw);
  float j=fract(52.9829189*fract(dot(gl_FragCoord.xy+5.588238*mod(uFrame,64.),vec2(.06711056,.00583715)))+uFrame*.61803399), L=min(dist,110.), s=0., W=0.; vec2 sl=uSeaSun.xz/uSeaSun.y;
  for(int i=0;i<RAYS;i++){ float f=(float(i)+j)/float(RAYS), t=L*f*f; vec3 p=uCam+rd*t; vec2 q=p.xz-sl*p.y; float a=textureLod(uNoise,q/88.+uTime*.0035,1.).r*.62+textureLod(uNoise,q/27.-uTime*.006,1.).r*.42; float w=exp(-t*.016+min(p.y,0.)*.010)*(f+.03); s+=w*smoothstep(.44,.66,a); W+=w; }
  gl_FragColor=vec4(0.,0.,0.,1.); outAux=vec4(s/max(W,1e-4),.03,min(dist,1000.)*1e-3,1.); }`;
export const SEA_COMP = COMMON + CAUS + /* glsl */`varying vec2 vUv; uniform sampler2D uColor,uDepth,uClAux; uniform mat4 uInvPR; uniform vec2 uNF,uLRes; uniform vec3 uSeaSun,uSeaW,uKc,uKw; uniform float uSeaT;
void main(){ float z=textureLod(uDepth,vUv,0.).r; vec3 c=textureLod(uColor,vUv,0.).rgb; vec4 v=uInvPR*vec4(vUv*2.-1.,1.,1.); vec3 rd=normalize(v.xyz/v.w); vec4 vc=uInvPR*vec4(0.,0.,1.,1.); vec3 fw=normalize(vc.xyz/vc.w); float dist=z>=1.?900.:uNF.x*uNF.y/(uNF.y-z*(uNF.y-uNF.x))/dot(rd,fw);
  vec2 p=vUv*uLRes-.5,i=floor(p),f=p-i; float sh=0.,ws=0.; for(int k=0;k<4;k++){ vec2 o=vec2(k&1,k>>1); vec4 ax=textureLod(uClAux,(i+o+.5)/uLRes,0.); float w=(mix(1.-f.x,f.x,o.x)*mix(1.-f.y,f.y,o.y)+.02)/(.02+abs(ax.b-dist*1e-3)/max(min(ax.b,dist*1e-3),.004)); sh+=ax.r*w; ws+=w; } sh/=ws;
  vec3 rel=rd*dist, wp=uCam+rel; float dc=max(-uCam.y,0.);
  if(wp.y<-.35&&z<1.&&dist<170.){ vec3 n=normalize(cross(dFdx(rel),dFdy(rel))); if(dot(n,rel)>0.) n=-n; vec2 q=wp.xz-uSeaSun.xz/uSeaSun.y*wp.y; float k=exp(wp.y/34.)*exp(-dist/75.)*sat(dot(n,uSeaSun)*1.3)*uSeaT; c*=1.+(caus(q,1.+sat(-wp.y/40.)*1.6)*3.0-.62)*k; }
  float t=dist, mu=max(dot(rd,uSeaSun),0.); vec3 k=max(uKc-uKw*rd.y,vec3(.0016)), I=uKc*(1.-exp(-k*t))/k;
  vec3 W=uSeaW*mix(vec3(.16,.30,.46),vec3(1.05,1.04,1.),smoothstep(-.95,.55,rd.y))+uSeaW*vec3(1.2,1.0,.9)*(pow(mu,5.)*.8+pow(mu,40.)*.8);
  float ray=1.+(sh-.40)*(1.05+2.2*pow(mu,2.))*exp(-dc/85.)*uSeaT; vec3 L=exp(-dc*uKw)+vec3(.012,.030,.045);
  c=c*exp(-uKc*t)+W*L*I*max(ray,.25); gl_FragColor=vec4(max(c,0.),1.); }`;
/* ---------- bubbles and drifting specks ---------- */
const Q_FS = /* glsl */`uniform sampler2D uDepth; uniform vec4 uNFR; float behind(float z){ float d=texture2D(uDepth,gl_FragCoord.xy/uNFR.zw).r; float s=d>=1.?1e4:uNFR.x*uNFR.y/(uNFR.y-d*(uNFR.y-uNFR.x)); return s-z; }`;
const N_VS = /* glsl */`precision highp float; uniform vec3 uCam; uniform float uTime,uPx; varying float vZ,vA; void main(){ vec3 q=position*44.+vec3(sin(uTime*.21+position.z*40.),uTime*-.06,cos(uTime*.17+position.x*40.))*.5; vec3 r=mod(q-mod(uCam,44.),44.)-22.; vec4 v=viewMatrix*vec4(r,0.); v.w=1.; float d=length(r); vZ=-v.z; float s=(.014+.026*fract(position.x*91.))*uPx/max(vZ,.2); vA=min(s*s/2.2,1.)*smoothstep(22.,12.,d)*smoothstep(.8,2.5,d); gl_PointSize=clamp(s,1.5,9.); gl_Position=projectionMatrix*v; if(vZ<.4) gl_Position=vec4(2.,2.,2.,1.); }`;
const N_FS = /* glsl */`precision highp float; ${Q_FS} uniform vec3 uCol; varying float vZ,vA; void main(){ if(behind(vZ)<0.) discard; float f=1.-length(gl_PointCoord*2.-1.); if(f<0.) discard; gl_FragColor=vec4(uCol*vA*min(f*2.,1.),0.); }`;
const B_VS = /* glsl */`precision highp float; attribute vec2 aS; uniform float uPx; varying float vZ,vA; void main(){ vec4 v=modelViewMatrix*vec4(position,1.); vZ=-v.z; float s=aS.x*2.*uPx/max(vZ,.2); vA=aS.y*min(s/2.,1.)*exp(-vZ*.022); gl_PointSize=clamp(s,2.,120.); gl_Position=projectionMatrix*v; if(vZ<.5||aS.y<=0.) gl_Position=vec4(2.,2.,2.,1.); }`;
const B_FS = /* glsl */`precision highp float; ${Q_FS} uniform vec3 uCol; varying float vZ,vA; void main(){ if(behind(vZ)<0.) discard; vec2 q=gl_PointCoord*2.-1.; float r=length(q); if(r>1.) discard; float e=smoothstep(.55,.95,r)*smoothstep(1.,.93,r), h=smoothstep(.34,.0,length(q-vec2(-.34,-.40))), a=(e*.75+.10)*vA; gl_FragColor=vec4(uCol*(e*1.5+h*2.6+.12)*vA,a*.45); }`;

const TIME = { golden: [1, [1.06, .98, .88]], day: [1.12, [1, 1, 1]], morning: [.92, [1.02, .98, .92]], sunset: [.66, [1.1, .86, .74]], dusk: [.20, [.75, .9, 1.25]] };
const CORAL = [[.95, .32, .22], [.98, .55, .12], [.86, .22, .46], [.62, .30, .78], [.95, .78, .22], [.30, .62, .42], [.92, .48, .52], [.22, .46, .78], [.85, .70, .55]];

export class Seascape {
  constructor(engine, world) {
    const q = this.q = LEVEL[engine.qn], U = engine.u, v = (x) => ({ value: x }); this.engine = engine; this.world = world; this.bed = world.sea; this.chunks = new Map(); this.todo = []; this.dirty = false; this.anchor = new V3(1e9, 0, 0); this.sim = null; this.tick = 0;
    const u = this.u = { ...U, uKd: v(new V3(.0155, .0080, .0062)), uKc: v(new V3(.0170, .0076, .0063)), uKw: v(new V3(.0160, .0066, .0050)), uSeaL: v(new V3()), uSeaA: v(new V3()), uSeaW: v(new V3()), uSeaSun: v(new V3(0, 1, 0)), uSeaT: v(1), uLampP: v(new V3()), uLampD: v(new V3(0, 0, -1)), uLampI: v(0), uAir: v(0), uGlow: v(0), uPl: v(new V3()), uPv: v(new V3()), uSkyX: v(1) };
    this.scene = new THREE.Scene(); this.life = new THREE.Scene(); this.post = new THREE.Scene(); for (const s of [this.scene, this.life, this.post]) s.matrixWorldAutoUpdate = true;
    const mk = (vs, fs, un = {}, d = {}) => new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: '#define FRAG\n' + fs, uniforms: { ...u, ...un }, defines: d, side: THREE.DoubleSide });
    this.tMat = mk(T_VS, T_FS); this.tMat.side = THREE.FrontSide; const n = q.n + 1, I = []; for (let y = 0; y < q.n; y++) for (let x = 0; x < q.n; x++) { const a = y * n + x; (x + y) & 1 ? I.push(a, a + n, a + 1, a + 1, a + n, a + n + 1) : I.push(a, a + n, a + n + 1, a, a + n + 1, a + 1); } this.index = new THREE.BufferAttribute(new Uint16Array(I), 1);
    // surface
    const sg = new THREE.CircleGeometry(1300, 48); sg.rotateX(PI / 2); this.top = new THREE.Mesh(sg, mk(S_VS, S_FS)); this.top.frustumCulled = false; this.scene.add(this.top);
    // instanced growth. far: how far away it is still drawn
    this.kinds = {}; for (const [k, sway, far] of [['staghorn', 0, 0], ['table', 0, 0], ['brain', 0, 0], ['sponge', .1, 0], ['fan', .5, 0], ['anemone', .22, 0], ['grass', .35, 0], ['star', 0, 0], ['kelp', 1.6, 1], ['rock', 0, 1], ['arch', 0, 1]]) {
      const base = GROW[k](q.hi || k === 'arch'), g = new THREE.InstancedBufferGeometry(); g.index = base.index; for (const a of ['position', 'normal', 'aB']) g.setAttribute(a, base.attributes[a]); const m = new THREE.Mesh(g, mk(I_VS, I_FS, { uSway: v(sway), uFar: v(far ? q.R : q.small) }, k === 'rock' || k === 'arch' ? { ROCK: 1 } : {})); m.frustumCulled = false; m.visible = false; this.scene.add(m); this.kinds[k] = { m, g, far, cap: 0, buf: null };
    }
    // fish
    { const base = fishShape(), g = new THREE.InstancedBufferGeometry(); g.index = base.index; for (const a of ['position', 'normal', 'aB']) g.setAttribute(a, base.attributes[a]); const N = q.fish, S = new Float32Array(N * 4), K = new Float32Array(N), share = [5, 5, 1, 1, 1, 1, 1, 1, 1, 2, 2, 1], sum = share.reduce((a, b) => a + b); let i = 0; share.forEach((s, k) => { const e = k === 11 ? N : min(N, i + Math.round(N * s / sum)); for (; i < e; i++) { S.set([random(), random(), random(), random()], i * 4); K[i] = k; } }); g.setAttribute('iS', new THREE.InstancedBufferAttribute(S, 4)); g.setAttribute('iK', new THREE.InstancedBufferAttribute(K, 1)); g.instanceCount = N; const V4 = () => Array.from({ length: 12 }, () => new THREE.Vector4());
      this.fu = { uSc: v(V4()), uSv: v(V4()), uSd: v(V4()), uSk: v(V4()) }; this.fish = new THREE.Mesh(g, mk(F_VS, F_FS, this.fu)); this.fish.frustumCulled = false; this.scene.add(this.fish); this.schools = Array.from({ length: 12 }, (_, k) => ({ k, type: k < 2 ? 'bait' : k < 9 ? 'reef' : 'run', x: 1e9, y: 0, z: 0, hd: random() * TAU, w: random() * 9, wait: 0 })); }
    // specks and bubbles
    const pm = (vs, fs, add) => new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms: { uCam: U.uCam, uTime: U.uTime, uDepth: v(null), uNFR: v(new THREE.Vector4()), uPx: v(600), uCol: v(new V3(.3, .5, .55)) }, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: add ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor });
    { const g = new THREE.BufferGeometry(), P = new Float32Array(q.snow * 3).map(() => random()); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); this.snow = new THREE.Points(g, pm(N_VS, N_FS, true)); this.snow.frustumCulled = false; this.post.add(this.snow); }
    { const N = q.bub, g = new THREE.BufferGeometry(); this.bp = new Float32Array(N * 3); this.bs = new Float32Array(N * 2); this.bv = new Float32Array(N * 5); this.bw = new Float64Array(N * 3); g.setAttribute('position', new THREE.BufferAttribute(this.bp, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('aS', new THREE.BufferAttribute(this.bs, 2).setUsage(THREE.DynamicDrawUsage)); this.bub = new THREE.Points(g, pm(B_VS, B_FS, false)); this.bub.frustumCulled = false; this.post.add(this.bub); this.bi = 0; this.emit = 0; }
    this.herd = new Map(); this.m4 = new THREE.Matrix4(); this.sv = new V3(); this.v = new V3();
  }

  attach(sim) {
    this.simRef = sim; sim.on('splash', (p, s, k) => { if (sim.sea) this.burst(p.x, min(p.y, -.4), p.z, k === 'in' ? 40 * s : 40 * s, k === 'in' ? 3.0 : 2, k === 'in' ? sim.player.vel : null); });
    sim.on('bump', (p) => { for (let i = 0; i < 16; i++) this.bubble(p.x + (random() - .5) * 3, p.y - 1, p.z + (random() - .5) * 3, (random() - .5) * 3, 1, (random() - .5) * 3, .05 + random() * .1); });
  }
  bubble(x, y, z, vx, vy, vz, r, life = 3.5) { const i = this.bi = (this.bi + 1) % this.q.bub; this.bw.set([x, y, z], i * 3); this.bv.set([vx, vy, vz, r, life], i * 5); this.bs[i * 2] = r; this.bs[i * 2 + 1] = 1; }
  burst(x, y, z, n, r, vel) { n = min(n, this.q.bub * .6); for (let i = 0; i < n; i++) { const a = random() * TAU, d = r * sqrt(random()), k = vel ? random() * .32 : 0; this.bubble(x + cos(a) * d + (vel ? vel.x * k * .3 : 0), y - random() * 2 + (vel ? vel.y * k * .3 : 0), z + sin(a) * d + (vel ? vel.z * k * .3 : 0), cos(a) * 2 + (vel ? vel.x * k : 0), (vel ? vel.y * k : -2) - random() * 2, sin(a) * 2 + (vel ? vel.z * k : 0), .06 + random() ** 2 * .34, 2 + random() * 3); } }

  /* ---------- floor ---------- */
  _build(i, j) {
    const n = this.q.n, N = n + 1, s = CH / n, ox = i * CH, oz = j * CH, H = new Float32Array((N + 2) * (N + 2)), B = this.bed; let lo = 0; for (let y = -1; y <= N; y++) for (let x = -1; x <= N; x++) { const h = min(B.bedAt(ox + x * s, oz + y * s), 9); H[(y + 1) * (N + 2) + x + 1] = h; lo = min(lo, h); }
    const P = new Float32Array(N * N * 3), Nn = new Float32Array(N * N * 3), M = new Float32Array(N * N * 2), W = N + 2; for (let y = 0, k = 0; y < N; y++) for (let x = 0; x < N; x++, k++) {
      const q = (y + 1) * W + x + 1, h = H[q], dx = (H[q - 1] - H[q + 1]) / (2 * s), dz = (H[q - W] - H[q + W]) / (2 * s), l = 1 / hypot(dx, 1, dz); P[k * 3] = x * s; P[k * 3 + 1] = h; P[k * 3 + 2] = y * s; Nn[k * 3] = dx * l; Nn[k * 3 + 1] = l; Nn[k * 3 + 2] = dz * l;
      M[k * 2] = B.reef(ox + x * s, oz + y * s, h); M[k * 2 + 1] = clamp(.86 + (h - (H[q - 1] + H[q + 1] + H[q - W] + H[q + W]) / 4) * .55 / s * 2, .35, 1.1);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(Nn, 3)); g.setAttribute('aM', new THREE.BufferAttribute(M, 2)); g.setIndex(this.index); let hi = -1e9; for (let k = 1; k < P.length; k += 3) hi = max(hi, P[k]); g.boundingSphere = new THREE.Sphere(new V3(CH / 2, (lo + hi) / 2, CH / 2), hypot(CH * .71, (hi - lo) / 2));
    const m = new THREE.Mesh(g, this.tMat); m.position.set(ox, 0, oz); this.scene.add(m); return { i, j, m, lo, hi, L: this._grow(i, j, H, W, s, n), rev: B.rev };
  }
  /** What stands on one piece of floor. Twelve numbers each: place, size, turn, tilt, seed, colour, height. */
  _grow(i, j, H, W, s, n) {
    const L = {}, ox = i * CH, oz = j * CH, put = (k, x, y, z, sc, yaw, nx, nz, sd, c, h) => (L[k] ||= []).push(x, y, z, sc, yaw, nx, nz, sd, c[0], c[1], c[2], h), B = this.bed;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (const r of B.rocksIn(i * 2 + a, j * 2 + b)) put('rock', r.x, r.y, r.z, r.r, r.yaw, 0, 0, r.seed, [1, 1, 1], r.sy);
    for (let a = floor(ox / 230); a <= floor((ox + CH) / 230); a++) for (let b = floor(oz / 230); b <= floor((oz + CH) / 230); b++) { const r = B.archIn(a, b); if (r && floor(r.x / CH) === i && floor(r.z / CH) === j) put('arch', r.x, r.y, r.z, r.R, r.yaw, 0, 0, r.seed, [1, 1, 1], 1); }
    for (let k = 0; k < this.q.coral; k++) {
      const R = (e) => rnd(i * 17 + k, j * 31 + e * 7, e + 300), fx = R(1), fz = R(2), x = ox + fx * CH, z = oz + fz * CH, gx = min(floor(fx * n), n - 1), gz = min(floor(fz * n), n - 1), u = fx * n - gx, w = fz * n - gz, q = (gz + 1) * W + gx + 1, h0 = H[q], h1 = H[q + 1], h2 = H[q + W], h3 = H[q + W + 1], y = (h0 * (1 - u) + h1 * u) * (1 - w) + (h2 * (1 - u) + h3 * u) * w; if (y > -3.5) continue;
      const dx = (h0 - h1 + h2 - h3) / 2 / s, dz = (h0 - h2 + h1 - h3) / 2 / s, l = 1 / hypot(dx, 1, dz), nx = dx * l * .75, nz = dz * l * .75, reef = B.reef(x, z, y), a = R(3), c = R(4), yaw = R(5) * TAU, sd = R(6), sz = R(7);
      if (y < -7 && y > -27 && l > .7 && k % 4 === 0 && vn(x / 85 + 60, z / 85) > .54) { const h = min(-y - 1.2, 11 + 13 * sz); put('kelp', x, y - .2, z, 1 + sz * .6, yaw, 0, 0, sd, [1, 1, 1], h / (1 + sz * .6)); continue; }
      if (a < reef * 1.3) {
        const clump = vn(x / 17 + 9, z / 17 + 31), t = clump * .75 + c * .25, col = CORAL[floor((vn(x / 11, z / 11 + 77) * .7 + R(8) * .3) * 8.99)];
        if (t < .33) put('staghorn', x, y, z, 1.3 + sz * 2.1, yaw, nx, nz, sd, col, .8 + R(9) * .4); else if (t < .45) put('table', x, y, z, 1.6 + sz * 2.8, yaw, nx * .4, nz * .4, sd, col, .7 + R(9) * .5); else if (t < .56) put('brain', x, y, z, 1.2 + sz * sz * 4, yaw, nx, nz, sd, col, .75 + R(9) * .3); else if (t < .66) put('sponge', x, y, z, 1.1 + sz * 1.8, yaw, nx, nz, sd, col, 1); else if (t < .80) put('fan', x, y, z, 1.4 + sz * 2.2, yaw, nx * .6, nz * .6, sd, col, 1.1); else put('anemone', x, y, z, 1 + sz * 2, yaw, nx, nz, sd, col, 1);
      } else if (y > -30 && l > .86 && a > .4) { if (vn(x / 46 + 13, z / 46) > .5) put('grass', x, y, z, .9 + sz * 1.3, yaw, nx, nz, sd, [.16 + c * .1, .34 + sd * .1, .08], 1); else if (c < .10) put('star', x, y + .05, z, .5 + sz * .5, yaw, nx, nz, sd, c < .05 ? [.92, .36, .08] : [.52, .16, .55], 1); }
      else if (y < -62 && a < .16) c < .55 ? put('anemone', x, y, z, .9 + sz * 1.6, yaw, nx, nz, sd, [[.35, .85, 1], [.55, 1, .5], [1, .45, .9], [1, .8, .35]][floor(sd * 3.99)], 1) : put('sponge', x, y, z, 1.4 + sz * 2.4, yaw, nx, nz, sd, [.82, .78, .58], 1);     // glass sponges, and glowing anemones in the dark
    }
    for (const k in L) L[k] = new Float64Array(L[k]); return L;
  }
  /** Build what is missing near (x, z), nearest first, for about `ms` milliseconds. Returns how much is left. */
  _stream(x, z, ms) {
    const R = this.q.R, ci = floor(x / CH), cj = floor(z / CH), r = Math.ceil(R / CH); if (!this.bed.ensure(x, z, R + 200)) return 99;
    if (this.ci !== ci || this.cj !== cj || this.rev !== this.bed.rev || !this.todo.length && this.left) {
      this.ci = ci; this.cj = cj; this.rev = this.bed.rev; this.dirty = true; this.todo.length = 0; for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const d = hypot(a, b) * CH; if (d > R + CH * .4) continue; const k = (ci + a) * 100000 + cj + b, c = this.chunks.get(k); if (!c || c.rev !== this.bed.rev) this.todo.push({ i: ci + a, j: cj + b, k, d }); } this.todo.sort((a, b) => b.d - a.d);
      for (const [k, c] of this.chunks) if (hypot(c.i - ci, c.j - cj) * CH > R + CH * 1.6) { this.scene.remove(c.m); c.m.geometry.dispose(); this.chunks.delete(k); }
    }
    const t0 = performance.now(); while (this.todo.length && performance.now() - t0 < ms) { const t = this.todo.pop(), o = this.chunks.get(t.k); if (o) { this.scene.remove(o.m); o.m.geometry.dispose(); } this.chunks.set(t.k, this._build(t.i, t.j)); this.dirty = true; } this.left = this.todo.length; return this.left;
  }
  _gather(x, z) {
    this.dirty = false; const A = this.anchor.set(floor(x / 512) * 512, 0, floor(z / 512) * 512), near = this.q.small + CH * .72;
    for (const k in this.kinds) {
      const K = this.kinds[k]; let n = 0; const use = []; for (const c of this.chunks.values()) { const l = c.L[k]; if (!l) continue; const d = hypot((c.i + .5) * CH - x, (c.j + .5) * CH - z), rock = k === 'rock' || k === 'arch'; if (!K.far && d > near) continue; const st = rock || d < 95 ? 12 : 24; use.push([l, st]); n += Math.ceil(l.length / st); }     // every other plant in the haze further out
      if (n > K.cap || !K.buf) { K.cap = Math.ceil(max(n * 1.4, 32)); K.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(K.cap * 12), 12, 1); K.buf.setUsage(THREE.DynamicDrawUsage); ['iP', 'iQ', 'iC'].forEach((a, i) => K.g.setAttribute(a, new THREE.InterleavedBufferAttribute(K.buf, 4, i * 4))); K.g._maxInstanceCount = undefined; }
      const B = K.buf.array; let w = 0; for (const [l, st] of use) for (let i = 0; i < l.length; i += st) { B[w] = l[i] - A.x; B[w + 1] = l[i + 1]; B[w + 2] = l[i + 2] - A.z; for (let e = 3; e < 12; e++) B[w + e] = l[i + e]; w += 12; } K.buf.clearUpdateRanges(); K.buf.addUpdateRange(0, w); K.buf.needsUpdate = true; K.g.instanceCount = n; K.m.visible = n > 0; K.m.position.copy(A);
    }
  }
  /** While the loading screen is up. */
  prepare(x, z) { return this._stream(x, z, 24); }

  /* ---------- per frame ---------- */
  update(dt, sim, cam) {
    const p = sim.player, on = this.on = !!sim.sea; if (!on) { this.life.visible = false; return; } this.wet = this.engine.under; this.t = (this.t || 0) + dt;
    const u = this.u, C = cam.position; if (p.wet || p.pos.y < 500) { const f = min(p.speed * .6, 40), a = p.ax; this._stream(p.pos.x + a[6] * f, p.pos.z + a[8] * f, p.wet ? 3.5 : 2.5); if (this.dirty && (this.tick++ % 4 === 0 || !this.left)) this._gather(p.pos.x, p.pos.z); }
    this._animals(sim, C); if (!this.wet) { this._bubbles(dt, C); return; }
    // the sun as seen from below, and how strong it is
    const E = this.engine, [k, c] = TIME[E.timeName] || TIME.golden, cl = 1 - .35 * smooth(.45, .75, E.u.uCover.value), s = E.u.uSunDir.value, su = u.uSeaSun.value.set(s.x * .75, 0, s.z * .75), h = su.length(); if (h > .6) su.multiplyScalar(.6 / h); su.y = sqrt(1 - su.x * su.x - su.z * su.z);
    u.uSeaT.value = k * cl; u.uSeaL.value.set(c[0], c[1], c[2]).multiplyScalar(3.1 * k * cl); u.uSeaA.value.set(.62, .98, 1.12).multiplyScalar(.62 * k); u.uSeaW.value.set(.022 * c[0], .265 * c[1], .420 * c[2]).multiplyScalar(k); u.uSkyX.value = E.exposure0 * .9;
    const dep = max(-p.pos.y, 0), dark = 1 - exp(-dep * .0118) * k; u.uGlow.value = smooth(.45, .9, dark); u.uLampI.value = 2.6 * smooth(.28, .75, dark) + .5; u.uLampP.value.set(p.ax[6], p.ax[7], p.ax[8]).multiplyScalar(4.4).add(p.pos).sub(C); u.uLampD.value.set(p.ax[6], p.ax[7] - .06, p.ax[8]).normalize(); this.dark = dark; u.uPl.value.copy(p.pos).sub(C);
    this.top.position.set(C.x, 0, C.z); this._schools(dt, p, C); this._bubbles(dt, C, p.wet ? p : null);
  }
  _animals(sim, C) {
    const by = new Map(); for (const a of sim.sea.list) if (a.g.placed && a.pos.distanceToSquared(C) < (this.wet ? 1.3e5 : 9e6) && (this.wet || a.pos.y > -a.K.len * .7)) { let l = by.get(a.kind); if (!l) by.set(a.kind, l = []); l.push(a); }
    this.life.visible = by.size > 0; const ax = floor(C.x / 256) * 256, az = floor(C.z / 256) * 256;
    for (const [k, h] of this.herd) if (!by.has(k)) h.m.visible = false;
    for (const [k, l] of by) {
      const h = this._herd(k);
      const m = h.m; m.visible = true; m.position.set(ax, 0, az); m.count = min(l.length, 24); for (let i = 0; i < m.count; i++) { const a = l[i]; this.v.copy(a.pos); this.v.x -= ax; this.v.z -= az; m.setMatrixAt(i, this.m4.compose(this.v, a.quat, this.sv.setScalar(a.size))); h.iA.setXYZW(i, a.ph, a.bend, a.seed, a.leap === 1 ? 1.5 : 1); } m.instanceMatrix.needsUpdate = h.iA.needsUpdate = true;
    }
  }
  _herd(k) {
    let h = this.herd.get(k); if (!h) { const S = animalShape(k, this.q.hi), cap = 24, m = new THREE.InstancedMesh(S.geo, new THREE.ShaderMaterial({ vertexShader: A_VS, fragmentShader: '#define FRAG\n' + A_FS, uniforms: { ...this.u, uL: { value: S.L } }, defines: { MODE: S.mode, SKIN: S.skin }, side: THREE.DoubleSide }), cap), iA = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); iA.setUsage(THREE.DynamicDrawUsage); S.geo.setAttribute('iA', iA); m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.life.add(m); h = { m, iA }; this.herd.set(k, h); } return h;
  }
  /** Compile every shader while the loading screen is up, so the first dive does not stutter. */
  warm(r, cam) { if (this.warmed) return; this.warmed = true; for (const k in KINDS) this._herd(k); for (const s of [this.scene, this.life, this.post]) r.compile(s, cam); }
  _schools(dt, p, C) {
    const f = this.fu; for (const s of this.schools) {
      const far = hypot(s.x - p.pos.x, s.z - p.pos.z); s.wait -= dt;
      if (far > 190 && s.wait <= 0) { // a new school ahead, faded by the haze
        s.wait = .6; s.ok = false; const first = s.x > 1e8, b = p.heading + (random() - .5) * (first ? 5 : 2.2), r = first ? 25 + random() * 120 : 125 + random() * 50, x = p.pos.x + sin(b) * r, z = p.pos.z - cos(b) * r, y = this.bed.bedAt(x, z); if (y > -10 || (s.type === 'reef' && (this.bed.reef(x, z, y) < .25 || abs(y - p.pos.y) > 90))) { if (first) s.wait = .1; } else {
          s.x = x; s.z = z; s.hd = b + (random() - .5) * 3; s.ok = true; const c = s.type === 'bait' ? [.62, .68, .70] : s.type === 'run' ? [.50, .56, .57] : [[1, .50, .05], [.98, .80, .10], [.12, .32, .95], [.95, .22, .30], [.72, .30, .85], [1, .42, .12], [.25, .80, .75]][floor(random() * 6.99)]; s.r = s.type === 'bait' ? 7 + random() * 4 : s.type === 'reef' ? 5 + random() * 5 : 7; s.h = s.type === 'bait' ? 10 : s.type === 'reef' ? 3.6 : 4; s.sz = s.type === 'bait' ? .34 : s.type === 'reef' ? .42 + random() * .35 : .95; f.uSk.value[s.k].set(c[0], c[1], c[2], s.sz); const up = -y; s.up = s.type === 'reef' ? 2.6 + random() * 2 : min(up * .45, 14 + random() * 20); s.y = clamp(s.type === 'reef' ? y + s.up : p.pos.y + (random() - .5) * 20, y + 5, -7);
        }
      }
      if (s.x > 1e8) { f.uSk.value[s.k].w = 0; continue; } s.hd += sin(this.t * .23 + s.w) * .22 * dt; const V = s.type === 'run' ? 5 : s.type === 'bait' ? 1.2 : .5, vx = sin(s.hd) * V, vz = -cos(s.hd) * V; s.x += vx * dt; s.z += vz * dt; if (this.tick % 3 === s.k % 3 || !s.by) s.by = this.bed.bedAt(s.x, s.z); const y = s.type === 'reef' ? s.by + s.up : clamp(s.y, s.by + 5 + s.h * .5, -s.h * .6 - 1.5); s.y += (y - s.y) * min(1, dt * 1.5);
      f.uSc.value[s.k].set(s.x - C.x, s.y - C.y, s.z - C.z, s.r); f.uSv.value[s.k].set(vx, 0, vz, 0); f.uSd.value[s.k].set(s.h, s.type === 'run' ? 1.9 : 1, s.type === 'bait' ? .42 : s.type === 'reef' ? .16 : .10, 0);
    }
    this.fish.position.copy(C);
  }
  _bubbles(dt, C, p) {
    const n = this.q.bub; if (p && dt > 0) { this.emit += dt * (4 + 70 * p.throttle * min(1, p.speed / 30) + max(0, p.speed - 60) * 3); while (this.emit > 1) { this.emit -= 1; const s = random() < .5 ? 1 : -1, a = p.ax, o = 4.6 + random() * p.speed * dt, e = s * .55 + (random() - .5) * .3, g = (random() - .5) * .4; this.bubble(p.pos.x - a[6] * o + a[0] * e + a[3] * g, p.pos.y - a[7] * o + a[1] * e + a[4] * g, p.pos.z - a[8] * o + a[2] * e + a[5] * g, p.vel.x * .25 + (random() - .5) * 2, p.vel.y * .25 + (random() - .5) * 2, p.vel.z * .25 + (random() - .5) * 2, .025 + random() ** 3 * .13, 1.6 + random() * 1.6); } }
    const W = this.bw, V = this.bv, S = this.bs, P = this.bp, k = exp(-dt * 2.4); for (let i = 0; i < n; i++) { if (S[i * 2 + 1] <= 0) continue; const j = i * 3, e = i * 5; V[e + 4] -= dt; V[e] *= k; V[e + 1] = V[e + 1] * k + dt * (6 + V[e + 3] * 9); V[e + 2] *= k; W[j] += V[e] * dt + sin(this.t * 7 + i) * .012; W[j + 1] += V[e + 1] * dt; W[j + 2] += V[e + 2] * dt; S[i * 2 + 1] = W[j + 1] > -.1 ? 0 : clamp(V[e + 4] * 1.5, 0, 1); P[j] = W[j] - C.x; P[j + 1] = W[j + 1] - C.y; P[j + 2] = W[j + 2] - C.z; }
    this.bub.position.copy(C); this.bub.geometry.attributes.position.needsUpdate = this.bub.geometry.attributes.aS.needsUpdate = true;
  }
  /** Depth texture and colours for the specks and bubbles, which are drawn after the haze. */
  setPost(depth, cam, w, h) { const l = this.u, T = exp(cam.position.y * .009), px = h * .5 * cam.projectionMatrix.elements[5]; for (const m of [this.snow.material, this.bub.material]) { const u = m.uniforms; u.uDepth.value = depth; u.uNFR.value.set(cam.near, cam.far, w, h); u.uPx.value = px; } const L = l.uSeaT.value * T + .10; this.snow.material.uniforms.uCol.value.set(.20 * L, .34 * L, .36 * L); this.bub.material.uniforms.uCol.value.set(.42 * L, .80 * L, .90 * L); }
  dispose() { for (const c of this.chunks.values()) c.m.geometry.dispose(); this.chunks.clear(); for (const s of [this.scene, this.life, this.post]) s.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); }
}

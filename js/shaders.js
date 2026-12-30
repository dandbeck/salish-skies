// Shared GLSL used by every lit surface, so terrain, water, buildings and clouds agree on light and air.
export const COMMON = /* glsl */`
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;
#define PI 3.14159265
uniform vec3 uCam, uSunDir, uSunE, uSkyE;
uniform sampler2D uSky, uWeather, uShadeH, uNoise;
uniform float uTime, uCover, uMie, uNight, uDip, uDipT, uHi, uExpo, uStar;   // uDip: how far the horizon drops below level (0 low down), uDipT: the same without the fade, uHi: 0 low, 1 above 16 km
const float RE = 6371000.0;
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6);
const float HR = 8000.0, HM = 1100.0;
const float CB = 1500.0, CT = 2800.0;
float sat(float x){ return clamp(x,0.,1.); }
vec3 dec(vec3 v){ return pow(v, vec3(2.2))*0.9; }
float hash12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 hash22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
vec2 skyUV(vec3 d){
  float az = atan(d.x,-d.z)-atan(uSunDir.x,-uSunDir.z);
  float e = asin(clamp(d.y,-1.,1.))+uDip, el = e/(PI*.5+sign(e)*uDip);
  return vec2(fract(az/(2.*PI)+1.), .5+.5*sign(el)*sqrt(abs(el)));
}
vec3 sky(vec3 d){ vec3 c=textureLod(uSky, skyUV(d), 0.).rgb; float k=smoothstep(.93,.998,d.y);
  if(k>0.) c=mix(c,.25*(c+textureLod(uSky,skyUV(vec3(-d.x,d.yz)*vec3(1.,1.,-1.)),0.).rgb+textureLod(uSky,skyUV(vec3(d.z,d.y,-d.x)),0.).rgb+textureLod(uSky,skyUV(vec3(-d.z,d.y,d.x)),0.).rgb),k); return c; }   // no pinwheel straight up
// optical depth of an exponential atmosphere along a segment
float od(float h0, float dy, float t, float H){
  float a = exp(-max(h0,0.)/H);
  float k = dy*t/H;
  return abs(k)<1e-3 ? a*t : a*t*(1.-exp(-clamp(k,-60.,60.)))/k;
}
vec3 airTau(float h0, float dy, float t){ return BR*od(h0,dy,t,HR) + vec3(uMie*1.1)*od(h0,dy,t,HM); }
// aerial perspective: energy-consistent with the sky at infinity
vec3 aerial(vec3 col, vec3 dir, float t, float shaft){
  float dy = dir.y;
  vec3 T = exp(-airTau(uCam.y, dy, t));
  vec3 hd = normalize(vec3(dir.x, max(dir.y, .012), dir.z));
  vec3 Tinf = exp(-airTau(uCam.y, hd.y, 4e5));
  vec3 J = sky(hd)/max(1.-Tinf, vec3(.03));
  return col*T + J*(1.-T)*shaft;
}
float weather(vec2 xz){
  vec2 p = xz + vec2(uTime*9., uTime*3.);
  float a = texture(uWeather, p/52000.).r, b = texture(uWeather, p/17300.+.37).g;
  return sat((a*.62+b*.5) - (1.-uCover));
}
float cloudShadow(vec3 p){
  if(p.y>CT-200.) return 1.;
  float el = max(uSunDir.y,.07);
  vec2 q = p.xz + uSunDir.xz/el*(1950.-p.y);
  float w = weather(q);
  return mix(1., .16, smoothstep(.05,.26,w)) ;
}
// height below which a point is in mountain shadow
float hillShadow(vec3 p){
  vec2 uv = p.xz/163840.+.5;
  if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.)))) return 1.;
  float c = texture(uShadeH, uv).r;
  return smoothstep(-45., 55., p.y-c+20.);
}
#if defined(USE_SM) && defined(FRAG)
uniform sampler2D uSM; uniform mat4 uSMat; uniform float uSMon;
float shadowMap(vec3 rel, vec3 n){
  if(uSMon<.5) return 1.;
  vec4 s = uSMat*vec4(rel+n*.9,1.); vec3 c=s.xyz*.5+.5;
  vec2 e = abs(s.xy); float edge = max(e.x,e.y);
  if(edge>.98||c.z>1.) return 1.;
  float r=0.; vec2 px=vec2(1./2048.);
  float a = hash12(gl_FragCoord.xy)*6.283; vec2 rt=vec2(cos(a),sin(a));
  for(int i=0;i<4;i++){ vec2 o = i==0?rt:i==1?-rt:i==2?vec2(-rt.y,rt.x)*.6:vec2(rt.y,-rt.x)*.6;
    r += step(c.z-.0012, texture(uSM,c.xy+o*px*1.3).r); }
  return mix(r*.25, 1., smoothstep(.85,.98,edge));
}
#else
float shadowMap(vec3 rel, vec3 n){ return 1.; }
#endif
vec3 ambient(vec3 n){ return mix(uSkyE*vec3(.42,.44,.40), uSkyE, n.y*.5+.5); }
`;

export const FSQ = /* glsl */`
varying vec2 vUv;
void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;

// single scattering + cheap multi-scatter term, baked to a small lat-long texture
export const SKY_LUT = /* glsl */`
varying vec2 vUv; uniform float uSunI;
vec2 ray(vec3 o, vec3 d, float r){ float b=dot(o,d), c=dot(o,o)-r*r, q=b*b-c; if(q<0.) return vec2(-1.); q=sqrt(q); return vec2(-b-q,-b+q); }
void main(){
  float v=vUv.y*2.-1.; float el=sign(v)*v*v*(PI*.5+sign(v)*uDip)-uDip; float az=vUv.x*2.*PI+atan(uSunDir.x,-uSunDir.z);
  vec3 d=vec3(sin(az)*cos(el), sin(el), -cos(az)*cos(el));
  const float RG=6360e3, RT=6440e3;
  vec3 o=vec3(0., RG+max(uCam.y,2.)+30., 0.);
  vec2 at=ray(o,d,RT); float t0=max(at.x,0.), t1=at.y; vec2 g=ray(o,d,RG); bool gnd=g.x>0.; if(gnd) t1=min(t1,g.x); if(t1<=0.){ gl_FragColor=vec4(0.,0.,0.,1.); return; }
  float mu=dot(d,uSunDir);
  float pr=3./(16.*PI)*(1.+mu*mu);
  float G=.78, pm=3./(8.*PI)*((1.-G*G)*(1.+mu*mu))/((2.+G*G)*pow(1.+G*G-2.*G*mu,1.5));
  vec3 tr=vec3(0.), L=vec3(0.), Lm=vec3(0.), MS=vec3(0.);
  const int N=24; float prev=t0;
  for(int i=0;i<N;i++){
    float f=(float(i)+1.)/float(N); float tt=t0+(t1-t0)*mix(f*f,gnd?1.-(1.-f)*(1.-f):f,uHi); float dt=tt-prev; vec3 p=o+d*(prev+dt*.5); prev=tt;
    float h=max(length(p)-RG,0.);
    float dr=exp(-h/HR), dm=exp(-h/HM), oz=max(0.,1.-abs(h-25e3)/15e3);
    vec3 ext=BR*dr+vec3(uMie*1.1)*dm+vec3(.65e-6,1.88e-6,.085e-6)*oz;
    vec3 T=exp(-(tr+ext*dt*.5)); tr+=ext*dt;
    float tl=ray(p,uSunDir,RT).y; vec2 gs=ray(p,uSunDir,RG);
    float vis = smoothstep(-.09,.0,dot(normalize(p),uSunDir)+sqrt(max(0.,2.*h/RG)));
    vec3 sl=vec3(0.); float ps=0.;
    for(int j=0;j<6;j++){ float fj=(float(j)+1.)/6.; float tj=tl*fj*fj; float dj=tj-ps; float hh=max(length(p+uSunDir*(ps+dj*.5))-RG,0.); ps=tj;
      sl+=(BR*exp(-hh/HR)+vec3(uMie*1.1)*exp(-hh/HM)+vec3(.65e-6,1.88e-6,.085e-6)*max(0.,1.-abs(hh-25e3)/15e3))*dj; }
    vec3 TS=exp(-sl)*vis;
    L+=T*TS*BR*dr*dt; Lm+=T*TS*uMie*dm*dt;
    MS+=T*(BR*dr+uMie*dm)*dt*exp(-sl*.35)*mix(mix(.35,.08,uHi),1.,vis)*smoothstep(-.18,.12,mix(uSunDir.y,dot(normalize(p),uSunDir),uHi));
  }
  vec3 c=uSunI*(L*pr+Lm*pm+MS*.028);
  c+=vec3(.0006,.0011,.0022)*2.*(1.-uHi*.97);
  gl_FragColor=vec4(min(c,vec3(60.)),1.);
}`;

export const NOISE3 = /* glsl */`
precision highp float; varying vec2 vUv; uniform float uZ;
vec3 h3(vec3 p, float n){ p=mod(p,n); p=fract(p*vec3(.1031,.1030,.0973)+.013); p+=dot(p,p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
float worley(vec3 p, float n){ p*=n; vec3 i=floor(p), f=fract(p); float m=1.; for(int x=-1;x<2;x++)for(int y=-1;y<2;y++)for(int z=-1;z<2;z++){ vec3 g=vec3(x,y,z); vec3 r=g+h3(i+g,n)-f; m=min(m,dot(r,r)); } return 1.-sqrt(m); }
float vn(vec3 p,float n){ p*=n; vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); 
 #define H(a) h3(i+a,n).x
 return mix(mix(mix(H(vec3(0,0,0)),H(vec3(1,0,0)),f.x),mix(H(vec3(0,1,0)),H(vec3(1,1,0)),f.x),f.y),mix(mix(H(vec3(0,0,1)),H(vec3(1,0,1)),f.x),mix(H(vec3(0,1,1)),H(vec3(1,1,1)),f.x),f.y),f.z); }
void main(){ vec3 p=vec3(vUv,uZ);
  float per=vn(p,4.)*.5+vn(p,8.)*.28+vn(p,16.)*.14+vn(p,32.)*.08;
  float w=worley(p,4.)*.6+worley(p,8.)*.28+worley(p,16.)*.12;
  float base=clamp((per-(w*-.0))*.45+w*.62,0.,1.);
  float det=worley(p,6.)*.55+worley(p,12.)*.3+worley(p,24.)*.15;
  gl_FragColor=vec4(base,det,per,1.); }`;

export const NOISE2 = /* glsl */`
precision highp float; varying vec2 vUv; uniform float uMode;
vec2 h2(vec2 p,float n){ p=mod(p,n); vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)+.071); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float vn(vec2 p,float n){ p*=n; vec2 i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.); return mix(mix(h2(i,n).x,h2(i+vec2(1,0),n).x,f.x),mix(h2(i+vec2(0,1),n).x,h2(i+vec2(1,1),n).x,f.x),f.y); }
float wo(vec2 p,float n){ p*=n; vec2 i=floor(p),f=fract(p); float m=1.; for(int x=-1;x<2;x++)for(int y=-1;y<2;y++){ vec2 g=vec2(x,y); vec2 r=g+h2(i+g,n)-f; m=min(m,dot(r,r)); } return 1.-sqrt(m); }
float fbm(vec2 p,float n){ float s=0.,a=.5; for(int i=0;i<6;i++){ s+=a*vn(p,n); n*=2.; a*=.5; } return s; }
void main(){
  if(uMode<.5){ float a=fbm(vUv,4.); float b=wo(vUv,5.)*.6+wo(vUv,10.)*.3+wo(vUv,20.)*.1; float c=fbm(vUv+.31,6.); float s=fbm(vec2(vUv.x*1.,vUv.y)+.7,3.); gl_FragColor=vec4(smoothstep(.25,.75,a),mix(b,c,.4),c,s); }
  else { gl_FragColor=vec4(fbm(vUv,8.),wo(vUv,12.),fbm(vUv+.5,32.),wo(vUv+.3,40.)); }
}`;

// march the regional height map toward the sun: result = height needed to be in sunlight
export const SHADE_H = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D uH; uniform vec3 uSunDir;
void main(){ vec2 d=normalize(uSunDir.xz+1e-5); float tn=max(uSunDir.y,.02)/length(uSunDir.xz+1e-5); float m=-500.; float s=170.;
  for(int i=0;i<90;i++){ vec2 q=vUv+d*s/163840.; if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) break; m=max(m,texture2D(uH,q).r-s*tn); s*=1.055; if(s*tn>3400.) break; }
  gl_FragColor=vec4(m,0.,0.,1.); }`;

export const CLOUDS = /* glsl */`
varying vec2 vUv; uniform sampler2D uDepth; uniform sampler3D uN3; uniform mat4 uInvPR; uniform vec2 uNF; uniform float uFrame; uniform vec2 uRes;
layout(location=1) out highp vec4 outAux;
float linDepth(float z){ return uNF.x*uNF.y/(uNF.y-z*(uNF.y-uNF.x)); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
float t_=0.;
float dens(vec3 p, float w, bool fine){
  float h=(p.y-CB)/(CT-CB); if(h<0.||h>1.||w<=0.) return 0.;
  float top=mix(.22,1.,sat(w*2.6)); float hg=smoothstep(0.,.07,h)*smoothstep(top,top*.35,h);
  vec3 q=p+vec3(uTime*9.,0.,uTime*3.);
  float b=texture(uN3,q/3300.).r;
  float d=sat((b*hg-(1.-sat(w*2.3+.18)))*2.2);
  if(fine&&d>0.){ float k1=exp(-t_/26000.),k2=exp(-t_/5000.); float e=mix(.5,texture(uN3,(q+vec3(0.,-uTime*4.,0.))/860.).g,k1); float e2=mix(.5,texture(uN3,q/271.).g,k2); d=sat(d-(1.-e)*.42*(1.-d*.6)-(1.-e2)*.15); }
  return d;
}
float hg(float g,float m){ return (1.-g*g)/(4.*PI*pow(1.+g*g-2.*g*m,1.5)); }
void main(){
  float z=textureLod(uDepth,vUv,0.).r; if(uCam.y>45000.){ gl_FragColor=vec4(0.,0.,0.,1.); outAux=vec4(1.,30.,z>=1.?1e3:linDepth(z)*1e-3,1.); return; }
  vec4 v=uInvPR*vec4(vUv*2.-1.,1.,1.); vec3 rd=normalize(v.xyz/v.w); // rotation-only inverse
  vec4 vc=uInvPR*vec4(0.,0.,1.,1.); vec3 fw=normalize(vc.xyz/vc.w);
  float dist=z>=1.?4e5:linDepth(z)/dot(rd,fw);
  float jit=fract(ign(gl_FragCoord.xy+5.588238*mod(uFrame,64.))+uFrame*.61803399);
  // --- cloud slab, with earth curvature folded into the slab height
  vec3 col=vec3(0.); float T=1.; float cd=0., cw=0.;
  float y0=uCam.y; float ta,tb;
  float dy=rd.y;
  // solve y0+dy t + t^2/2R = h
  float iR=.5/RE; 
  #define SOLVE(H,far) ( (dy*dy-4.*iR*(y0-(H)))<0. ? -1. : ((far) ? (-dy+sqrt(dy*dy-4.*iR*(y0-(H))))/(2.*iR) : (-dy-sqrt(dy*dy-4.*iR*(y0-(H))))/(2.*iR)) )
  if(y0<CB){ ta=SOLVE(CB,true); tb=SOLVE(CT,true); }
  else if(y0>CT){ ta=dy<0.?SOLVE(CT,false):-1.; float b=SOLVE(CB,false); tb=ta<0.?-1.:(b>0.?b:ta+60000.); }
  else { ta=0.; float b=dy<0.?SOLVE(CB,false):-1.; tb=b>0.?b:SOLVE(CT,true); if(tb<0.) tb=60000.; }
  tb=min(tb,dist); 
  if(ta>=0.&&tb>ta&&ta<110000.){
    float mu=dot(rd,uSunDir); float ph=mix(hg(.72,mu),hg(-.18,mu),.45)+.025;
    tb=min(tb,ta+70000.);
    float t=ta; float st=max(STEPMIN,ta*.022)*1.9; t+=st*jit;
    vec3 amb=uSkyE*.3;
    for(int i=0;i<STEPS;i++){
      if(t>=tb||T<.02) break;
      vec3 p=uCam+rd*t; p.y+=t*t*iR;
      t_=t; float w=weather(p.xz); float dt=max(STEPMIN,t*.022);
      if(w>.01){
        float d=dens(p,w,t<45000.);
        if(d>.005){
          float sl=0.; float ls=60.; vec3 q=p;
          for(int j=0;j<LSTEPS;j++){ q+=uSunDir*ls; sl+=dens(q,weather(q.xz),false)*ls; ls*=1.9; }
          float ext=d*.021; float h=(p.y-CB)/(CT-CB);
          float be=exp(-sl*.017), ms=exp(-sl*.0038);
          float powd=1.-exp(-d*9.);
          vec3 S=uSunE*(be*ph*3.6*mix(powd,1.,.5+.5*sat(mu))+ms*.085)*hillShadow(p);
          S+=amb*mix(.35,1.,h)*.62;
          float a=1.-exp(-ext*dt); 
          col+=T*a*S; cd+=T*a*t; cw+=T*a; T*=1.-a;
        }
      } else dt*=1.9;
      t+=dt;
    }
  }
  float md=cw>.001?cd/cw:min(dist,30000.);
  // --- light shafts: how much of the haze in front of us is actually sunlit
  float sh=0., wt=0.; float L=min(dist,38000.);
  if(uCam.y<9000.){ for(int i=0;i<SHAFT;i++){ float f=(float(i)+jit)/float(SHAFT); float t=L*f*f; vec3 p=uCam+rd*t; float wq=exp(-max(p.y,0.)/1500.)*(f+.02); sh+=wq*min(cloudShadow(p),hillShadow(p)); wt+=wq; } sh/=max(wt,1e-4); if(wt<1e-3) sh=1.; } else sh=1.;
  if(T>.995) { T=1.; col=vec3(0.);} 
  if(cw>.001){ // haze between us and the cloud
    vec3 a=aerial(col/max(cw,1e-3),rd,md,1.); col=a*(1.-T); }
  { float k=1.-smoothstep(25000.,45000.,uCam.y); col*=k; T=mix(1.,T,k); }
  gl_FragColor=vec4(col,T);
  outAux=vec4(sh,md*1e-3,z>=1.?1e3:dist*1e-3,1.);
}`;

export const RESOLVE = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D uCur,uAux,uHist,uHistAux; uniform mat4 uInvPR,uPrevVP; uniform vec3 uDCam; uniform vec2 uRes; uniform float uReset;
layout(location=1) out highp vec4 outAux;
void main(){
  vec2 px=1./uRes; vec4 c=texture(uCur,vUv), a=texture(uAux,vUv);
  vec4 mn=c,mx=c,av=c; float sa=a.r;
  for(int x=-1;x<2;x++)for(int y=-1;y<2;y++){ if(x==0&&y==0) continue; vec2 o=vec2(x,y)*px; vec4 s=texture(uCur,vUv+o); mn=min(mn,s); mx=max(mx,s); av+=s; sa+=texture(uAux,vUv+o).r; }
  av/=9.; sa/=9.;
  vec4 v=uInvPR*vec4(vUv*2.-1.,1.,1.); vec3 rd=normalize(v.xyz/v.w);
  vec4 pp=uPrevVP*vec4(rd*max(a.g*1e3,50.)+uDCam,1.); vec2 uv=pp.xy/pp.w*.5+.5;
  float k=(uReset>.5||pp.w<0.||any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))?0.:.945;
  vec4 h=texture(uHist,uv), ha=texture(uHistAux,uv);
  float ed=abs(ha.b-a.b)/max(a.b,.05); if(a.b<5.&&ed>.35||ha.b<5.&&ed>.35) k*=.3;
  vec4 e=(mx-mn)*.8+.004; h=clamp(h,mn-e,mx+e);
  gl_FragColor=mix(av*.75+c*.25,h,k); outAux=vec4(mix(sa,ha.r,k),a.g,a.b,1.);
}`;

// Sea surface shared by the water material and its screen-space reflections. xy = slope, z = height (m) above the mean, w = height of the short waves only.
export const SEA = /* glsl */`
#define WV(P,L,S) (texture(uWave,(P)/L+uTime*S).rgb-.5)
// All layers run within about 15 degrees of the wind: crossing them at right angles weaves a visible grid. The warp bends the repeats out of line.
vec2 seaWarp(vec2 p){ return vec2(sin(dot(p,vec2(.00093,.00171))+1.3),sin(dot(p,vec2(-.00148,.00117))+4.1))*105.+vec2(sin(dot(p,vec2(-.0031,.0017))+.4),sin(dot(p,vec2(.0012,.0034))+2.2))*36.+vec2(sin(dot(p,vec2(.0071,.0062))),sin(dot(p,vec2(-.0083,.0049))+5.))*11.; }   // smooth maths: a noise texture here steps, and the steps show as squares
vec4 sea(vec2 p0,vec2 w,float d,float gl){
  float f0=exp(-d/14000.),f1=exp(-d/3800.),f2=exp(-d/1200.),f3=exp(-d/330.),f4=exp(-d/90.),f5=exp(-d/38.); vec2 p=(p0+w)*mat2(0.9205,-0.3907,0.3907,0.9205);
  vec3 a=(WV(p*mat2(0.9877,0.1564,-0.1564,0.9877),307.,vec2(-.006,.004))+WV(p*mat2(0.9816,-0.1908,0.1908,0.9816)+w*.6,461.,vec2(-.005,-.003)))*.72, b=(WV(p*mat2(0.9703,0.2419,-0.2419,0.9703)-w*.3,83.,vec2(-.017,.007))+WV(p*mat2(0.9903,-0.1392,0.1392,0.9903),131.,vec2(-.012,-.005)))*.72, c=(WV(p*mat2(0.9781,0.2079,-0.2079,0.9781),19.7,vec2(-.045,.013))+WV(p*mat2(0.9659,-0.2588,0.2588,0.9659),27.1,vec2(-.034,-.011)))*.72, e=WV(p*mat2(0.9945,-0.1045,0.1045,0.9945),977.,vec2(-.0024,.0011));
  vec2 s=e.rg*.24*f0+a.rg*.62*f1+b.rg*.80*f2+c.rg*.80*f3; float h=c.b*.38*f3+b.b*1.3*f2;
  if(d<260.){ vec3 g=WV(p*mat2(0.9781,-0.2079,0.2079,0.9781),6.1,vec2(-.11,.03)), k=WV(p*mat2(0.9613,0.2756,-0.2756,0.9613),1.73,vec2(-.23,-.06)); s+=g.rg*.80*f4+k.rg*.62*f5; h+=g.b*.09*f4; }
  s=s*mat2(0.9205,-0.3907,0.3907,0.9205); // back to world axes
  return vec4(s*gl*.70,(h+a.b*3.6*f1)*gl,h*gl);
}
float seaGust(vec2 p,vec2 w){ vec2 q=p*mat2(0.8746,0.4848,-0.4848,0.8746)+w*2.; return .55+.9*texture(uNoise,q/9700.+uTime*.0007).r*texture(uNoise,q*mat2(0.7547,0.6561,-0.6561,0.7547)/5300.).r*2.; }
`;

export const COMPOSITE = (EARTH) => /* glsl */`
${EARTH}
varying vec2 vUv; uniform sampler2D uColor,uDepth,uCl,uClAux; uniform mat4 uInvPR; uniform vec2 uNF,uLRes; uniform float uSunDisc; uniform mat4 uPR; uniform sampler2D uWave; uniform float uWind;
${SEA}
float linDepth(float z){ return uNF.x*uNF.y/(uNF.y-z*(uNF.y-uNF.x)); }
void main(){
  float z=textureLod(uDepth,vUv,0.).r; vec4 c4=textureLod(uColor,vUv,0.); vec3 c=c4.rgb, lit=c*uHi;      // lit: glows drawn over open space (jets, flames, shields, dust) leave no depth, and are put back at the end
  vec4 v=uInvPR*vec4(vUv*2.-1.,1.,1.); vec3 rd=normalize(v.xyz/v.w); vec4 vc=uInvPR*vec4(0.,0.,1.,1.); vec3 fw=normalize(vc.xyz/vc.w);
  bool isSky=z>=1.; float dist=isSky?1e6:linDepth(z)/dot(rd,fw);
  // depth-aware upsample of the half/quarter res volumetrics
  vec2 p=vUv*uLRes-.5, i=floor(p), f=p-i; vec4 cl=vec4(0.); float sh=0., ws=0.; float dk=min(dist*1e-3,1000.);
  for(int k=0;k<4;k++){ vec2 o=vec2(k&1,k>>1); vec2 uv=(i+o+.5)/uLRes; vec4 ax=textureLod(uClAux,uv,0.); float w=mix(1.-f.x,f.x,o.x)*mix(1.-f.y,f.y,o.y)+.02; w/=(.02+abs(ax.b-dk)/max(min(ax.b,dk),.02)); cl+=textureLod(uCl,uv,0.)*w; sh+=ax.r*w; ws+=w; }
  cl/=ws; sh/=ws; float shaft=mix(.26,1.,smoothstep(.0,.95,sh));
  #ifdef SSR
  if(!isSky&&c4.a<.985&&uCam.y<15000.){ // mirror the scene in water: march the depth buffer along the reflected ray
    float Fr=1.-c4.a; vec3 wp=rd*dist; vec2 q=wp.xz+uCam.xz; vec2 wr=seaWarp(q), w=sea(q,wr,dist,uWind*seaGust(q,wr)).xy; w*=mix(.62,1.,smoothstep(20.,400.,dist));
    vec3 R=reflect(rd,normalize(vec3(-w.x,1.,-w.y))); R.y=abs(R.y)+.002; float s0=max(1.2,dist*.012), s=s0*(.85+.3*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))), ps=0., ok=0.; vec3 hit=vec3(0.);
    for(int i=0;i<26;i++){ vec3 p=wp+R*s; vec4 h=uPR*vec4(p,1.); if(h.w<=0.) break; vec2 uv=h.xy/h.w*.5+.5; if(uv.x<0.||uv.x>1.||uv.y>1.||uv.y<0.) break; float zz=textureLod(uDepth,uv,0.).r; float ld=linDepth(zz), rd_=dot(p,fw);
      if(zz<1.&&ld<rd_&&rd_-ld<(s-ps)*1.6+4.){ float lo=ps,hi=s; for(int j=0;j<5;j++){ float m=.5*(lo+hi); vec3 p2=wp+R*m; vec4 h2=uPR*vec4(p2,1.); vec2 u2=h2.xy/h2.w*.5+.5; if(linDepth(textureLod(uDepth,u2,0.).r)<dot(p2,fw)){ hi=m; uv=u2; } else lo=m; }   // close in on the surface, so no speckle
        vec4 cc=textureLod(uColor,uv,0.); if(cc.a>.985){ hit=min(cc.rgb,vec3(6.)); ok=1.; vec2 e=abs(uv*2.-1.); ok*=(1.-smoothstep(.85,1.,e.x))*(1.-smoothstep(.9,1.,uv.y)); vec3 Tt=exp(-airTau(20.,.01,s)); hit=hit*Tt+sky(normalize(vec3(R.x,.03,R.z)))*(1.-Tt); break; } }
      ps=s; s*=1.32; }
    c=mix(c,hit,sat(Fr*ok*1.05));
  }
  #endif
  float th=hitEarth(rd); bool land=uGlobe>.5&&th>0.; float gk=0.; vec3 gc=vec3(0.);     // gk: how much of this pixel is the globe rather than the map
  if(land){
    vec2 w=uCam.xz+rd.xz*dist; float edge=smoothstep(196000.,236000.,max(abs(w.x),abs(w.y)));
    gk=isSky?1.:dist<20000.&&uCam.y-dist>4000.?0.:max(edge,smoothstep(1.5e5,3.4e5,uCam.y));
    if(gk>0.||uCam.y>25000.) gc=globe(rd,th); gk=max(gk,gWat*smoothstep(3e4,9e4,uCam.y)); if(!isSky&&dist<th*.5&&uCam.y>20000.) gk=0.;
  }
  if(isSky&&gk<=0.){
    vec3 d=rd; vec3 hd=uHi>0.?normalize(mix(vec3(d.x,max(d.y,.0),d.z),d,uHi)):normalize(vec3(d.x,max(d.y,.0),d.z)); c=sky(hd);
    float mu=dot(rd,uSunDir), up=asin(clamp(rd.y,-1.,1.))+uDip;
    if(rd.y>-.02||uHi>0.){
      // thin cirrus sheet
      float ci=0.; if(uCam.y<12000.){ float t=(9500.-min(uCam.y,9300.))/max(rd.y+.03,.03); vec2 q=(uCam.xz+rd.xz*t); 
      vec2 r=vec2(q.x*.8+q.y*.6,-q.x*.6+q.y*.8);
      float a=texture(uWeather,r/vec2(210000.,64000.)).a, b=texture(uWeather,r/vec2(60000.,14000.)+.3).b;
      ci=smoothstep(.46,.78,a*.6+b*.5)*.55*smoothstep(.0,.16,rd.y)*(1.-smoothstep(8500.,11500.,uCam.y));
      c=mix(c,uSunE*(.05+.5*pow(sat(mu),24.)+.07*pow(sat(mu),4.))+uSkyE*.16,ci); }
      vec3 disc=mix(uSunE,vec3(20.)*exp(-(BR*HR+vec3(uMie*HM))*exp(-uCam.y/HR)*min(airMass(up),38.)-vec3(.9,1.9,4.)*exp(-max(up,0.)*150.)*uHi),uHi)*smoothstep(-.012,.0,up);
      c+=uSunDisc*disc*smoothstep(.999955,.99998,mu)*160.*(1.-ci*.7);
      if(uStar>.004&&up>0.){ // Milky Way
        float b=dot(rd,uGal), l=dot(rd,uGalC); vec3 q=rd+uGal*.3; float n1=texture(uWeather,q.xy*.21+q.z*vec2(.13,.17)).r, n2=texture(uWeather,q.yz*.47-q.x*vec2(.31,.22)).r; b+=(n1-.5)*.10; float w=exp(-b*b*(30.-14.*sat(l)))*(.35+.65*sat(l*.6+.5)); float lane=1.-.75*exp(-b*b*420.)*smoothstep(.35,.65,n2)*sat(l+.7);
        c+=mix(vec3(.72,.82,1.),vec3(1.,.86,.70),sat(l))*w*lane*(.45+.9*n2)*uStar*.05/max(uExpo,.02)*smoothstep(.0,.1,up); }
    }
    c*=mix(1.,shaft,.35*sat(1.-rd.y*4.)*(1.-uHi));
  } else {
    vec3 lo=c, hi=c; float d2=isSky?th:dist;
    if(land&&uCam.y>25000.&&!isSky&&gk<1.){ // flat cloud layer over the map once the drifting volumes have faded out
      vec3 wp=rd*dist; vec2 w=uCam.xz+wp.xz+rd.xz/max(-rd.y,.05)*-2000.; float hp=uCam.y+wp.y+dot(wp.xz,wp.xz)*.5/RE; float ck=cloudMap(w,dist*.0015)*smoothstep(25000.,45000.,uCam.y)*(1.-smoothstep(2200.,3000.,hp))*step(hp,uCam.y-15000.);
      c=mix(c,vec3(.9)/PI*(uSunE*(max(uSunDir.y,0.)*.85+.05)+uSkyE*.9),ck); hi=lo=c; }
    if(gk>0.){ hi=mix(isSky?gc:c,gc,gk); lo=hi; }
    if(uHi<1.) lo=aerial(lo,rd,min(d2,4e5),shaft);
    if(uHi>0.){
      if(th>0.){ vec3 n=normalize(vec3(rd.x*th,RE+uCam.y+rd.y*th,rd.z*th)); float mg=dot(-rd,n), hp=isSky||gk>.99?0.:uCam.y+rd.y*dist+dot(rd.xz,rd.xz)*dist*dist*.5/RE; if(hp>uCam.y*.98) hp=uCam.y; vec3 Tf=exp(-tauDown(mg,0.)), T=exp(-tauDown(mg,hp)); hi=hi*T+sky(rd)*mix(1.,.55,smoothstep(.05,.4,mg)*smoothstep(3e4,1e5,uCam.y))*(1.-T)/max(1.-Tf,vec3(.02)); }
      else { vec3 T=exp(-airTau(uCam.y,rd.y,dist)), Ti=exp(-airTau(uCam.y,max(rd.y,.012),4e5)); hi=hi*T+sky(rd)*(1.-T)/max(1.-Ti,vec3(.03)); }
    }
    c=mix(lo,hi,uHi);
  }
  c=c*cl.a+cl.rgb; if(isSky) c+=lit;
  gl_FragColor=vec4(max(c,0.),!isSky&&c4.a<.985&&gk<.5?0.:1.);   // alpha 0 marks water: the edge smoother would comb its ripples into rows and columns
}`;

export const DOWN = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D uT,uCk; uniform vec2 uPx; uniform float uFirst,uCkOn;
vec3 g(vec2 o){ vec3 c=min(texture2D(uT,vUv+o*uPx).rgb,vec3(80.)); if(uFirst>.5&&uCkOn>.5){ vec4 k=texture2D(uCk,vUv+o*uPx); c=c*(1.-k.a)+min(k.rgb,vec3(80.)); } return uFirst>.5? c/(1.+max(c.r,max(c.g,c.b))*.25):c; }
void main(){ vec3 c=g(vec2(0.))*.25; c+=(g(vec2(1.,1.))+g(vec2(-1.,1.))+g(vec2(1.,-1.))+g(vec2(-1.,-1.)))*.125; c+=(g(vec2(2.,0.))+g(vec2(-2.,0.))+g(vec2(0.,2.))+g(vec2(0.,-2.)))*.0625; gl_FragColor=vec4(c,1.); }`;
export const UP = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D uT,uB; uniform vec2 uPx; uniform float uK;
void main(){ vec3 c=vec3(0.); for(int x=-1;x<2;x++)for(int y=-1;y<2;y++){ float w=(x==0?2.:1.)*(y==0?2.:1.)/16.; c+=texture2D(uT,vUv+vec2(x,y)*uPx).rgb*w; } gl_FragColor=vec4(texture2D(uB,vUv).rgb+c*uK,1.); }`;

export const FINAL = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D uT,uBloom,uDepth,uCl,uCk; uniform vec2 uPx,uSunUV; uniform float uCkOn,uUp,uExp,uFX,uTime,uSunVis,uG,uAspect,uHit,uWash,uLens,uLensT; uniform vec3 uSunCol; uniform sampler2D uNoise;
// AgX (Troy Sobotka), minimal fit by Benjamin Wrensch, with a punchier look
vec3 agxC(vec3 x){ vec3 a=x*x,b=a*a; return 15.5*b*a-40.14*b*x+31.96*b-6.868*a*x+.4298*a+.1191*x-.00232; }
vec3 tone(vec3 v){
  v=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104)*v;
  v=clamp(log2(max(v,1e-6)),-12.47393,4.026069); v=(v+12.47393)/16.5; v=agxC(v);
  float l=dot(v,vec3(.2126,.7152,.0722)); v=pow(max(v,0.),vec3(1.32)); l=dot(v,vec3(.2126,.7152,.0722)); v=l+(v-l)*1.27;
  v=mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116)*v;
  return clamp(v,0.,1.); }
vec3 smp(vec2 uv){ return min(texture2D(uT,uv).rgb,vec3(60.)); }
// Catmull-Rom enlargement (9 bilinear taps). Plain bilinear beats against fine ripples and prints a grid on the sea.
vec3 big(vec2 uv){ vec2 p=uv/uPx, c=floor(p-.5)+.5, f=p-c, w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f), w=w1+w2, a=(c-1.)*uPx, b=(c+w2/w)*uPx, e=(c+2.)*uPx;
  #define CT(q) (min(texture2D(uT,q).rgb,vec3(60.)))
  #define TM(x) ((x)/(1.+max((x).r,max((x).g,(x).b))))
  vec3 r=(TM(CT(vec2(b.x,a.y)))*w.x*w0.y+TM(CT(vec2(a.x,b.y)))*w0.x*w.y+TM(CT(b))*w.x*w.y+TM(CT(vec2(e.x,b.y)))*w3.x*w.y+TM(CT(vec2(b.x,e.y)))*w.x*w3.y)/(w.x*w0.y+w0.x*w.y+w.x*w.y+w3.x*w.y+w.x*w3.y);
  r=clamp(r,0.,.985); return r/(1.-max(r.r,max(r.g,r.b))); }
void main(){
  vec2 uv=vUv;
  if(uLens>.01){ // water running down the lens after breaking out
    vec2 w=vec2(vUv.x*uAspect,vUv.y); float wob=texture2D(uNoise,vec2(w.x*.7,w.y*.5+uLensT*.05)).r-.5; vec2 a=vec2(w.x*.85+wob*.10,w.y*.16+uLensT*.16), b=w*.24+vec2(0.,uLensT*.012); vec2 e=vec2(.006,0.);
    float r=texture2D(uNoise,a).a*.6+texture2D(uNoise,a*2.3+.4).g*.4, m=smoothstep(.62-uLens*.22,.80-uLens*.12,r+uLens*.12*(1.-vUv.y)); vec2 g=vec2(texture2D(uNoise,a+e.xy).a-texture2D(uNoise,a-e.xy).a,(texture2D(uNoise,a+e.yx).a-texture2D(uNoise,a-e.yx).a)*.5);
    float d=texture2D(uNoise,b).a, dm=smoothstep(.74,.81,d)*smoothstep(.0,.25,uLens)*smoothstep(.54,.60,texture2D(uNoise,w*.31+.7).r); vec2 dg=vec2(texture2D(uNoise,b+e.xy).a-d,texture2D(uNoise,b+e.yx).a-d); uv=clamp(uv+(g*m*.012+dg*dm*.8)*uLens*uLens*(3.-2.*uLens),vec2(.002),vec2(.998)); }
  vec3 c=uUp>.5?big(uv):smp(uv);
  if(uFX>.5&&texture2D(uT,uv).a>.5){ // edge AA on tonemap-ish luma
    vec3 L=vec3(.3,.59,.11); 
    #define Lu(o) (dot(smp(uv+(o)*uPx),L))
    float m=dot(c,L),nw=Lu(vec2(-.5,-.5)),ne=Lu(vec2(.5,-.5)),sw=Lu(vec2(-.5,.5)),se=Lu(vec2(.5,.5));
    m=m/(1.+m);nw=nw/(1.+nw);ne=ne/(1.+ne);sw=sw/(1.+sw);se=se/(1.+se);
    float mn=min(m,min(min(nw,ne),min(sw,se))),mx=max(m,max(max(nw,ne),max(sw,se)));
    if(mx-mn>max(.03,mx*.09)){ vec2 d=vec2(-((nw+ne)-(sw+se)),(nw+sw)-(ne+se)); float r=1./(min(abs(d.x),abs(d.y))+max((nw+ne+sw+se)*.03,.008)); d=clamp(d*r,-6.,6.)*uPx;
      vec3 a=.5*(smp(uv+d*(1./3.-.5))+smp(uv+d*(2./3.-.5))); vec3 b=a*.5+.25*(smp(uv-d*.5)+smp(uv+d*.5)); float lb=dot(b,L); lb=lb/(1.+lb); c=(lb<mn||lb>mx)?a:b; } }
  float open=1.; vec4 ck=vec4(0.); if(uCkOn>.5){ ck=texture2D(uCk,vUv); open=1.-texture2D(uCk,uSunUV).a; }
  vec3 b=texture2D(uBloom,uv).rgb; c=c*.965+b*.0085;
  vec3 gl=vec3(0.);
  if(uSunVis>.01){ // the sun in your eyes: hot core, rays, a veil over everything, lens ghosts
    float ov=0.; vec2 su=clamp(uSunUV,.004,.996); for(int i=0;i<5;i++){ vec2 o=i==0?vec2(0.):vec2(cos(float(i)*1.57),sin(float(i)*1.57))*.006; ov+=step(1.,texture2D(uDepth,su+o).r)*sqrt(clamp(texture2D(uCl,su+o).a,0.,1.)); } ov*=.2*uSunVis*mix(.12,1.,open);
    vec2 d=(uv-uSunUV)*vec2(uAspect,1.); float r=length(d), a=atan(d.y,d.x+1e-6);
    float ray=pow(abs(cos(a*3.+.35)),130.)*.034/(r+.05)*exp(-r*3.6)+pow(abs(cos(a*4.+1.1)),60.)*.012/(r+.04)*exp(-r*7.);
    float fine=pow(.5+.5*sin(a*37.+3.*sin(a*5.)+1.7*sin(a*11.)),5.)*.010/(r+.06)*exp(-r*5.5);
    gl=uSunCol*(.0034/(r*r+.0016)+.0013/(r*r+.012)+ray+fine+.017*exp(-r*2.2)+.034*exp(-r*7.));
    float ring=exp(-pow((r-.46)/.035,2.)); gl+=uSunCol*ring*.010*vec3(smoothstep(.42,.50,r),.75,smoothstep(.50,.42,r));
    if(uCkOn>.5){ float k=a*9., q=r*70.; vec2 ip=floor(vec2(k,q)), fp=fract(vec2(k,q)); float h=fract(sin(dot(ip,vec2(12.99,78.23)))*43758.5); gl+=uSunCol*step(.80,h)*smoothstep(0.,.3,fp.x)*smoothstep(1.,.7,fp.x)*pow(1.-abs(fp.y*2.-1.),3.)*.030*exp(-r*5.); }   // fine scratches in the canopy light up in circles
    vec2 g=(vec2(.5)-uSunUV); for(int i=1;i<6;i++){ float k=float(i)*.42; float q=length((uv-(uSunUV+g*k*1.35))*vec2(uAspect,1.)); float s=.02+.022*float(i); gl+=uSunCol*.014*(smoothstep(s,s*.75,q)*.6+exp(-pow((q-s*.9)/(s*.12),2.))*.6)*vec3(.6+.4*sin(k*5.),.7,1.1-.3*k*.5); }
    gl*=ov; c+=gl; }
  vec2 q=uv-.5; c*=1.-dot(q,q)*.55;
  float vg=1.-dot(q,q)*.55; c=tone(c*uExp); if(ck.a>.002) c=c*(1.-ck.a)+tone((min(ck.rgb,vec3(60.))/ck.a+b*.006+gl*.30)*vg*uExp)*ck.a; // blended after tone mapping: clean edges against a bright sky
  c=mix(c,vec3(c.r*.6+.35,c.g*.3,c.b*.3),uHit*smoothstep(.25,.75,length(q)));
  if(uWash>.003){ vec2 w=uv*vec2(uAspect,1.)+(vec2(texture2D(uNoise,uv*.5+uTime*.04).r,texture2D(uNoise,uv.yx*.5+.3).r)-.5)*.24; vec2 dn=vec2(uTime*.12,uTime*.75); float a=texture2D(uNoise,w*vec2(.42,.26)+dn*.6).r, b=texture2D(uNoise,w*vec2(1.3,.62)+dn).r, d=texture2D(uNoise,w*vec2(2.1,1.5)+dn*1.5).b, e=texture2D(uNoise,w*.9+dn*1.2).a;
    float f=a*.55+b*.35+d*.22, m=smoothstep(0.,.20,f-(.86-uWash*.62)); c=mix(c,vec3(.74,.90,.95)*(.62+.5*b+.22*e*e),m*min(uWash*1.5,.95)*(1.-ck.a)); }   // white water sweeping past as you go through the surface
  float n=fract(sin(dot(gl_FragCoord.xy+uTime*61.,vec2(12.9898,78.233)))*43758.5453); c+=(n-.5)*uG;
  gl_FragColor=vec4(c,1.);
}`;

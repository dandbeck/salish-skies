// Shared GLSL used by every lit surface, so terrain, water, buildings and clouds agree on light and air.
export const COMMON = /* glsl */`
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D;
#define PI 3.14159265
uniform vec3 uCam, uSunDir, uSunE, uSkyE;
uniform sampler2D uSky, uWeather, uShadeH, uNoise;
uniform float uTime, uCover, uMie, uNight;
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
  float el = asin(clamp(d.y,-1.,1.))/(PI*.5);
  return vec2(fract(az/(2.*PI)+1.), .5+.5*sign(el)*sqrt(abs(el)));
}
vec3 sky(vec3 d){ return textureLod(uSky, skyUV(d), 0.).rgb; }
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
  float v=vUv.y*2.-1.; float el=sign(v)*v*v*PI*.5; float az=vUv.x*2.*PI+atan(uSunDir.x,-uSunDir.z);
  vec3 d=vec3(sin(az)*cos(el), sin(el), -cos(az)*cos(el));
  const float RG=6360e3, RT=6440e3;
  vec3 o=vec3(0., RG+max(uCam.y,2.)+30., 0.);
  float t1=ray(o,d,RT).y; vec2 g=ray(o,d,RG); if(g.x>0.) t1=min(t1,g.x);
  float mu=dot(d,uSunDir);
  float pr=3./(16.*PI)*(1.+mu*mu);
  float G=.78, pm=3./(8.*PI)*((1.-G*G)*(1.+mu*mu))/((2.+G*G)*pow(1.+G*G-2.*G*mu,1.5));
  vec3 tr=vec3(0.), L=vec3(0.), Lm=vec3(0.), MS=vec3(0.);
  const int N=24; float prev=0.;
  for(int i=0;i<N;i++){
    float f=(float(i)+1.)/float(N); float tt=t1*f*f; float dt=tt-prev; vec3 p=o+d*(prev+dt*.5); prev=tt;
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
    MS+=T*(BR*dr+uMie*dm)*dt*exp(-sl*.35)*mix(.35,1.,vis)*smoothstep(-.18,.12,uSunDir.y);
  }
  vec3 c=uSunI*(L*pr+Lm*pm+MS*.028);
  c+=vec3(.0006,.0011,.0022)*2.;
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
float wave(vec2 p){ float s=0.; for(int i=0;i<30;i++){ float fi=float(i); vec2 r=h2(vec2(fi,7.),97.); float k=floor(3.+pow(fi,1.12)); float a=(r.x-.5)*2.1; vec2 d=floor(vec2(cos(a),sin(a))*k+.5); float l=max(length(d),1.); float ph=dot(d,p)*6.28318+r.y*6.28; s+=pow(.5+.5*sin(ph),2.)*pow(l,-1.42)*2.3; } return s; }
void main(){
  if(uMode<.5){ float a=fbm(vUv,4.); float b=wo(vUv,5.)*.6+wo(vUv,10.)*.3+wo(vUv,20.)*.1; float c=fbm(vUv+.31,6.); float s=fbm(vec2(vUv.x*1.,vUv.y)+.7,3.); gl_FragColor=vec4(smoothstep(.25,.75,a),mix(b,c,.4),c,s); }
  else if(uMode<1.5){ gl_FragColor=vec4(fbm(vUv,8.),wo(vUv,12.),fbm(vUv+.5,32.),wo(vUv+.3,40.)); }
  else { float e=1./256.; float h=wave(vUv); vec2 g=vec2(wave(vUv+vec2(e,0.))-wave(vUv-vec2(e,0.)),wave(vUv+vec2(0.,e))-wave(vUv-vec2(0.,e)))/(2.*e); gl_FragColor=vec4(g*.018*.5+.5,(h-.8)*.25+.5,1.); }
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
  float z=textureLod(uDepth,vUv,0.).r;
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
vec4 sea(vec2 p,float d,float gl){
  float f0=exp(-d/14000.),f1=exp(-d/3800.),f2=exp(-d/1200.),f3=exp(-d/330.),f4=exp(-d/90.),f5=exp(-d/38.);
  vec3 a=(WV(p,173.,vec2(.011,.016))+WV(p*mat2(.17,.985,-.985,.17),277.,vec2(-.006,.010)))*.72, b=(WV(p*mat2(.36,.93,-.93,.36),47.,vec2(-.028,.019))+WV(p*mat2(.9,-.43,.43,.9),71.,vec2(.013,.022)))*.72, c=WV(p*mat2(.8,.6,-.6,.8),11.3,vec2(.055,.043)), e=WV(p*mat2(.6,-.8,.8,.6),617.,vec2(.0026,.0035));
  vec2 s=e.rg*.24*f0+a.rg*.62*f1+b.rg*.80*f2+c.rg*.85*f3; float h=c.b*.22*f3+b.b*.85*f2;
  if(d<260.){ vec3 g=WV(p*mat2(.28,-.96,.96,.28),4.3,vec2(-.09,.12)), k=WV(p*mat2(.95,.31,-.31,.95),1.37,vec2(.21,-.17)); s+=g.rg*.80*f4+k.rg*.62*f5; h+=g.b*.07*f4; }
  return vec4(s*gl*.70,(h+a.b*2.4*f1)*gl,h*gl);
}
float seaGust(vec2 p){ return .55+.9*texture(uNoise,p/5200.+uTime*.0012).r*texture(uNoise,p/1700.).b*2.; }
`;

export const COMPOSITE = /* glsl */`
varying vec2 vUv; uniform sampler2D uColor,uDepth,uCl,uClAux; uniform mat4 uInvPR; uniform vec2 uNF,uLRes; uniform float uSunDisc; uniform mat4 uPR; uniform sampler2D uWave; uniform float uWind;
${SEA}
float linDepth(float z){ return uNF.x*uNF.y/(uNF.y-z*(uNF.y-uNF.x)); }
void main(){
  float z=textureLod(uDepth,vUv,0.).r; vec4 c4=textureLod(uColor,vUv,0.); vec3 c=c4.rgb;
  vec4 v=uInvPR*vec4(vUv*2.-1.,1.,1.); vec3 rd=normalize(v.xyz/v.w); vec4 vc=uInvPR*vec4(0.,0.,1.,1.); vec3 fw=normalize(vc.xyz/vc.w);
  bool isSky=z>=1.; float dist=isSky?1e6:linDepth(z)/dot(rd,fw);
  // depth-aware upsample of the half/quarter res volumetrics
  vec2 p=vUv*uLRes-.5, i=floor(p), f=p-i; vec4 cl=vec4(0.); float sh=0., ws=0.; float dk=min(dist*1e-3,1000.);
  for(int k=0;k<4;k++){ vec2 o=vec2(k&1,k>>1); vec2 uv=(i+o+.5)/uLRes; vec4 ax=textureLod(uClAux,uv,0.); float w=mix(1.-f.x,f.x,o.x)*mix(1.-f.y,f.y,o.y)+.02; w/=(.02+abs(ax.b-dk)/max(min(ax.b,dk),.02)); cl+=textureLod(uCl,uv,0.)*w; sh+=ax.r*w; ws+=w; }
  cl/=ws; sh/=ws; float shaft=mix(.26,1.,smoothstep(.0,.95,sh));
  #ifdef SSR
  if(!isSky&&c4.a<.985){ // mirror the scene in water: march the depth buffer along the reflected ray
    float Fr=1.-c4.a; vec3 wp=rd*dist; vec2 q=wp.xz+uCam.xz; vec2 w=sea(q,dist,uWind*seaGust(q)).xy; w*=mix(.62,1.,smoothstep(20.,400.,dist));
    vec3 R=reflect(rd,normalize(vec3(-w.x,1.,-w.y))); R.y=abs(R.y)+.002; float s0=max(1.2,dist*.012), s=s0*(.85+.3*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))), ps=0., ok=0.; vec3 hit=vec3(0.);
    for(int i=0;i<26;i++){ vec3 p=wp+R*s; vec4 h=uPR*vec4(p,1.); if(h.w<=0.) break; vec2 uv=h.xy/h.w*.5+.5; if(uv.x<0.||uv.x>1.||uv.y>1.||uv.y<0.) break; float zz=textureLod(uDepth,uv,0.).r; float ld=linDepth(zz), rd_=dot(p,fw);
      if(zz<1.&&ld<rd_&&rd_-ld<(s-ps)*1.6+4.){ float lo=ps,hi=s; for(int j=0;j<5;j++){ float m=.5*(lo+hi); vec3 p2=wp+R*m; vec4 h2=uPR*vec4(p2,1.); vec2 u2=h2.xy/h2.w*.5+.5; if(linDepth(textureLod(uDepth,u2,0.).r)<dot(p2,fw)){ hi=m; uv=u2; } else lo=m; }   // close in on the surface, so no speckle
        vec4 cc=textureLod(uColor,uv,0.); if(cc.a>.985){ hit=min(cc.rgb,vec3(6.)); ok=1.; vec2 e=abs(uv*2.-1.); ok*=(1.-smoothstep(.85,1.,e.x))*(1.-smoothstep(.9,1.,uv.y)); vec3 Tt=exp(-airTau(20.,.01,s)); hit=hit*Tt+sky(normalize(vec3(R.x,.03,R.z)))*(1.-Tt); break; } }
      ps=s; s*=1.32; }
    c=mix(c,hit,sat(Fr*ok*1.05));
  }
  #endif
  if(isSky){
    vec3 d=rd; vec3 hd=normalize(vec3(d.x,max(d.y,.0),d.z)); c=sky(hd);
    float mu=dot(rd,uSunDir);
    if(rd.y>-.02){
      // thin cirrus sheet
      float t=(9500.-min(uCam.y,9300.))/max(rd.y+.03,.03); vec2 q=(uCam.xz+rd.xz*t); 
      vec2 r=vec2(q.x*.8+q.y*.6,-q.x*.6+q.y*.8);
      float a=texture(uWeather,r/vec2(210000.,64000.)).a, b=texture(uWeather,r/vec2(60000.,14000.)+.3).b;
      float ci=smoothstep(.46,.78,a*.6+b*.5)*.55*smoothstep(.0,.16,rd.y);
      c=mix(c,uSunE*(.05+.5*pow(sat(mu),24.)+.07*pow(sat(mu),4.))+uSkyE*.16,ci);
      c+=uSunDisc*uSunE*smoothstep(.999955,.99998,mu)*160.*(1.-ci*.7);
      if(uNight>.01){ vec3 g=floor(rd*260.); float s=hash12(g.xy+g.z*17.3); c+=step(.9975,s)*uNight*.05*sat(rd.y*4.); }
    }
    c*=mix(1.,shaft,.35*sat(1.-rd.y*4.));
  } else c=aerial(c,rd,dist,shaft);
  c=c*cl.a+cl.rgb;
  gl_FragColor=vec4(max(c,0.),1.);
}`;

export const DOWN = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D uT,uCk; uniform vec2 uPx; uniform float uFirst,uCkOn;
vec3 g(vec2 o){ vec3 c=min(texture2D(uT,vUv+o*uPx).rgb,vec3(80.)); if(uFirst>.5&&uCkOn>.5){ vec4 k=texture2D(uCk,vUv+o*uPx); c=c*(1.-k.a)+min(k.rgb,vec3(80.)); } return uFirst>.5? c/(1.+max(c.r,max(c.g,c.b))*.25):c; }
void main(){ vec3 c=g(vec2(0.))*.25; c+=(g(vec2(1.,1.))+g(vec2(-1.,1.))+g(vec2(1.,-1.))+g(vec2(-1.,-1.)))*.125; c+=(g(vec2(2.,0.))+g(vec2(-2.,0.))+g(vec2(0.,2.))+g(vec2(0.,-2.)))*.0625; gl_FragColor=vec4(c,1.); }`;
export const UP = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D uT,uB; uniform vec2 uPx; uniform float uK;
void main(){ vec3 c=vec3(0.); for(int x=-1;x<2;x++)for(int y=-1;y<2;y++){ float w=(x==0?2.:1.)*(y==0?2.:1.)/16.; c+=texture2D(uT,vUv+vec2(x,y)*uPx).rgb*w; } gl_FragColor=vec4(texture2D(uB,vUv).rgb+c*uK,1.); }`;

export const FINAL = /* glsl */`
precision highp float; varying vec2 vUv; uniform sampler2D uT,uBloom,uDepth,uCl,uCk; uniform vec2 uPx,uSunUV; uniform float uCkOn,uExp,uFX,uTime,uSunVis,uG,uAspect,uHit; uniform vec3 uSunCol;
// AgX (Troy Sobotka), minimal fit by Benjamin Wrensch, with a punchier look
vec3 agxC(vec3 x){ vec3 a=x*x,b=a*a; return 15.5*b*a-40.14*b*x+31.96*b-6.868*a*x+.4298*a+.1191*x-.00232; }
vec3 tone(vec3 v){
  v=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104)*v;
  v=clamp(log2(max(v,1e-6)),-12.47393,4.026069); v=(v+12.47393)/16.5; v=agxC(v);
  float l=dot(v,vec3(.2126,.7152,.0722)); v=pow(max(v,0.),vec3(1.32)); l=dot(v,vec3(.2126,.7152,.0722)); v=l+(v-l)*1.27;
  v=mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116)*v;
  return clamp(v,0.,1.); }
vec3 smp(vec2 uv){ return min(texture2D(uT,uv).rgb,vec3(60.)); }
void main(){
  vec2 uv=vUv; vec3 c=smp(uv);
  if(uFX>.5){ // edge AA on tonemap-ish luma
    vec3 L=vec3(.3,.59,.11); 
    #define Lu(o) (dot(smp(uv+(o)*uPx),L))
    float m=dot(c,L),nw=Lu(vec2(-.5,-.5)),ne=Lu(vec2(.5,-.5)),sw=Lu(vec2(-.5,.5)),se=Lu(vec2(.5,.5));
    m=m/(1.+m);nw=nw/(1.+nw);ne=ne/(1.+ne);sw=sw/(1.+sw);se=se/(1.+se);
    float mn=min(m,min(min(nw,ne),min(sw,se))),mx=max(m,max(max(nw,ne),max(sw,se)));
    if(mx-mn>max(.03,mx*.09)){ vec2 d=vec2(-((nw+ne)-(sw+se)),(nw+sw)-(ne+se)); float r=1./(min(abs(d.x),abs(d.y))+max((nw+ne+sw+se)*.03,.008)); d=clamp(d*r,-6.,6.)*uPx;
      vec3 a=.5*(smp(uv+d*(1./3.-.5))+smp(uv+d*(2./3.-.5))); vec3 b=a*.5+.25*(smp(uv-d*.5)+smp(uv+d*.5)); float lb=dot(b,L); lb=lb/(1.+lb); c=(lb<mn||lb>mx)?a:b; } }
  float open=1.; vec4 ck=vec4(0.); if(uCkOn>.5){ ck=texture2D(uCk,uv); open=1.-texture2D(uCk,uSunUV).a; }
  vec3 b=texture2D(uBloom,uv).rgb; c=c*.965+b*.0085;
  if(uSunVis>.01){ float ov=0.; for(int i=0;i<5;i++){ vec2 o=i==0?vec2(0.):vec2(cos(float(i)*1.57),sin(float(i)*1.57))*.006; ov+=step(1.,texture2D(uDepth,uSunUV+o).r)*sqrt(clamp(texture2D(uCl,uSunUV+o).a,0.,1.)); } ov*=.2*uSunVis*open; vec2 d=(uv-uSunUV)*vec2(uAspect,1.); float r=length(d); c+=uSunCol*ov*(.0017/(r*r+.008)+.022*exp(-r*7.));
    vec2 g=(vec2(.5)-uSunUV); for(int i=1;i<5;i++){ float k=float(i)*.42; float q=length((uv-(uSunUV+g*k*1.35))*vec2(uAspect,1.)); float s=.02+.022*float(i); c+=uSunCol*ov*.010*smoothstep(s,s*.75,q)*vec3(.6+.4*sin(k*5.),.7,1.1-.3*k*.5); } }
  vec2 q=uv-.5; c*=1.-dot(q,q)*.55;
  float vg=1.-dot(q,q)*.55; c=tone(c*uExp); if(ck.a>.002) c=c*(1.-ck.a)+tone((min(ck.rgb,vec3(60.))/ck.a+b*.006)*vg*uExp)*ck.a; // blended after tone mapping: clean edges against a bright sky
  c=mix(c,vec3(c.r*.6+.35,c.g*.3,c.b*.3),uHit*smoothstep(.25,.75,length(q)));
  float n=fract(sin(dot(gl_FragCoord.xy+uTime*61.,vec2(12.9898,78.233)))*43758.5453); c+=(n-.5)*uG;
  gl_FragColor=vec4(c,1.);
}`;

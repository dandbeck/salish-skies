import numpy as np,json
from scipy import ndimage as nd
from PIL import Image,ImageDraw
r=.25;M=40;n=6080; H=np.load('H.npy');R=np.load('R.npy');lab=np.load('blab.npy');B=lab>0;m=np.load('masks.npz');d=np.load('r25.npz'); G=d['G']
Bd=nd.binary_dilation(B,iterations=3); can=m['can']; paved=nd.binary_dilation(m['asph']|m['conc'],iterations=8)
# cars: car-sized blocks on paving
b=(H>.75)&(H<2.9)&~Bd; b=nd.binary_opening(b,np.ones((4,4))); l,k=nd.label(b); cars=[]
for i,s in enumerate(nd.find_objects(l),1):
    q=l[s]==i; a=q.sum()*r*r
    if a<4 or a>42 or not (q&paved[s]).sum()>.4*q.sum() or can[s][q].mean()>.6: continue
    z,x=np.nonzero(q); h=H[s][q]
    if np.percentile(h,90)>2.8: continue
    X=np.stack([x-x.mean(),z-z.mean()]); T=np.linspace(0,np.pi,60,endpoint=False); best=min(((np.ptp(X[0]*np.cos(t)+X[1]*np.sin(t))*np.ptp(-X[0]*np.sin(t)+X[1]*np.cos(t)),t) for t in T)); t=best[1]
    u=(X[0]*np.cos(t)+X[1]*np.sin(t))*r; v=(-X[0]*np.sin(t)+X[1]*np.cos(t))*r; L,W=np.ptp(u)+r,np.ptp(v)+r; u0,v0=(u.max()+u.min())/2,(v.max()+v.min())/2
    if W>L: L,W,t,u0,v0=W,L,t+np.pi/2,v0,-u0
    nw=max(1,round(W/2.5)); nl=max(1,round(L/5.6)); w=W/nw; ll=L/nl
    if not(1.35<w<3.0 and 2.9<ll<7.2) or a/(L*W)<.55: continue
    for i_ in range(nl):
        for j_ in range(nw):
            uu=u0+(i_-(nl-1)/2)*ll; vv=v0+(j_-(nw-1)/2)*w; cars.append((((s[1].start+x.mean())*r+uu*np.cos(t)-vv*np.sin(t))-M,((s[0].start+z.mean())*r+uu*np.sin(t)+vv*np.cos(t))-M,t,min(ll-.1,5.4),float(np.percentile(h,85))))
print('cars',len(cars))
# fences: long thin things .9-2.3 m high
A=(H>.85)&(H<2.5)&~Bd&~can; op=nd.binary_opening(A,np.ones((5,5))); th=A&~nd.binary_dilation(op,iterations=2); th=nd.binary_closing(th,iterations=1)
segs=[]; K=22
yy,xx=np.nonzero(th); used=np.zeros_like(th); rng=np.random.default_rng(1); order=rng.permutation(len(xx))
ang=np.linspace(0,np.pi,90,endpoint=False); st=np.arange(-K,K+1); ca,sa=np.cos(ang),np.sin(ang)
OX=np.round(st[None]*ca[:,None]).astype(int); OY=np.round(st[None]*sa[:,None]).astype(int); tw=nd.binary_dilation(th)
for j in order:
    x,y=xx[j],yy[j]
    if used[y,x] or not(80<x<n-80 and 80<y<n-80): continue
    v=tw[y+OY,x+OX].mean(1); a=v.argmax()
    if v[a]<.72: continue
    c,s_=ca[a],sa[a]; ends=[]
    for sg in (1,-1):
        k_=0;miss=0
        while True:
            k_+=1; X=int(round(x+sg*k_*c));Y=int(round(y+sg*k_*s_))
            if not(4<X<n-4 and 4<Y<n-4): break
            if tw[Y,X]: miss=0
            else:
                miss+=1
                if miss>5: break
        ends.append(sg*(k_-miss))
    if ends[0]-ends[1]<14: continue
    qs=np.arange(ends[1],ends[0]+1); X=np.round(x+qs*c).astype(int); Y=np.round(y+qs*s_).astype(int); prof=H[Y,X]; prof=prof[prof>.6]
    side=lambda k:(H[np.round(y+qs*s_+k*c).astype(int).clip(0,n-1),np.round(x+qs*c-k*s_).astype(int).clip(0,n-1)]<.45).mean()
    if len(prof)<8 or np.percentile(prof,85)-np.percentile(prof,20)>.55 or max(side(4),side(5))<.72 or max(side(-4),side(-5))<.72 or min(max(side(5),0),1)+side(-5)<1.3: used[Y,X]=True; continue
    im=Image.new('1',(n,n)) if 0 else None
    for q in range(ends[1],ends[0]+1):
        X=int(round(x+q*c));Y=int(round(y+q*s_)); used[Y-3:Y+4,X-3:X+4]=True
    p0=(x+ends[1]*c,y+ends[1]*s_);p1=(x+ends[0]*c,y+ends[0]*s_); hh=np.median([H[int(round(y+q*s_)),int(round(x+q*c))] for q in range(ends[1],ends[0]+1) if H[int(round(y+q*s_)),int(round(x+q*c))]>.6] or [1.6])
    segs.append((p0[0]*r-M,p0[1]*r-M,p1[0]*r-M,p1[1]*r-M,float(np.clip(hh,1.,2.1))))
print('fences',len(segs),sum(np.hypot(s[2]-s[0],s[3]-s[1]) for s in segs))
json.dump(dict(cars=[[float(q) for q in c] for c in cars],fences=segs),open('extras.json','w'))
im=Image.open('i_shade.png').resize((n,n)).convert('RGB'); D=ImageDraw.Draw(im); f=lambda v:(v+M)/r
for s in segs: D.line([(f(s[0]),f(s[1])),(f(s[2]),f(s[3]))],fill=(255,180,0),width=3)
for c in cars:
    q=[(f(c[0]+u*np.cos(c[2])-v*np.sin(c[2])),f(c[1]+u*np.sin(c[2])+v*np.cos(c[2]))) for u,v in ((-2.2,-.9),(2.2,-.9),(2.2,.9),(-2.2,.9))]; D.polygon(q,outline=(0,255,255))
im.crop((2700,3100,3700,3800)).save('x_c.png')

import numpy as np,json
from scipy import ndimage as nd
from pyproj import Transformer
from PIL import Image,ImageDraw
rng=np.random.default_rng(5)
T=Transformer.from_crs(4326,26910,always_xy=True); r=.25;M=40;n=6080;S=1440
d=np.load('r25.npz'); G,D,Ig,Igc=d['G'],d['D'],d['Ig'],d['Igc']; H=np.load('H.npy'); lab=np.load('blab.npy'); B=lab>0
E=json.load(open('osm_area.json'))['elements']; roofs=json.load(open('roofs.json'))
f=lambda q:(lambda p:((p[0]-511920+52000+40)/r,(5426920-p[1]-64160+40)/r))(T.transform(q['lon'],q['lat']))
ways=[(e.get('tags') or {},[f(q) for q in e['geometry']]) for e in E if e['type']=='way' and 'geometry' in e]
def lines(cond,w=1):
    im=Image.new('1',(n,n)); D_=ImageDraw.Draw(im)
    for t,g in ways:
        if cond(t): D_.line(g,fill=1,width=w,joint='curve')
    return np.asarray(im).copy()
def polys(cond):
    im=Image.new('1',(n,n)); D_=ImageDraw.Draw(im)
    for t,g in ways:
        if cond(t) and len(g)>2: D_.polygon(g,fill=1)
    return np.asarray(im).copy()
edt=lambda m:nd.distance_transform_edt(m)*r
sdf=lambda m:np.where(m,-edt(m)+r/2,edt(~m)-r/2).astype('f4')
RD=('residential','secondary','tertiary','construction')
isroad=lambda t:t.get('highway') in RD and t.get('surface')!='unpaved'
major=lambda t:t.get('highway') in ('secondary','tertiary')
Is=nd.gaussian_filter(Ig,1.2); low=nd.maximum_filter(H,3)<.4; can=nd.maximum_filter(nd.gaussian_filter(np.clip(H,0,40),2),5)>2.5; can&=~nd.binary_dilation(B,iterations=6)
cl=lines(isroad); dc,ic=nd.distance_transform_edt(~cl,return_indices=True); dc=dc*r
ref=nd.gaussian_filter(np.where(low,Ig,np.nan_to_num(Is)),6)[tuple(ic)]; ref=nd.gaussian_filter(ref,8)
mj=lines(major); dm=edt(~mj)
lim=np.where(dm<9,8.,6.8); core=np.where(dm<9,3.4,2.6)
thr=np.minimum((ref+1290)/2,1130)
cand=(dc<lim)&((Is<thr)|(dc<core)|(nd.maximum_filter(H,9)>.4)&(dc<core+1.))&~nd.binary_dilation(B,iterations=4)
disk=lambda k:np.hypot(*np.mgrid[-k:k+1,-k:k+1])<=k+.3
# parked cars hide the paving under them: count their footprints as paving
cb=nd.binary_opening((H>.5)&(H<2.9)&~nd.binary_dilation(B,iterations=3),np.ones((5,5))); l,k=nd.label(cb); a=np.bincount(l.ravel())*r*r; cb=(l>0)&(a[l]>3.5)&(a[l]<70); cm=nd.mean(can,l,range(k+1)); cb&=cm[l]<.5; cb=nd.binary_dilation(cb,disk(4))
cand|=cb&(dc<lim+.6)
cand=nd.binary_closing(cand,disk(9)); cand=nd.binary_opening(cand,disk(9)); 
l,k=nd.label(cand); on=np.unique(l[cl]); cand=np.isin(l,on[on>0]); l,k=nd.label(~cand); a=np.bincount(l.ravel()); cand|=(a[l]<160)&(l>0)
s=nd.gaussian_filter(np.clip(sdf(cand),-5,5),9); road=s<0
sr=sdf(road); print('road m2',road.sum()*r*r)
# paths and trails
pathw=lambda t:t.get('highway') in ('footway','path','cycleway') and t.get('footway')!='crossing'
walk=lines(lambda t:t.get('footway')=='sidewalk',6)|lines(lambda t:pathw(t) and t.get('surface') in ('concrete','paved') ,6)
trail=lines(lambda t:t.get('highway')=='cycleway' and t.get('name','').startswith('Gallop'),12); ptr=lines(lambda t:pathw(t) and t.get('footway')!='sidewalk' and not t.get('name','').startswith('Gallop') and t.get('surface') not in ('concrete','paved'),6)
# other asphalt: dark, smooth, open and level
gm=nd.gaussian_gradient_magnitude(nd.gaussian_filter(G,2),2)/r
oth=((Is<1010)&low|cb)&~can&~road&(gm<.30)&~nd.binary_dilation(B,iterations=2)
oth=nd.binary_closing(oth,disk(7))&~nd.binary_dilation(B,iterations=2); oth=nd.binary_opening(oth,disk(6)); l,k=nd.label(oth); a=nd.sum(oth,l,range(k+1))*r*r; dk=nd.mean(Is<1030,l,range(k+1)); tr=nd.maximum(nd.binary_dilation(road,iterations=6),l,range(k+1)); oth=(l>0)&(dk[l]>.45)&((a[l]>260)|(a[l]>90)&tr[l].astype(bool))
for t,g in []: pass
water=polys(lambda t:t.get('natural')=='water' or t.get('golf')=='water_hazard')&~road
oth&=~nd.binary_dilation(water,iterations=8)
near=edt(~(road|B))<22; l,k=nd.label(oth); m=nd.maximum(near,l,range(k+1)); oth&=m[l].astype(bool)
s=nd.gaussian_filter(np.clip(sdf(oth),-3,3),6); oth=s<0
# driveways: straight strip from each house's front to its road
minor=lines(lambda t:t.get('highway') in RD+('service',)); droad=edt(~road); drv=np.zeros((n,n),bool); im=Image.new('1',(n,n)); DD=ImageDraw.Draw(im); nd_=0
INS=.42
for o in roofs:
    o['door']=None
    if not(55<o['area']<420) or o['top']<3: continue
    c,s_=np.cos(o['a']),np.sin(o['a']); W=lambda u,v:((o['x']+u*c-v*s_+M)/r,(o['z']+u*s_+v*c+M)/r); best=None
    big=[p for p in o['parts'] if (p[1]-p[0])*(p[3]-p[2])>9]
    for p in big:
        for ax,sg in ((0,1),(0,-1),(1,1),(1,-1)):
            e0,e1=(p[2],p[3]) if ax==0 else (p[0],p[1]); face=(p[1] if sg>0 else p[0]) if ax==0 else (p[3] if sg>0 else p[2]); w=e1-e0-2*INS
            if w<3.1: continue
            dw=5. if w>6. else 2.7
            for off in np.arange(e0+INS+dw/2+.3,e1-INS-dw/2-.25,.6) if w>dw+.6 else [ (e0+e1)/2 ]:
                P=lambda k,q:(face+sg*k,off+q) if ax==0 else (off+q,face+sg*k)
                ks=np.arange(.6,34,.5); xy=np.array([W(*P(k_,0)) for k_ in ks]); xi=np.clip(xy.astype(int),0,n-1); dr=droad[xi[:,1],xi[:,0]]; hit=np.argmax(dr<=.25) if (dr<=.25).any() else -1
                if hit<3: continue
                L=ks[hit]; q=np.array([W(*P(k_,q_)) for k_ in ks[:hit] for q_ in (-dw/2+.4,0,dw/2-.4)]).astype(int); q=np.clip(q,0,n-1); hh=H[q[:,1],q[:,0]]; bb=B[q[:,1],q[:,0]].mean(); cc=can[q[:,1],q[:,0]].mean(); ii=np.median(Is[q[:,1],q[:,0]])
                if bb>.06: continue
                g0=G[xi[0,1],xi[0,0]]; sc=L*.5+cc*14+max(0,(ii-1000)/60)+ (0 if dw>3 else 5.)+ (3 if p[4]>4.6 else 0)
                if best is None or sc<best[0]: best=(sc,L,ax,sg,face,off,dw,ii,[W(*P(-.3,-dw/2-.2)),W(*P(-.3,dw/2+.2)),W(*P(L+.8,dw/2+.5)),W(*P(L+.8,-dw/2-.5))],g0,p[4])
    if best and best[1]<30:
        o['door']=[int(best[2]),int(best[3]),float(best[4]),float(best[5]),float(best[6]),float(best[9])]; nd_+=1
        if best[7]>930: DD.polygon(best[8],fill=1)
        else:
            i2=Image.new('1',(n,n)); ImageDraw.Draw(i2).polygon(best[8],fill=1); oth|=np.asarray(i2)
drv=np.asarray(im)&~road; print('driveways',nd_)
json.dump(roofs,open('roofs2.json','w'))
conc=(drv|walk)&~road; oth&=~conc&~road; asph=road|oth|(polys(lambda t:t.get('amenity')=='parking')&(Is<1100)&low)
# --- colour painting, sRGB 0..1
def tone(I,lo,hi): return np.clip((I-lo)/(hi-lo),0,1).astype('f4')[...,None]
F4=lambda a:np.asarray(a,'f4')
col3=lambda a,b,t: F4(np.array(a)/255)*(1-t.astype('f4'))+F4(np.array(b)/255)*t.astype('f4')
fb=lambda sg: (lambda q:(q-q.mean())/q.std())(nd.gaussian_filter(rng.standard_normal((n//4,n//4)).astype('f4'),sg)).repeat(4,0).repeat(4,1)
f1,f2,f3=[nd.gaussian_filter(fb(s_),2) for s_ in (2,8,30)]
Ib=nd.gaussian_filter(Ig,.8); Iw=nd.gaussian_filter(Ig,10)
veg=tone(Iw+f2*40,1080,1340)
C=col3((124,112,88),(108,110,72),veg)                                  # bare ground to grass
C=C*(1+.05*f2[...,None]+.05*f1[...,None]); C*=1+F4([.03,.0,-.02])*f3[...,None]
C*=(.62+.46*tone(Ib,700,1500))
fl=nd.gaussian_filter(can.astype('f4'),5)[...,None]; FF=col3((66,58,40),(58,64,38),np.clip(.5+.3*f2,0,1)[...,None])*(.92+.12*f1[...,None]); C=C*(1-fl*.8)+FF*1.12*fl*.8
sh=(H>.35)&(H<2.2)&~asph&~conc&~B; shs=nd.gaussian_filter(sh.astype('f4'),1.5)[...,None]; C=C*(1-shs*.6)+F4(np.array([66,78,44])/255)*shs*.6
con=polys(lambda t:t.get('landuse')=='construction' ) ; cs=nd.gaussian_filter((con&~can).astype('f4'),6)[...,None]*(1-.6*veg); C=C*(1-cs)+col3((120,104,82),(158,142,116),tone(Ib,800,1400))*(1+.05*f1[...,None])*cs
def put(mask,c,sg=.6):
    global C
    a=nd.gaussian_filter(mask.astype('f4'),sg)[...,None]; C*=(1-a); C+=F4(c)*a
fw=polys(lambda t:t.get('golf') in('fairway','tee','green') or t.get('leisure')=='pitch'); put(fw&~can,col3((92,116,56),(110,132,66),np.clip(.5+.35*f2,0,1)[...,None]),3)
put(polys(lambda t:t.get('golf')=='green'),np.array([112,140,72])/255,2); put(polys(lambda t:t.get('golf')=='bunker' or t.get('natural')=='sand'),np.array([196,184,150])/255,1.5)
put(ptr&~asph,col3((112,98,76),(140,124,98),tone(Ib,900,1400)),1.5); put(trail&~road,col3((126,116,98),(150,140,120),tone(Ib,800,1300)),1.5)
unp=lines(lambda t:t.get('highway') in ('residential','service') and t.get('surface') in ('unpaved','gravel','compacted'),16); put(unp&~asph,col3((112,102,86),(144,132,112),tone(Ib,900,1400)),2)
hi=nd.maximum_filter(H,5)>.3; Ir=nd.gaussian_filter(np.where(hi,ref,Ig),.7); AS=col3((58,58,60),(112,111,107),tone(np.minimum(Ir,ref*1.12),420,1080))*(1+.02*f1[...,None])
shoulder=(edt(~road)<1.1)&(dm<11)&~conc; put(shoulder&~asph,np.array([132,124,108])/255,1.2)
put(asph,np.where(road[...,None],AS,col3((60,60,62),(116,114,108),tone(Ir,420,1080))),.5)
put(conc,col3((146,142,133),(178,174,164),np.clip(.5+.25*f2+.2*f1,0,1)[...,None]),.5)
# markings: edge lines on the through roads, crossings
sm=nd.gaussian_filter(sr,2); el=(np.abs(sm+1.15)<.13)&(dm<9)&road
for t,g in ways:
    if t.get('highway') in RD and not major(t): pass
jn=nd.binary_dilation(lines(lambda t:isroad(t) and not major(t)),iterations=26); put(el&~jn,np.array([205,203,196])/255*.93,.45)
cw=Image.new('1',(n,n)); CD=ImageDraw.Draw(cw)
for t,g in ways:
    if t.get('footway')=='crossing':
        for (x0,y0),(x1,y1) in zip(g,g[1:]):
            L=np.hypot(x1-x0,y1-y0); 
            if L<4: continue
            ux,uy=(x1-x0)/L,(y1-y0)/L
            for q in np.arange(1.6,L-1.6,4.4): CD.polygon([(x0+ux*(q+a)-uy*b,y0+uy*(q+a)+ux*b) for a,b in ((0,-5),(2.2,-5),(2.2,5),(0,5))],fill=1)
put(np.asarray(cw)&nd.binary_erosion(road,iterations=1),np.array([200,198,190])/255*.95,.4)
# soft contact shade under buildings, cars and crowns
occ=nd.gaussian_filter(np.where(B,1.,np.clip(H,0,3)/3*.6).astype('f4'),5); C*=1-.2*np.clip(occ,0,1)[...,None]
C[water]=np.array([40,52,44])/255
C=np.clip(C,0,1); m=int(M/r); C=C[m:-m,m:-m]
im=Image.fromarray((C*255+.5).astype('u1')); np.save('col.npy',(C*255+.5).astype('u1'))
im.resize((4096,4096),Image.LANCZOS).save('out/g4.webp',quality=72,method=6); im.resize((2048,2048),Image.LANCZOS).save('out/g2.webp',quality=78,method=6)
del C,AS,FF,cs,con,Ir,hi,f1,f2,f3,veg,occ,fl,shs,sh,Ib,Iw; import gc; gc.collect()
# --- edge fields at 0.7 m
R=1.4
ctr=np.full((n,n),9.,'f4')
# signed distance to the painted centre line of the through roads
sgn=Image.new('L',(n,n),0); SD=ImageDraw.Draw(sgn)
for t,g in ways:
    if major(t):
        for (x0,y0),(x1,y1) in zip(g,g[1:]):
            L=max(np.hypot(x1-x0,y1-y0),1e-3); nx,ny=-(y1-y0)/L*12,(x1-x0)/L*12; SD.polygon([(x0,y0),(x1,y1),(x1+nx,y1+ny),(x0+nx,y0+ny)],fill=1)
# recentre the line between the two real kerbs
sg=np.asarray(sgn)>0; ctr=np.where(sg,dm,-dm); ctr=nd.gaussian_filter(np.clip(ctr,-4,4),2.); ctr=np.where((dm<3)&~nd.binary_dilation(lines(lambda t:isroad(t) and not major(t)),iterations=22),ctr,9.)
def pack(A):
    A=A[m:-m,m:-m]; z=nd.zoom(A,2048/5760,order=1,grid_mode=True,mode='nearest'); return np.clip(np.round(z/R*127+128),0,255).astype('u1')
ch=[nd.gaussian_filter(np.clip(sdf(asph),-3,3),1.6),nd.gaussian_filter(np.clip(sdf(conc),-3,3),1.2),ctr,nd.gaussian_filter(np.clip(sdf(water),-3,3),3)]
Q=np.stack([pack(a) for a in ch],2); Q[...,2]=np.where(Q[...,2]==255,255,Q[...,2]); Image.fromarray(Q,'RGBA').save('out/e.webp',lossless=True,exact=True,method=6)
# --- heights, 2.5 m posts, 1 cm steps
g=G.copy()
for wl in (water,):
    l,k=nd.label(wl)
    for i in range(1,k+1): q=l==i; g[q]=np.percentile(G[q],8)
gs=nd.gaussian_filter(g,3.2); P=(np.arange(577)*2.5+M)/r-.5; zz,xx=np.meshgrid(P,P,indexing='ij'); h=nd.map_coordinates(gs,[zz,xx],order=1); np.save('hloc.npy',h)
q=np.round((h-40)*100).astype(np.int64); p=q.copy(); p[1:,1:]=q[1:,1:]-q[1:,:-1]-q[:-1,1:]+q[:-1,:-1]; p[0,1:]=q[0,1:]-q[0,:-1]; p[1:,0]=q[1:,0]-q[:-1,0]; zg=np.where(p>=0,2*p,-2*p-1).astype('<u2'); u=zg.view('u1'); import gzip; open('out/h.bin','wb').write(gzip.compress(np.concatenate([u.reshape(-1,2)[:,0],u.reshape(-1,2)[:,1]]).tobytes(),9,mtime=0))
np.savez_compressed('masks.npz',road=road,asph=asph,conc=conc,water=water,can=can)
im.resize((1440,1440),Image.LANCZOS).save('g_s.png'); im.crop((2700,2850,3700,3650)).save('g_c.png'); im.crop((1100,3700,2100,4500)).save('g_c2.png')

"""Stage 2: encoded imagery + height pyramid. usage: bake_2_tiles.py prep|base|urban [worker n]"""
import numpy as np,cv2,sys,os,gzip,pickle,shapely,json
from PIL import Image
sys.path.insert(0,os.path.dirname(__file__))
from bake_1_base import load,E0,N1,S
OUT="/home/user/plane-game/data"; cv2.setNumThreads(2)
enc=lambda r:np.clip(r/0.9,0,1)**(1/2.2)
dec=lambda v:v**2.2*0.9
def save(p,a,q=76):
    os.makedirs(os.path.dirname(p),exist_ok=True); Image.fromarray(a,"RGBA").save(p,"WEBP",quality=q,method=4,exact=True,alpha_quality=60)
def prep():
    w=np.load("raw/water10.npy"); out=np.lib.format.open_memmap("raw/rgba.npy","w+",np.uint8,(S,S,4))
    B=[np.load(f"raw/{k}.npy",mmap_mode="r") for k in("red","green","blue","nir")]
    wa=cv2.GaussianBlur(w,(0,0),.7)
    for y in range(0,S,2048):
        y0,y1=max(0,y-16),min(S,y+2064); x=np.stack([(b[y0:y1].astype(np.float32)-1000)/10000 for b in B[:3]],-1); x=np.maximum(x,0.002)
        # calm water noise but keep ships / wakes
        sm=cv2.GaussianBlur(x,(0,0),3.5); W=w[y0:y1]>0; W=cv2.erode(W.astype(np.uint8),np.ones((5,5)))>0
        calm=np.clip((.035-np.abs(x-sm).max(-1))/.02,0,1)*W; x=x*(1-calm[...,None])+sm*calm[...,None]
        # gentle local contrast + vibrance on land
        lum=x.mean(-1,keepdims=True); sat=np.where(W[...,None],1.0,1.18); x=np.maximum(lum+(x-lum)*sat,0.001)
        v=(enc(x)*255+.5).astype(np.uint8); a=255-(wa[y0:y1]//2)
        s=slice(y-y0,y-y0+min(2048,S-y)); out[y:y+2048,:,:3]=v[s]; out[y:y+2048,:,3]=a[s]
    out.flush()
    cnt=np.zeros((32,32),int)
    for sql,f in (("select id,height,num_floors,class,subtype,name,roof_shape,src,wkb from 'raw/bld.parquet'","bld"),("select subtype,class,flags,name,wkb from 'raw/seg.parquet' where subtype in ('road','rail') and class not in ('subway','unknown')","seg"),("select subtype,class,wkb from 'raw/landuse.parquet'","lu"),("select subtype,class,wkb from 'raw/infra.parquet' where subtype in ('airport','pier','transit','quay') and class in ('taxiway','taxilane','apron','pier','parking','quay','helipad')","inf")):
        df,g=load(sql); b=shapely.bounds(g).astype(np.float32); pickle.dump((df.drop(columns="wkb"),g,b),open(f"raw/{f}.pkl","wb")); print(f,len(g),flush=True)
        if f=="bld":
            cx=((b[:,0]+b[:,2])/2-E0)//5120; cy=(N1-(b[:,1]+b[:,3])/2)//5120; k=(cx>=0)&(cx<32)&(cy>=0)&(cy<32); np.add.at(cnt,(cy[k].astype(int),cx[k].astype(int)),1)
    np.save("raw/bcount.npy",cnt); print(cnt)
def henc(h):
    v=np.where(h<200,h*20,4000+(h-200)*2); return np.clip(np.round(v),0,65535).astype(np.int32)
def hpack(hs):
    out=[]
    for h in hs:
        v=henc(h); p=v.copy(); p[1:,1:]-=v[1:,:-1]+v[:-1,1:]-v[:-1,:-1]; p[0,1:]-=v[0,:-1]; p[1:,0]-=v[:-1,0]
        z=((p<<1)^(p>>31)).astype(np.uint32).astype(np.uint16).ravel(); out+= [(z&255).astype(np.uint8).tobytes(),(z>>8).astype(np.uint8).tobytes()]
    return gzip.compress(b"".join(out),9,mtime=0)
def base(i,n):
    A=np.load("raw/rgba.npy",mmap_mode="r"); D=np.load("raw/demc.npy",mmap_mode="r"); tot=[0,0]
    lv={5:A}
    if i==0:
        pass
    pyr=np.load("raw/pyr.npy",allow_pickle=True).item()
    for L in range(0,5):   # parent level; children L+1
        img=A if L==4 else pyr[L+1]; k=0
        for y in range(2**L):
            for x in range(2**L):
                k+=1
                if k%n!=i: continue
                a=np.ascontiguousarray(img[y*1024:(y+1)*1024,x*1024:(x+1)*1024]); p=f"{OUT}/img/{L}/{x}_{y}.webp"
                allw=(a[...,3]<130).mean()>.995
                save(p,a,60 if allw else 76); tot[0]+=os.path.getsize(p)
                step=2**(5-(L+1)); m=257 if L==4 else 129; st=step if L==4 else step*2; span=(m-1)*st
                src=D if L==4 else pyr["d%d"%(L+1)]; ss=st if L==4 else 1
                hs=[]
                for cy in(0,1):
                    for cx in(0,1):
                        Y=(y*2+cy)*(m-1);X=(x*2+cx)*(m-1); hs.append(np.asarray(src[Y*ss:Y*ss+span//(1 if L==4 else st)+1:ss,X*ss:X*ss+(m-1)*ss+1:ss]) if L==4 else src[Y:Y+m,X:X+m])
                b=hpack(hs); q=f"{OUT}/hgt/{L}/{x}_{y}.bin"; os.makedirs(os.path.dirname(q),exist_ok=True); open(q,"wb").write(b); tot[1]+=len(b)
    print("base",i,[t/1e6 for t in tot])
def pyr():
    A=np.load("raw/rgba.npy",mmap_mode="r"); D=np.load("raw/demc.npy"); o={}; cur=A
    for L in range(4,-1,-1):
        n=512*2**L; cur=cv2.resize(np.asarray(cur),(n,n),interpolation=cv2.INTER_AREA); o[L]=cur
        st=2**(5-L)*2; g=cv2.GaussianBlur(D,(0,0),st*.35); g[D==0]=np.minimum(g[D==0],0) if L==4 else g[D==0]; o["d%d"%L]=g[::st,::st].copy()
    np.save("raw/pyr.npy",o,allow_pickle=True); save(f"{OUT}/img/root.webp",o[0],82)
    b=hpack([o["d0"]]); open(f"{OUT}/root.bin","wb").write(b)
    c=cv2.resize(D[:-1,:-1],(1024,1024),interpolation=cv2.INTER_AREA); wm=cv2.resize(np.load("raw/water10.npy"),(1024,1024),interpolation=cv2.INTER_AREA); c[wm>127]=0
    v=henc(c); z=v.astype(np.uint16); open(f"{OUT}/world.bin","wb").write(gzip.compress((z&255).astype(np.uint8).tobytes()+(z>>8).astype(np.uint8).tobytes(),9,mtime=0))
WR=dict(motorway=13,trunk=14,primary=14,secondary=12,tertiary=10,residential=8,unclassified=8,living_street=7,service=4.5,pedestrian=6,footway=1.8,path=1.5,track=3,cycleway=2.5,bridleway=2,steps=1.5,standard_gauge=3.2)
GR=dict(park=(.05,.095,.035),grass=(.06,.11,.04),pitch=(.045,.12,.04),fairway=(.045,.12,.035),green=(.05,.16,.05),tee=(.05,.15,.05),rough=(.05,.09,.035),bunker=(.42,.36,.25),playground=(.2,.15,.1),golf_course=(.045,.1,.035),cemetery=(.055,.1,.04),construction=(.2,.17,.13),quarry=(.25,.22,.18),track=(.2,.08,.06),schoolyard=(.12,.12,.11),retail=(.13,.13,.125),industrial=(.15,.15,.145),commercial=(.13,.13,.125),recreation_ground=(.05,.11,.04),meadow=(.07,.12,.045),flowerbed=(.1,.09,.05),water_hazard=(.02,.03,.03),beach=(.3,.26,.19))
RF=np.array([(.10,.10,.105),(.16,.16,.155),(.07,.068,.07),(.22,.21,.2),(.13,.09,.07),(.09,.1,.11),(.3,.3,.29),(.12,.11,.095)],np.float32)
def urban(i,n):
    A=np.load("raw/rgba.npy",mmap_mode="r"); nir=np.load("raw/nir.npy",mmap_mode="r"); red=np.load("raw/red.npy",mmap_mode="r"); P={f:pickle.load(open(f"raw/{f}.pkl","rb")) for f in("bld","seg","lu","inf")}; wat=pickle.load(open("raw/waterpoly.pkl","rb")); wb=shapely.bounds(wat)
    cells=json.load(open("raw/urban.json")); tot=0; R=2048
    for j,(cx,cy) in enumerate(cells):
        if j%n!=i: continue
        rows=[]
        for qy in(0,1):
            row=[]
            for qx in(0,1):
                x0=E0+cx*5120+qx*2560; y1=N1-cy*5120-qy*2560; M=40; ext=(x0-M,y1-2560-M,x0+2560+M,y1+M); sc=1/1.25; RR=int((2560+2*M)*sc)
                rng=np.random.default_rng(cx*1000+cy*10+qx+2*qy)
                def pt(c): return np.round(np.column_stack([(c[:,0]-ext[0])*sc,(ext[3]-c[:,1])*sc])*16).astype(np.int32)
                def sel(b): return np.nonzero((b[:,0]<ext[2])&(b[:,2]>ext[0])&(b[:,1]<ext[3])&(b[:,3]>ext[1]))[0]
                im=np.empty((RR,RR,3),np.float32); im[:]=(.085,.095,.065)
                def poly(g,c,t=im):
                    for p in shapely.get_parts(g):
                        if shapely.get_type_id(p)!=3: continue
                        rs=[pt(shapely.get_coordinates(p.exterior))]+[pt(shapely.get_coordinates(r)) for r in p.interiors]; cv2.fillPoly(t,rs,c,cv2.LINE_AA,4)
                def line(g,c,w,t=im):
                    for p in shapely.get_parts(g):
                        if shapely.get_type_id(p)==1: cv2.polylines(t,[pt(shapely.get_coordinates(p))],False,c,max(1,int(round(w*sc))),cv2.LINE_AA,4)
                # vegetation speckle from NDVI
                px=int((ext[0]-E0)/10);py=int((N1-ext[3])/10);N=int((2560+2*M)/10)
                def sub(a): return cv2.copyMakeBorder(np.asarray(a[max(py,0):py+N,max(px,0):px+N]),max(-py,0),max(py+N-S,0),max(-px,0),max(px+N-S,0),cv2.BORDER_REPLICATE)
                ni=(sub(nir).astype(np.float32)-1000);re=(sub(red).astype(np.float32)-1000); nd=(ni-re)/np.maximum(ni+re,50); nd=cv2.resize(nd,(RR,RR),interpolation=cv2.INTER_CUBIC)
                df,g,b=P["lu"]; I=sel(b); I=I[np.argsort(-shapely.area(g[I]))]
                for k in I:
                    c=GR.get(df["class"].iat[k])
                    if c: poly(g[k],c)
                nz=cv2.GaussianBlur(rng.standard_normal((RR,RR)).astype(np.float32),(0,0),2.2); nz/=nz.std()
                tree=np.clip((nd-.52)*4+nz*.75-.15,0,1); tree=tree*(cv2.GaussianBlur((im[...,1]>.105).astype(np.float32),(0,0),1.5)<.5)
                tc=np.stack([.02+.012*nz.clip(-1,1),.042+.02*nz.clip(-1,1),.016+.006*nz.clip(-1,1)],-1); im=im*(1-tree[...,None])+tc*tree[...,None]; im=im.astype(np.float32).copy()
                def poly2(g_,c): poly(g_,c,im)
                df,g,b=P["inf"]
                for k in sel(b):
                    c=df["class"].iat[k]
                    if c in("parking",): poly2(g[k],(.1,.1,.103))
                    elif c in("apron","helipad","quay"): poly2(g[k],(.24,.235,.225))
                    elif c in("taxiway","taxilane"): poly2(g[k],(.13,.13,.13)) if shapely.get_type_id(g[k])!=1 else line(g[k],(.13,.13,.13),22,im)
                df,g,b=P["seg"]; I=sel(b); cl=df["class"].values
                I=sorted(I,key=lambda k:WR.get(cl[k],0))
                for k in I:
                    w=WR.get(cl[k]); 
                    if not w or "is_tunnel" in str(df["flags"].iat[k]): continue
                    if w>=7: line(g[k],(.17,.168,.16),w+3.5,im)
                for k in I:
                    w=WR.get(cl[k])
                    if not w or "is_tunnel" in str(df["flags"].iat[k]): continue
                    line(g[k],(.16,.155,.145) if w<3 else ((.12,.1,.085) if cl[k]=="standard_gauge" else (.072,.072,.076)),w,im)
                df,g,b=P["bld"]
                I=sel(b); ar=shapely.area(g[I])
                for k,a in zip(I,ar):
                    if a<20: continue
                    c=RF[rng.integers(8)]*(.8+.5*rng.random()); 
                    if a>1500: c=RF[[1,3,6][rng.integers(3)]]
                    poly2(shapely.transform(g[k],lambda q:q+np.array([-1.6,1.9])),(.022,.024,.028)); poly2(g[k],tuple(float(v) for v in c))
                wm=np.zeros((RR,RR),np.float32)
                for k in sel(wb): poly(wat[k],1.0,wm)
                df,g,b=P["inf"]; 
                im=im*(1-wm[...,None])+np.array([.014,.022,.022],np.float32)*wm[...,None]; im=im.astype(np.float32).copy()
                for k in sel(b):
                    if df["class"].iat[k]=="pier":
                        for t,c in((im,(.17,.155,.135)),(wm,0.0)): (poly if shapely.get_type_id(g[k])!=1 else (lambda G,C,T:line(G,C,3,T)))(g[k],c,t)
                q=2; W2=RR//q; im=cv2.resize(im,(W2,W2),interpolation=cv2.INTER_AREA); wm=cv2.resize(wm,(W2,W2),interpolation=cv2.INTER_AREA)
                # pan-sharpen: keep satellite low-frequency colour, inject synthetic high-frequency
                base_=dec(np.dstack([sub(A[...,c]) for c in range(3)]).astype(np.float32)/255); lo=cv2.resize(base_,(W2,W2),interpolation=cv2.INTER_CUBIC).clip(.002)
                bl=cv2.GaussianBlur(im,(0,0),4.2); ratio=np.clip((im+.01)/(bl+.01),.35,2.6)
                same=(1-np.abs(wm-cv2.GaussianBlur(wm,(0,0),3)))[...,None]
                o=lo*ratio
                # near shorelines the 10 m pixels mix land/water; lean on the synthetic colour
                o=o*same+(.5*o+.5*im)*(1-same)
                v=(enc(o)*255+.5).clip(0,255).astype(np.uint8); al=(255-127*wm).astype(np.uint8); m=int(M/2.5)
                row.append(np.dstack([v,al])[m:m+1024,m:m+1024])
            rows.append(np.hstack(row))
        full=np.vstack(rows)
        a=cv2.resize(full,(1024,1024),interpolation=cv2.INTER_AREA); p=f"{OUT}/img/5/{cx}_{cy}.webp"; save(p,a,74); tot+=os.path.getsize(p)
        for qy in(0,1):
            for qx in(0,1):
                p=f"{OUT}/img/6/{cx*2+qx}_{cy*2+qy}.webp"; save(p,np.ascontiguousarray(full[qy*1024:qy*1024+1024,qx*1024:qx*1024+1024]),66); tot+=os.path.getsize(p)
        print(i,cx,cy,round(tot/1e6,1),flush=True)
if __name__=="__main__":
    m=sys.argv[1]
    if m=="prep": prep()
    elif m=="pyr": pyr()
    else: globals()[m](int(sys.argv[2]),int(sys.argv[3]))

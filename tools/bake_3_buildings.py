"""Stage 3: compact building cells (5.12 km), bridges, runways, landmarks."""
import numpy as np,pickle,json,shapely,gzip,os,sys
from shapely import STRtree
sys.path.insert(0,os.path.dirname(__file__))
from bake_1_base import T,E0,N1,S
from bake_2_tiles import dec
OUT="/home/user/plane-game/data"; os.makedirs(OUT+"/bld",exist_ok=True)
df,g,b=pickle.load(open("raw/bld.pkl","rb")); ar=shapely.area(g); c=shapely.centroid(g); cx=shapely.get_x(c);cy=shapely.get_y(c)
k=(ar>28)&(cx>E0+50)&(cx<E0+S*10-50)&(cy<N1-50)&(cy>N1-S*10+50); df=df[k].reset_index(drop=True);g=g[k];ar=ar[k];cx=cx[k];cy=cy[k]; print(len(g))
h=df.height.to_numpy(float,na_value=np.nan); fl=df.num_floors.to_numpy(float,na_value=np.nan)
h=np.where(np.isnan(h)&~np.isnan(fl),fl*3.15+1.5,h); 
# City of Vancouver 2009 measured heights
v=json.load(open("raw/van.geojson"))["features"]; vg=[];vh=[];vp=[]
for f in v:
    if f["geometry"] and f["properties"]["hgt_agl"]: vg.append(shapely.geometry.shape(f["geometry"]));vh.append(f["properties"]["hgt_agl"]);vp.append(f["properties"]["rooftype"]=="Pitched")
vg=shapely.transform(np.array(vg),lambda q:np.column_stack(T.transform(q[:,0],q[:,1]))); vh=np.array(vh);vp=np.array(vp); va=shapely.area(vg)
t=STRtree(vg); qi,ti=t.query(c[k],predicate="within"); up=0; pit=np.full(len(g),-1)
for i,j in zip(qi,ti):
    if .5<ar[i]/va[j]<2:
        pit[i]=vp[j]
        if np.isnan(h[i]) or (abs(vh[j]-h[i])>5 and np.isnan(fl[i])): h[i]=vh[j];up+=1
print("vancouver heights",up)
rng=np.random.default_rng(1); r=rng.random(len(g))
guess=np.where(ar<60,3.2,np.where(ar<320,5.2+2.6*r,np.where(ar<1200,6+5*r,7+5*r))); miss=np.isnan(h)|(h<2.2); h=np.where(miss,guess,h); h=np.minimum(h,205)
print("missing heights",miss.mean())
D=np.load("raw/demc.npy",mmap_mode="r"); gx=(cx-E0)/20;gy=(N1-cy)/20; i0=gy.astype(int);j0=gx.astype(int); base=np.min([D[i0,j0],D[i0+1,j0],D[i0,j0+1],D[i0+1,j0+1]],0)
A=np.load("raw/rgba.npy",mmap_mode="r"); col=np.array(A[((N1-cy)/10).astype(int),((cx-E0)/10).astype(int)])[:,:3]
c565=((col[:,0]>>3).astype(np.uint16)<<11)|((col[:,1]>>2).astype(np.uint16)<<5)|(col[:,2]>>3)
house=(ar<420)&(h<12.5)
rect=shapely.minimum_rotated_rectangle(g[house]); hc=shapely.get_coordinates(rect).reshape(-1,5,2); e1=hc[:,1]-hc[:,0]; e2=hc[:,2]-hc[:,1]; l1=np.hypot(*e1.T);l2=np.hypot(*e2.T)
sw=l1<l2; L=np.where(sw,l2,l1);W=np.where(sw,l1,l2); d=np.where(sw[:,None],e2,e1); ang=np.arctan2(-d[:,1],d[:,0])%np.pi   # in x/z (z=-north)
sh=np.sqrt(np.clip(ar[house]/np.maximum(L*W,1),.5,1)); mid=(hc[:,0]+hc[:,2])/2
hi=np.nonzero(house)[0]; pi=np.nonzero(~house)[0]
sg=shapely.simplify(g[pi],0.9); parts=[];
cxi=((cx-E0)//5120).astype(int);cyi=((N1-cy)//5120).astype(int); cell=cyi*32+cxi
tall=0; tot=0; stats={}
hcell=cell[hi]; pcell=cell[pi]
u16=lambda a:np.clip(np.round(a),0,65535).astype("<u2").tobytes()
index={}
for ce in np.unique(cell):
    X0=E0+(ce%32)*5120;Y1=N1-(ce//32)*5120
    a=np.nonzero(hcell==ce)[0]; H=hi[a]
    # sort by subcell so draw ranges are spatial (4x4 of 1280 m)
    sc=np.minimum(((mid[a,0]-X0)//1280).clip(0,3)+4*((Y1-mid[a,1])//1280).clip(0,3),15).astype(int); o=np.argsort(sc,kind="stable"); a=a[o];H=H[o]; ranges=np.searchsorted(sc[o],np.arange(17))
    Q=12.5
    out=[np.array(ranges,"<u4").tobytes(),u16((mid[a,0]-X0)*Q),u16((Y1-mid[a,1])*Q),u16(L[a]*sh[a]*10),u16(W[a]*sh[a]*10),u16(h[H]*10),u16(ang[a]/np.pi*65535),u16(base[H]*10),c565[H].astype("<u2").tobytes()]
    p=np.nonzero(pcell==ce)[0]; nv=[];vx=[];meta=[]
    for q in p:
        i=pi[q]
        for pt in shapely.get_parts(sg[q]):
            if shapely.get_type_id(pt)!=3: continue
            rc=shapely.get_coordinates(pt.exterior)[:-1]
            if len(rc)<3 or len(rc)>250: 
                if len(rc)<3: continue
                rc=shapely.get_coordinates(pt.simplify(4).exterior)[:-1]
            sgn=np.sum(rc[:,0]*np.roll(rc[:,1],-1)-np.roll(rc[:,0],-1)*rc[:,1])
            if abs(sgn)<50: continue
            if sgn<0: rc=rc[::-1]
            nv.append(len(rc)); vx.append(rc); meta.append((h[i],base[i],c565[i],(1 if pit[i]==1 else 0)))
    if nv:
        V=np.vstack(vx); me=np.array(meta); out+=[u16(np.array(nv)),u16(me[:,0]*10),u16(me[:,1]*10),u16(me[:,2]),u16(me[:,3]),u16((V[:,0]-X0+200)*11.5),u16((Y1-V[:,1]+200)*11.5)]
        tall+=(me[:,0]>30).sum()
    head=np.array([len(a),len(nv),sum(nv)],"<u4").tobytes()
    bb=gzip.compress(head+b"".join(out),9,mtime=0); open(f"{OUT}/bld/{ce%32}_{ce//32}.bin","wb").write(bb); tot+=len(bb); index[f"{ce%32}_{ce//32}"]=[int(len(a)),int(len(nv))]
print("cells",len(index),"MB",tot/1e6,"tall",tall,"houses",len(hi),"polys",len(pi))
json.dump(index,open(OUT+"/bld/index.json","w"),separators=(",",":"))

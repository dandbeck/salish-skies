"""Stage 4: 491 km backdrop ring (Olympics, Vancouver Island, Coast Range). EOxCloudless 2016, CC BY 4.0."""
import numpy as np,cv2,urllib.request,io,os,sys
from PIL import Image
from pyproj import Transformer
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,os.path.dirname(__file__)); from bake_2_tiles import enc,dec,save,hpack,henc
E0,N1=430000-163840,5508840+163840; n=3072; step=160; z=9; H=20037508.342789244
T=Transformer.from_crs(32610,3857,always_xy=True); k=np.arange(0,n+16,16)
X,Y=np.meshgrid(E0+(k+.5)*step,N1-(k+.5)*step); mx,my=T.transform(X,Y); ts=2*H/2**z; px=(mx+H)/ts*256-.5;py=(H-my)/ts*256-.5
x0,x1,y0,y1=int(px.min()//256),int(px.max()//256),int(py.min()//256),int(py.max()//256); M=np.zeros(((y1-y0+1)*256,(x1-x0+1)*256,3),np.uint8)
def f(t):
    x,y=t; b=urllib.request.urlopen(f"https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg",timeout=30).read(); M[(y-y0)*256:(y-y0+1)*256,(x-x0)*256:(x-x0+1)*256]=np.asarray(Image.open(io.BytesIO(b)).convert("RGB"))
L=[(x,y) for x in range(x0,x1+1) for y in range(y0,y1+1)]; print(len(L))
with ThreadPoolExecutor(8) as ex: list(ex.map(f,L))
g=np.arange(n,dtype=np.float32)/16; u,v=np.meshgrid(g,g); P=lambda a,o:cv2.remap((a-o*256).astype(np.float32),u,v,cv2.INTER_LINEAR)
im=cv2.remap(M,P(px,x0),P(py,y0),cv2.INTER_CUBIC).astype(np.float32)/255
ref=np.load("raw/pyr.npy",allow_pickle=True).item()[1].astype(np.float32); D=np.load("raw/demfar.npy"); D=np.where(np.abs(D-cv2.medianBlur(D,5))>500,cv2.medianBlur(D,5),D)
ds=cv2.resize(D[:-1,:-1],(n,n),interpolation=cv2.INTER_LINEAR); c=slice(1024,2048); lin=im**2.2
rl=dec(ref[...,:3]/255); cur=lin[c,c]
# quantile match on land and water separately
water=(ds<=1.0)&(im.mean(-1)<.38); out=np.zeros_like(lin)
rw=ref[...,3]<190
for m,mr in((water,rw),(~water,~rw)):
    for ch in range(3):
        q=np.linspace(.5,99.5,60); a=np.percentile(cur[...,ch][m[c,c]],q); b=np.percentile(rl[...,ch][mr],q); a=np.maximum.accumulate(a+np.arange(60)*1e-6); out[...,ch][m]=np.interp(lin[...,ch][m],a,b)
deep=np.array([.010,.019,.027],np.float32); f_=np.clip((out.max(-1)-.05)/.03,0,1)[...,None]*.8+.1; f_[out[...,2]>out[...,1]*1.15]=.05; out=np.where(water[...,None],deep*(1-f_)+out*f_,out)
wa=cv2.GaussianBlur(water.astype(np.float32),(0,0),.6); rg=np.dstack([(enc(out)*255).astype(np.uint8),(255-127*wa).astype(np.uint8)]); 
D=np.maximum(D,0); 
import json; tot=0
for ty in range(3):
    for tx in range(3):
        if tx==1 and ty==1: continue
        a=np.ascontiguousarray(rg[ty*1024:ty*1024+1024,tx*1024:tx*1024+1024]); p=f"/home/user/plane-game/data/img/far/{tx}_{ty}.webp"; save(p,a,72); tot+=os.path.getsize(p)
        h=D[ty*512:ty*512+513,tx*512:tx*512+513]; b=hpack([h[y:y+257,x:x+257] for y in(0,256) for x in(0,256)]); q=f"/home/user/plane-game/data/hgt/far/{tx}_{ty}.bin"; os.makedirs(os.path.dirname(q),exist_ok=True); open(q,"wb").write(b); tot+=len(b)
print(tot/1e6); rg[c,c,:3]=ref[...,:3]; cv2.imwrite("far.jpg",cv2.resize(rg[...,:3],(1000,1000),interpolation=cv2.INTER_AREA)[...,::-1])

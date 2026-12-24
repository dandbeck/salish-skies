"""Stage 1: masks + cleaned DEM. Inputs in raw/ (Sentinel-2 bands, terrarium DEM, Overture parquet)."""
import numpy as np, duckdb, shapely, cv2
from pyproj import Transformer
from rasterio import features
from rasterio.transform import from_origin
E0,N1,S=430000,5508840,16384
T=Transformer.from_crs(4326,32610,always_xy=True)
def load(sql):
    df=duckdb.connect().execute(sql).df(); g=shapely.from_wkb([bytes(b) for b in df.wkb])
    return df,shapely.transform(g,lambda c:np.column_stack(T.transform(c[:,0],c[:,1])))
if __name__=="__main__":
    df,g=load("select * from 'raw/water.parquet' where subtype in ('ocean','lake','river','reservoir','water','pond','canal') and class not in ('wastewater','fountain')")
    k=np.isin(shapely.get_type_id(g),(3,6))&(shapely.area(g)>1500); df=df[k];g=g[k]; print(len(g),df.subtype.value_counts().to_dict())
    import pickle; pickle.dump(g,open("raw/waterpoly.pkl","wb"))
    big=features.rasterize(((x,255) for x in g),(S,S),transform=from_origin(E0,N1,10,10),dtype="uint8")
    np.save("raw/water10.npy",big)
    d=np.load("raw/dem.npy")
    med=cv2.medianBlur(d,5); bad=(np.abs(d-med)>150)|(d<-450)|(d>3300); print("bad",bad.sum()); d[bad]=med[bad]
    w=features.rasterize(((x,1) for x in g),(8193,8193),transform=from_origin(E0-10,N1+10,20,20),dtype="uint8",all_touched=False)
    n,lab,st,_=cv2.connectedComponentsWithStats(w,connectivity=8); print("components",n)
    order=np.argsort(lab.ravel(),kind="stable"); ls=lab.ravel()[order]; b=np.searchsorted(ls,np.arange(n+1)); fd=d.ravel()
    lvl=np.zeros(n,np.float32)
    for i in range(1,n):
        v=fd[order[b[i]:b[i+1]]]; p=np.percentile(v,[10,35,90])
        lvl[i]= 0 if p[0]<4 else (p[1] if p[2]-p[0]<60 else np.nan)
    L=lvl[lab]; m=(w>0)&~np.isnan(L)
    land=(w==0); d[land]=np.maximum(d[land],1.2)
    d[m]=L[m]
    # flatten runways
    df,rg=load("select * from 'raw/infra.parquet' where subtype='airport' and class='runway'")
    for name,x in zip(df.name,rg):
        z=x.buffer(120 if shapely.get_type_id(x)==1 else 60); a=features.rasterize([(z,1)],(8193,8193),transform=from_origin(E0-10,N1+10,20,20),dtype="uint8")
        ys,xs=np.nonzero(a)
        if len(ys)<20: continue
        y0,y1,x0,x1=max(ys.min()-30,0),ys.max()+30,max(xs.min()-30,0),xs.max()+30
        sub=d[y0:y1,x0:x1]; aa=cv2.GaussianBlur(a[y0:y1,x0:x1].astype(np.float32),(0,0),2)
        # plane fit
        A=np.column_stack([xs-x0,ys-y0,np.ones(len(xs))]); h=d[ys,xs]; c,*_=np.linalg.lstsq(A,h,rcond=None)
        gy,gx=np.mgrid[0:sub.shape[0],0:sub.shape[1]]; pl=np.maximum(gx*c[0]+gy*c[1]+c[2],2.0)
        ww=(w[y0:y1,x0:x1]==0); sub[ww]=(sub*(1-aa)+pl*aa)[ww]
    np.save("raw/demc.npy",d.astype(np.float32)); print(d.min(),d.max())

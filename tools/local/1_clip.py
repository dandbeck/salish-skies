import laspy,numpy as np,sys
X0,Z0,S=-52000,64160,1440; M=40
E0,E1=511920+X0-M,511920+X0+S+M; N1,N0=5426920-Z0+M,5426920-Z0-S-M
from multiprocessing import Pool
def f(t):
    out=[]
    with laspy.open(f'dl/{t}.laz') as r:
        n=r.header.point_count
        for c in r.chunk_iterator(4_000_000):
            x=np.asarray(c.x);y=np.asarray(c.y); m=(x>E0)&(x<E1)&(y>N0)&(y<N1)
            if m.any():
                c=c[m]; out.append(np.stack([x[m]-511920-X0,5426920-y[m]-Z0,np.asarray(c.z),np.asarray(c.intensity),np.asarray(c.classification),np.asarray(c.return_number),np.asarray(c.number_of_returns),np.asarray(c.gps_time)%1e6],1).astype(np.float32))
    a=np.concatenate(out) if out else np.zeros((0,8),np.float32); print(t,n,len(a)); return a
with Pool(4) as p: r=p.map(f,['1_2_1','1_2_2','1_2_3','1_2_4'])
a=np.concatenate(r); np.save('pts.npy',a); print(a.shape,a.min(0),a.max(0)); print(np.unique(a[:,4],return_counts=True)); print(np.percentile(a[:,3],[1,5,25,50,75,95,99]))

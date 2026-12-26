# 25 cm rasters from the clipped point cloud
import numpy as np
from scipy import ndimage as nd
S=1440; r=.25; M=40; n=int((S+2*M)/r); N=n*n
a=np.load('pts.npy',mmap_mode='r')
c=np.load('r.npz'); DTM5=c['DTM']
gs=np.zeros(N,'f8');gc=np.zeros(N,'f4'); top=np.full(N,-1e9,'f4'); s_i=np.zeros(N,'f8');s_c=np.zeros(N,'f4'); t_i=np.zeros(N,'f8'); t_c=np.zeros(N,'f4'); cnt=np.zeros(N,'f4'); mul=np.zeros(N,'f4'); gnd=np.zeros(N,'f4')
for i in range(0,len(a),12_000_000):
    b=np.asarray(a[i:i+12_000_000]); b=b[b[:,4]!=7]
    x=(b[:,0]+M)/r; z=(b[:,1]+M)/r; k=np.clip(z.astype('i4'),0,n-1)*n+np.clip(x.astype('i4'),0,n-1)
    h=b[:,2]-DTM5[np.clip((z/2).astype('i4'),0,n//2-1),np.clip((x/2).astype('i4'),0,n//2-1)]
    m=h<60; b=b[m];k=k[m];h=h[m]
    m=b[:,4]==2; gs+=np.bincount(k[m],b[m,2],N); gc+=np.bincount(k[m],minlength=N)
    np.maximum.at(top,k,b[:,2]); cnt+=np.bincount(k,minlength=N); mul+=np.bincount(k[(b[:,6]>1)&(b[:,5]==1)],minlength=N)
    m=(h<.5)&(b[:,6]==b[:,5]); s_i+=np.bincount(k[m],b[m,3]*b[m,6]**.3,N); s_c+=np.bincount(k[m],minlength=N)
    m=(b[:,5]==1); t_i+=np.bincount(k[m],b[m,3],N); t_c+=np.bincount(k[m],minlength=N)
def fill(A,sg=2):
    m=np.isnan(A); ii=nd.distance_transform_edt(m,return_distances=False,return_indices=True); B=A[tuple(ii)]; return np.where(m,nd.gaussian_filter(B,sg),A).astype('f4')
q=lambda s,c: np.where(c>0,s/np.maximum(c,1),np.nan).reshape(n,n)
G=fill(q(gs,gc),4); top[top<-1e8]=np.nan; D=fill(top.reshape(n,n),.7)
np.savez('r25.npz',G=G,D=D,Ig=fill(q(s_i,s_c),2),Igc=s_c.reshape(n,n),It=fill(q(t_i,t_c),.7),cnt=cnt.reshape(n,n),mul=(mul/np.maximum(t_c,1)).reshape(n,n),gc=gc.reshape(n,n))
print('ok')

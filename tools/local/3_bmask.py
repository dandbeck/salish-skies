import numpy as np
from scipy import ndimage as nd
from PIL import Image
d=np.load('r25.npz'); G,D,mul,It=d['G'],d['D'],d['mul'],d['It']; r=.25
H=D-nd.minimum_filter(nd.gaussian_filter(G,1),3)
# plane residual in 7x7
def pres(Z,k=7):
    y,x=np.mgrid[-(k//2):k//2+1,-(k//2):k//2+1].astype('f4'); x=x*r;y=y*r; n=k*k
    u=lambda A,w: nd.correlate(A,w)
    m=nd.uniform_filter(Z,k); m2=nd.uniform_filter(Z*Z,k); bx=u(Z,x)/(x*x).sum(); by=u(Z,y)/(y*y).sum()
    return np.sqrt(np.maximum(m2-m*m-(bx*bx+by*by)*(x*x).sum()/n,0)),bx,by
Z=(D-D.mean()).astype('f8'); R,bx,by=pres(Z)
np.save('H.npy',H.astype('f4')); np.save('R.npy',R.astype('f4'))
up=H>2.0
sm=nd.uniform_filter((mul>.25).astype('f4'),5)
planar=up&(R<.10)&(sm<.45)
planar=nd.binary_opening(planar,iterations=2)
seed=nd.binary_opening(planar,np.ones((5,5)))
lab,n=nd.label(nd.binary_closing(seed,iterations=3)&up)
ar=nd.sum(np.ones_like(lab),lab,range(1,n+1))*r*r; keep=np.zeros(n+1,bool); keep[1:]=ar>12
core=keep[lab]
# grow to eaves: up cells near core, low penetration
g=core.copy()
for _ in range(5): g|=nd.binary_dilation(g)&up&(sm<.6)&(R<.8)
g=nd.binary_opening(nd.binary_closing(g,iterations=3)&up,np.ones((6,6)))
lab,n=nd.label(g); ar=nd.sum(g,lab,range(1,n+1))*r*r; pf=nd.sum(planar&g,lab,range(1,n+1))*r*r/ar; print(n,(ar>20).sum())
keep=np.zeros(n+1,bool); keep[1:]=(ar>14)&(pf>.35); g=keep[lab]; lab,n=nd.label(g); print('buildings',n); np.save('blab.npy',lab.astype('i4'))
sh=np.asarray(Image.open('i_shade.png').resize(H.shape[::-1])).astype('u1'); im=np.stack([sh]*3,2); im[g,0]=np.minimum(255,im[g,0]//2+128); e=g^nd.binary_erosion(g); im[e]=[255,255,0]
im=Image.fromarray(im); im.resize((1520,1520),Image.LANCZOS).save('bm.png'); im.crop((2700,2900,3900,4000)).save('bm_c.png')

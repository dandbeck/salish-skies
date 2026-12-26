import numpy as np, json
from scipy import ndimage as nd
d=np.load('r25.npz'); r=.25; M=40; S=1440
G=d['G']; H=np.load('H.npy'); lab=np.load('blab.npy'); R=np.load('R.npy')
bl=nd.binary_dilation(lab>0,iterations=4)
f=lambda A:A.reshape(A.shape[0]//2,2,A.shape[1]//2,2)
C=f(np.where(bl,0,np.clip(H,0,60))).max((1,3)); mul=f(d['mul']).mean((1,3)); It=f(d['It']).mean((1,3)); gc=f(d['gc']).sum((1,3)); cnt=f(d['cnt']).sum((1,3))
pen=nd.uniform_filter(gc,7)/np.maximum(nd.uniform_filter(cnt,7),.1); rr=.5
s1=nd.gaussian_filter(C,1.1); s2=nd.gaussian_filter(C,2.0)
mx=lambda A,k:nd.maximum_filter(A,footprint=np.hypot(*np.mgrid[-k:k+1,-k:k+1])<=k+.3)==A
pk=((mx(s1,3)&(s1<9))|(mx(s2,4)&(s1>=9)))&(s1>2.2)
# drop thin poles, wires, fences: need some canopy area round the top
sup=nd.uniform_filter((C>np.maximum(1.5,.45*s2)).astype('f4'),5); rough=f(R).mean((1,3)); pk&=(sup>.5)&(nd.uniform_filter(mul,5)+rough>.18)
z,x=np.nonzero(pk); mk=np.zeros(C.shape,'i4'); mk[z,x]=np.arange(1,len(x)+1)
from scipy.ndimage import distance_transform_edt as edt
mask=C>np.maximum(1.5,.35*nd.maximum_filter(s2,9))
# nearest-peak allocation, capped by canopy mask, gives crown radius
di,ii=edt(mk==0,return_indices=True); own=np.where(mask&(di<14),mk[tuple(ii)],0); area=np.bincount(own.ravel(),minlength=len(x)+1)[1:]*rr*rr
idx=np.arange(1,len(x)+1); h=nd.maximum(C,own,idx) if len(x) else 0; h=np.maximum(h,s1[z,x]); mean=nd.mean(C,own,idx); I=nd.mean(It,own,idx); P=nd.mean(pen,own,idx); mu=nd.mean(mul,own,idx)
rad=np.sqrt(np.maximum(area,.8)/np.pi); pt=(h-mean)/h
print(len(x),'h',np.percentile(h,[5,25,50,75,95,99]),'rad',np.percentile(rad,[5,25,50,75,95])); 
for n_,v in (('I',I),('P',P),('pt',pt),('mu',mu)): print(n_,np.percentile(v,[5,25,50,75,95]))
np.savez('trees.npz',x=x*rr-M+.25,z=z*rr-M+.25,h=h,r=rad,I=I,P=P,pt=pt,mu=mu)
from PIL import Image,ImageDraw
v=np.clip(I/1000,0,1); im=Image.fromarray((np.clip(C/30,0,1)*255).astype('u1')).convert('RGB'); D=ImageDraw.Draw(im)
for i in range(len(x)): D.point((x[i],z[i]),fill=(255,60,60) if P[i]<.12 else (80,255,80))
im.crop((1200,1300,2100,2100)).save('t_c.png')

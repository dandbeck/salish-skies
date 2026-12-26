import numpy as np,json,gzip
S=1440
roofs=json.load(open('roofs2.json')); ex=json.load(open('extras.json')); t=np.load('trees.npz')
i=lambda v,k:int(round(v*k))
B=[]
for o in roofs:
    if not(8<o['x']<S-8 and 8<o['z']<S-8): continue
    if o['iou']<.55 or o['err']>.8: print('skip',o['area'],o['iou'],o['err']); continue
    dr=o.get('door'); d=[1+dr[0]*2+(dr[1]>0),i(dr[2],100),i(dr[3],100),i(dr[4],10)] if dr else [0]
    P=[]
    for p in o['parts']: P+=[i(p[0],100),i(p[1],100),i(p[2],100),i(p[3],100),i(p[4],100),i(p[5],100),int(p[6])+2*int(p[7])+4*int(p[8])]
    B.append([i(o['x'],50),i(o['z'],50),i(o['a'],10000),i(o['base'],100),i(o['lo'],100),i(o['area'],1),d,P])
ins=lambda x,z:4<x<S-4 and 4<z<S-4
C=[[i(c[0],50),i(c[1],50),i(c[2],1000),i(c[3],20),i(c[4],50)] for c in ex['cars'] if ins(c[0],c[1])]
F=[[i(v,50) for v in s] for s in ex['fences'] if ins(*s[:2]) and ins(*s[2:4])]
h=gzip.compress(json.dumps(dict(b=B,c=C,f=F),separators=(',',':')).encode(),9,mtime=0); open('out/o.bin','wb').write(h)
x,z,hh,r,I,P,pt,mu=[t[k] for k in ('x','z','h','r','I','P','pt','mu')]
k=(x>1)&(x<S-1)&(z>1)&(z<S-1)&(hh<62)
dec=((P>.105)&(hh>4))|(I<890); small=hh<5; arb=~dec&(pt<.20)&(hh<17)&(hh>5); kind=np.where(small,np.where(pt>.45,0,3),np.where(dec,2,np.where(arb,3,0)))
# cedar: broad for its height
kind=np.where((kind==0)&(r/hh>.21)&(hh>9),1,kind)
sl=(kind==2)&(hh>19)&(r/hh<.17); print('slim tall to conifer',sl.sum()); kind=np.where(sl,0,kind)   # a tall narrow crown is a conifer, whatever its return strength
print('kinds fir cedar bare-in-winter evergreen-broadleaf/shrub',np.bincount(kind[k]),k.sum())
rr=np.clip(r*1.12,.7,8); rr=np.where(kind<2,np.maximum(rr,hh*.095),rr); 
A=np.zeros((k.sum(),8),'u1'); X=np.round(x[k]*40).astype('<u2');Z=np.round(z[k]*40).astype('<u2'); A[:,0:2]=X.view('u1').reshape(-1,2);A[:,2:4]=Z.view('u1').reshape(-1,2);A[:,4]=np.round(hh[k]*4);A[:,5]=np.round(rr[k]*25);A[:,6]=kind[k];A[:,7]=np.clip((I[k]-600)/3,0,255)
o=np.lexsort((X//200,Z//200)); A=A[o]; open('out/t.bin','wb').write(gzip.compress(A.T.tobytes(),9,mtime=0)); print(len(B),len(C),len(F))

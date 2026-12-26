import numpy as np, sys, json
from scipy import ndimage as nd
from multiprocessing import Pool
d=np.load('r25.npz'); G=d['G']; D=d['D']; lab=np.load('blab.npy'); r=.25; M=40
gx=nd.gaussian_filter(D,1.5,order=(0,1))/r; gz=nd.gaussian_filter(D,1.5,order=(1,0))/r
sl=nd.find_objects(lab)
def model(P,X,Y):
    Z=np.zeros_like(X)
    for p in P:
        x0,x1,y0,y1,e,s,ax,h0,h1=p
        ins=(X>=x0)&(X<=x1)&(Y>=y0)&(Y<=y1)
        if ax==0: q=np.minimum(Y-y0,y1-Y); a,b=X-x0,x1-X
        else: q=np.minimum(X-x0,x1-X); a,b=Y-y0,y1-Y
        if h0: q=np.minimum(q,a)
        if h1: q=np.minimum(q,b)
        Z=np.maximum(Z,np.where(ins,e+s*q,0))
    return Z
def loss(P,X,Y,F,H,W):
    Z=model(P,X,Y); on=Z>0
    er=np.where(F&on,np.minimum(np.abs(Z-H),2.),np.where(F!=on,2.2*W,0)); return er.sum()
def fit(i):
    s=sl[i-1]; pad=8
    s0=slice(max(s[0].start-pad,0),s[0].stop+pad); s1=slice(max(s[1].start-pad,0),s[1].stop+pad)
    m=lab[s0,s1]==i; Z=D[s0,s1]; g=G[s0,s1]; me=nd.binary_erosion(m,iterations=2)
    zz,xx=np.nonzero(m); cx,cz=xx.mean(),zz.mean()
    ring=nd.binary_dilation(m,iterations=5)&~m; base=float(np.percentile(g[ring],50)); lo=float(np.percentile(g[ring],3)); area=m.sum()*r*r
    u=gx[s0,s1][me];v=gz[s0,s1][me]; mag=np.hypot(u,v); ok=(mag>.12)&(mag<1.6); best=None
    def rectarea(t):
        c,s_=np.cos(t),np.sin(t); a=(xx-cx)*c+(zz-cz)*s_; b=-(xx-cx)*s_+(zz-cz)*c; return (np.percentile(a,99)-np.percentile(a,1))*(np.percentile(b,99)-np.percentile(b,1))
    T=np.linspace(0,np.pi/2,60,endpoint=False); ra=np.array([rectarea(t) for t in T]); tr=T[ra.argmin()]
    ang=tr
    if ok.sum()>.35*me.sum():
        w=mag[ok]; ph=np.angle((w*np.exp(4j*np.arctan2(v[ok],u[ok]))).sum())/4; coh=abs((w*np.exp(4j*np.arctan2(v[ok],u[ok]))).sum())/w.sum()
        dd=abs((ph-tr+np.pi/4)%(np.pi/2)-np.pi/4)
        if coh>.5 or dd<.2: ang=ph%(np.pi/2)
    c,s_=np.cos(ang),np.sin(ang); a=((xx-cx)*c+(zz-cz)*s_)*r; b=(-(xx-cx)*s_+(zz-cz)*c)*r
    st=.5 if area<700 else 1.; A=np.arange(a.min()-1.,a.max()+1.,st); B=np.arange(b.min()-1.,b.max()+1.,st); X,Y=np.meshgrid(A,B)
    px=(X*c-Y*s_)/r+cx; pz=(X*s_+Y*c)/r+cz
    F=nd.map_coordinates(m.astype('f4'),[pz,px],order=1)>.5; Hh=nd.map_coordinates(Z,[pz,px],order=1)-base
    if F.sum()<8: return None
    W=1.; types=[(ax,h0,h1) for ax in (0,1) for h0 in (0,1) for h1 in (0,1)]
    def polish(P,k,its=14):
        L=loss(P,X,Y,F,Hh,W); step=[1.,1.,1.,1.,.8,.2]
        for it in range(its):
            imp=False
            for j in range(6):
                for sg in (1,-1):
                    q=list(P[k]); q[j]+=sg*step[j]
                    if q[1]-q[0]<1.8 or q[3]-q[2]<1.8 or q[5]<0 or q[5]>1.4 or q[4]<1.8: continue
                    Q=P[:k]+[q]+P[k+1:]; l=loss(Q,X,Y,F,Hh,W)
                    if l<L-1e-6: P,L,imp=Q,l,True; break
            if not imp:
                step=[t*.5 for t in step]
                if step[0]<.12: break
        return P,L
    def seedrects(R):
        # biggest residual blob, its box and its largest inscribed-ish box
        l,n=nd.label(nd.binary_opening(R,np.ones((3,3)))); 
        if not n: return []
        k=np.bincount(l.ravel())[1:].argmax()+1; yy,xx_=np.nonzero(l==k)
        if len(yy)*st*st<3: return []
        f=lambda q0,q1:[A[int(np.percentile(xx_,q0))]-st/2,A[int(np.percentile(xx_,q1))]+st/2,B[int(np.percentile(yy,q0))]-st/2,B[int(np.percentile(yy,q1))]+st/2]
        return [f(1,99),f(12,88)]
    P=[];L=F.sum()*2.2*W; maxp=8
    for k in range(maxp):
        Zm=model(P,X,Y); R=F&((Zm==0)|(Hh-Zm>.3)) if P else F
        bestc=None
        for bx in seedrects(R):
            ins=(X>=bx[0])&(X<=bx[1])&(Y>=bx[2])&(Y<=bx[3])&F
            if ins.sum()<4: continue
            hh=Hh[ins]; e=max(2.,float(np.percentile(hh,12)))
            cand=[bx+[max(2.,float(np.median(hh))),0.,0,0,0]]+[bx+[e,.42,*t] for t in types]
            sc=sorted(cand,key=lambda q:loss(P+[q],X,Y,F,Hh,W))[:3]
            for q in sc:
                Q,l=polish(P+[q],len(P),8)
                if bestc is None or l<bestc[1]: bestc=(Q,l)
        if bestc is None: break
        Q,l=bestc
        for j in range(len(Q)): Q,l=polish(Q,j,6)
        # try other types after polish
        for j in range(len(Q)):
            for t in types:
                q=Q[:j]+[Q[j][:6]+list(t)]+Q[j+1:]; l2=loss(q,X,Y,F,Hh,W)
                if l2<l*.985: Q,l=q,l2
        if l>L-max(2.2/st/st,.012*F.sum()): break
        P,L=Q,l
    if not P: return None
    # joint polish
    for _ in range(2):
        for j in range(len(P)): P,L=polish(P,j,6)
    X0=(cx+s1.start)*r-M; Z0=(cz+s0.start)*r-M; Zm=model(P,X,Y); on=(Zm>0)&F
    return dict(id=int(i),x=float(X0),z=float(Z0),a=float(ang),base=base,lo=lo,area=float(area),parts=[[float(t) for t in p] for p in P],err=float(np.median(np.abs(Zm-Hh)[on])) if on.any() else 9.,iou=float(((Zm>0)&F).sum()/((Zm>0)|F).sum()),top=float(np.percentile(Hh[F],98)))
if __name__=='__main__':
    n=lab.max(); ids=range(1,n+1)
    with Pool(4) as p: out=[o for o in p.imap(fit,ids,chunksize=4) if o]
    json.dump(out,open('roofs.json','w')); e=np.array([o['err'] for o in out]); iou=np.array([o['iou'] for o in out]); print(len(out),'med err',np.median(e),'p90',np.percentile(e,90),'iou',np.median(iou),np.percentile(iou,10),'parts',np.bincount([len(o['parts']) for o in out]))

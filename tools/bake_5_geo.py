import sys,os,json,numpy as np,shapely
from shapely.ops import linemerge
sys.path.insert(0,os.path.dirname(__file__)); from bake_1_base import load,T
OX,OZ=511920,5426920
w=lambda c:[[round(float(x-OX),1),round(float(OZ-y),1)] for x,y in c]
df,g=load("select name,class,wkb from 'raw/seg.parquet' where subtype='road' and flags like '%is_bridge%' and name is not null and class in ('motorway','trunk','primary','secondary')")
df2,g2=load("select name,class,wkb from 'raw/infra.parquet' where subtype='bridge' and name is not null")
spec=[ # name regex, deck m, type, tower height m, tower positions along (fraction), width
("Lions Gate Bridge",61,"susp",111,[.17,.425],12),("Ironworkers",52,"truss",85,[.36,.62],24),("Port Mann Bridge",45,"cable",163,[.36,.60],46),
("Alex Fraser Bridge",56,"cable",154,[.36,.58],30),("Golden Ears Bridge",42,"cable",85,[.40,.50,.60,.70],28),("Granville Bridge",28,"plain",0,[],22),("Burrard (Street )?Bridge",28,"truss",44,[.45,.55],24),
("Cambie (Street )?Bridge",14,"plain",0,[],26),("Oak Street Bridge",24,"plain",0,[],20),("Knight Street Bridge",24,"plain",0,[],26),("Arthur Laing Bridge",22,"plain",0,[],20),("Queensborough Bridge",24,"plain",0,[],20),("SkyBridge",45,"cable",123,[.33,.67],12),("Pattullo Bridge",45,"arch",75,[.4,.6],16)]
out=[]
for nm,deck,ty,th,tp,wd in spec:
    cand=[]
    for d,G in((df2,g2),(df,g)):
        k=d.name.str.contains(nm,regex=True)&~d.name.str.contains("Bike|Cycleway|Sidewalk|Multi|Rail|Ramp"); 
        for x in G[k.values]:
            if shapely.get_type_id(x) in(3,6):
                r=shapely.get_coordinates(shapely.minimum_rotated_rectangle(x)); a=(r[0]+r[1])/2;b=(r[2]+r[3])/2;c=(r[1]+r[2])/2;e=(r[3]+r[0])/2
                L=[a,b] if np.hypot(*(a-b))>np.hypot(*(c-e)) else [c,e]; cand.append((np.hypot(*(L[0]-L[1])),np.array(L),"poly"))
            else:
                for y in shapely.get_parts(shapely.line_merge(x)): cand.append((y.length,shapely.get_coordinates(y.simplify(1)),"line"))
    if not cand: print("none",nm); continue
    cand=[c for c in cand if nm!="Port Mann Bridge" or c[0]<2100]; cand.sort(key=lambda t:-t[0]); print(nm,[(round(c[0]),c[2],len(c[1])) for c in cand[:4]])
    out.append(dict(name=nm.replace("(Street )?","").replace("Ironworkers","Ironworkers Memorial Bridge"),deck=deck,type=ty,tower=th,at=tp,width=wd,path=w(cand[0][1])))
rd,rg=load("select name,class,wkb from 'raw/infra.parquet' where subtype='airport' and class='runway'")
D=np.load("raw/demc.npy",mmap_mode="r"); rw=[]
for x in rg:
    if shapely.get_type_id(x)!=1 or x.length<750: continue
    c=shapely.get_coordinates(x); a,b=c[0],c[-1]
    if not(430100<a[0]<593700 and 5345100<a[1]<5508700): continue
    z=lambda q:round(float(D[int((5508840-q[1])/20),int((q[0]-430000)/20)]),1); L=x.length
    p=w([a,b]); rw.append([*p[0],z(a),*p[1],z(b),60 if L>2500 else 45 if L>1500 else 30])
LM=[("Downtown Vancouver",-123.1187,49.2835,260,"city"),("Stanley Park",-123.1443,49.3043,120,"park"),("Lions Gate Bridge",-123.1383,49.3152,130,"bridge"),("Grouse Mountain",-123.0800,49.3860,1240,"peak"),("The Lions",-123.1860,49.4576,1660,"peak"),("Mount Seymour",-122.9450,49.3930,1460,"peak"),("Cypress Mountain",-123.2030,49.4080,1450,"peak"),("YVR",-123.1826,49.1937,80,"airport"),("Bowen Island",-123.3700,49.3800,600,"island"),("Howe Sound",-123.2900,49.5300,100,"water"),("Squamish Chief",-123.1450,49.6810,720,"peak"),("Mount Garibaldi",-123.0050,49.8500,2680,"peak"),("Golden Ears",-122.4950,49.3560,1720,"peak"),("Mount Baker",-121.8145,48.7768,3300,"peak"),("Tsawwassen Ferry",-123.1320,49.0060,60,"port"),("Galiano Island",-123.4500,48.9400,330,"island"),("Salt Spring Island",-123.4900,48.8200,620,"island"),("Nanaimo",-123.9360,49.1650,100,"city"),("Victoria Harbour",-123.3700,48.4230,90,"city"),("BC Parliament",-123.3702,48.4196,80,"city"),("YYJ Victoria Intl",-123.4260,48.6470,70,"airport"),("Butchart Gardens",-123.4700,48.5636,90,"park"),("Blakeon Place",-123.53177,48.40959,105,"city"),("Mount Finlayson",-123.5330,48.4880,430,"peak"),("Orcas Island",-122.8320,48.6780,740,"island"),("Race Rocks",-123.5310,48.2980,50,"water"),("Burnaby Mountain SFU",-122.9190,49.2780,400,"city"),("UBC",-123.2460,49.2606,130,"city"),("Metrotown",-123.0000,49.2270,200,"city"),("Boundary Bay",-122.9300,49.0500,40,"water"),("Olympic Mountains",-123.7100,47.8010,2430,"peak")]
lm=[]
for n,lo,la,y,k in LM:
    e,nn=T.transform(lo,la); lm.append([n,round(e-OX),y,round(OZ-nn),k])
json.dump(dict(bridges=out,runways=rw,landmarks=lm),open("/home/user/plane-game/data/geo.json","w"),separators=(",",":"))
print(len(rw),[r for r in rw if r[0]<-20000 and -31000<r[1]<-20000])

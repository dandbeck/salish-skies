const { chromium } = require('playwright'); const fs=require('fs');
(async () => {
  const q=process.argv[2]||'med'; const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  const p = await (await b.newContext({ viewport: { width:1280, height:720 } })).newPage(); p.on('pageerror', e => console.log('ERR', e.message)); p.on('console', m => ['error','warning'].includes(m.type()) && !/GPU stall|swiftshader/i.test(m.text()) && console.log('CON', m.text().slice(0,800)));
  let bytes=0; p.on('response', async r => { if (r.url().includes('/data/local/')) { const n=+(r.headers()['content-length']||0); bytes+=n; console.log('net', r.status(), r.url().split('/').pop(), n); } });
  await p.goto('http://localhost:'+(process.env.PORT||8143)+'/?q='+q+'&noadapt=1'); await p.waitForFunction(() => window.__game && __game.state==='menu', null, { timeout: 300000 });
  await p.evaluate(() => { __game.cfg.start='lang'; __game.cfg.mission='free'; __game.cfg.aircraft='cessna'; __game.begin('free'); });
  await p.waitForFunction(() => __game.state==='play', null, { timeout: 200000 }); await p.waitForFunction(()=>__game.world.local.st===4,null,{timeout:200000}); await p.waitForTimeout(3000);
  console.log('play', await p.evaluate(()=>{const w=__game.world,s=__game.sim.player;return JSON.stringify({pos:s.pos,agl:s.pos.y-w.heightAt(s.pos.x,s.pos.z),lm:w.landmarks.find(l=>/Blakeon/.test(l.name)),on:w.local.on})}));
  await p.screenshot({ path: 'game-start-'+q+'.png' });
  const r = await p.evaluate(async () => {
    const w=__game.world, L=w.local, B={x:-52000,z:64160,s:1440}, out={}; const st=(a)=>{a.sort((x,y)=>x-y);return {n:a.length,min:+a[0].toFixed(2),med:+a[a.length>>1].toFixed(2),p99:+a[a.length*.99|0].toFixed(2),max:+a.at(-1).toFixed(2)}};
    const seen=new Set([].concat(...L.grid.values())); out.houses=seen.size;
    // bottom of walls against ground at all wall corners; roof edge above ground
    const gap=[],eave=[],ob=[]; for(const o of seen){ const bot=o.y+(o.lo-o.base)-1.2; for(const p of o.parts){ for(const [u,v] of [[p[0]+.42,p[2]+.42],[p[1]-.42,p[2]+.42],[p[0]+.42,p[3]-.42],[p[1]-.42,p[3]-.42]]){ const x=B.x+o.x+u*o.c-v*o.s,z=B.z+o.z+u*o.s+v*o.c,g=w.heightAt(x,z); gap.push(bot-g); eave.push(o.y+p[4]-g);} const uc=(p[0]+p[1])/2,vc=(p[2]+p[3])/2,x=B.x+o.x+uc*o.c-vc*o.s,z=B.z+o.z+uc*o.s+vc*o.c; ob.push(w.obstacleAt(x,z)-w.heightAt(x,z)); } }
    out.wallBottomMinusGround=st(gap); out.eaveAboveGround=st(eave); out.obstacleHeight=st(ob);
    // drawn surface against heightAt: raycast the triangles of the 2.5 m grid, and 5 m grid (low)
    for(const c of [2.5,5]){ const e=[]; for(let i=0;i<20000;i++){ const x=B.x+Math.random()*1439,z=B.z+Math.random()*1439; const X=Math.floor((x-B.x)/c)*c+B.x,Z=Math.floor((z-B.z)/c)*c+B.z,u=(x-X)/c,v=(z-Z)/c,h=(a,b)=>w.heightAt(Math.min(X+a*c,B.x+1439.99),Math.min(Z+b*c,B.z+1439.99)); const d=u+v<1? h(0,0)*(1-u-v)+h(1,0)*u+h(0,1)*v : h(1,1)*(u+v-1)+h(0,1)*(1-u)+h(1,0)*(1-v); e.push(Math.abs(d-w.heightAt(x,z))); } out['drawnErr'+c]=st(e); }
    // LiDAR against base heights, step at the border
    const dh=[]; for(let i=0;i<20000;i++){ const x=B.x+Math.random()*1439,z=B.z+Math.random()*1439; dh.push(L.height(x,z)-L.base(x,z)); } out.lidarMinusBase=st(dh); const sd=[]; for(let i=0;i<1440;i++){ for(const [x,z,ox,oz] of [[B.x+i,B.z,0,1],[B.x,B.z+i,1,0],[B.x+1440,B.z+i,-1,0],[B.x+i,B.z+1440,0,-1]]) sd.push(Math.abs(w.heightAt(x+ox*.5,z+oz*.5)-w.heightAt(x-ox*.5,z-oz*.5))); } out.borderStep1m=st(sd);
    // trees standing in houses
    let bad=0,nt=0; const T=L.tree; for(let i=0;i<T.length;i+=8) if(T[i+3]>0){ nt++; if(L.roof(B.x+T[i],B.z+T[i+2])>T[i+1]) bad++; } out.trees=nt; out.treesInHouses=bad; let tris=0; for(const m of L.meshes) if(m.userData.kind==='house') tris+=m.geometry.attributes.position.count/3; out.houseTris=tris;
    return out; });
  for (const k in r) console.log(k, JSON.stringify(r[k]));
  // go away and come back
  console.log('reload', await p.evaluate(async () => { const w=__game.world; window.requestAnimationFrame=()=>0; const c=__game.cam.clone(), r=[]; const go=async(x,z,n)=>{ c.position.set(x,400,z); c.updateMatrixWorld(); c.matrixWorldInverse.copy(c.matrixWorld).invert(); let worst=0; for(let i=0;i<n;i++){ const t=performance.now(); w.update(c); worst=Math.max(worst,performance.now()-t); await new Promise(r=>setTimeout(r,10)); } r.push([w.local.st,w.local.on,w.scene.children.length,__game.engine.r.info.memory.textures,+worst.toFixed(1)].join(' ')); }; await go(-20000,30000,60); await go(-51272,64957,500); await go(-20000,30000,60); await go(-51272,64957,500); return r.join(' | '); }));
  console.log('bytes', bytes); await b.close();
})().catch(e => { console.log('FAIL', e.message); process.exit(1); });

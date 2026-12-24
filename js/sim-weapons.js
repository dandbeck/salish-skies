// Player weapons for the CF-18. seek: 'air' homes on aircraft, 'ground' on a spot or surface target, 'spot' is thrown at the point under the nose, null flies straight.
export const WEAPONS = {
  ir:    { name: 'Sidewinder', hud: '9M',  type: 'AIM-9M',  n: 4,  seek: 'air',    range: 6000,  cone: 0.94, hold: 0.90, lockT: 1,   g: 30, burn: 4,   acc: 210, life: 16, vmin: 260, air: 1.1, bear: 0.55, fuze: 13, blast: 12, boom: 0.7, rearm: 12, salvo: 1, flare: 1,   call: 'Fox two' },
  radar: { name: 'AMRAAM',     hud: '120', type: 'AIM-120', n: 4,  seek: 'air',    range: 18000, cone: 0.86, hold: 0.70, lockT: 1.5, g: 24, burn: 7,   acc: 200, life: 38, vmin: 240, air: 1.4, bear: 0.8,  fuze: 15, blast: 14, boom: 0.9, rearm: 16, salvo: 1, flare: 0.35, call: 'Fox three' },
  agm:   { name: 'Maverick',   hud: '65',  type: 'AGM-65',  n: 4,  seek: 'ground', range: 9000,  cone: 0.94, hold: 0.80, lockT: 0.6, g: 16, burn: 5,   acc: 105, life: 40, vmin: 90,  air: 2,   bear: 1.2,  fuze: 8,  blast: 38, boom: 1.9, rearm: 14, salvo: 1, flare: 0,   call: 'Rifle' },
  rkt:   { name: 'Rockets',    hud: 'RKT', type: 'CRV7',    n: 38, seek: null,     range: 4000,  cone: 1,    hold: 1,    lockT: 1,   g: 0,  burn: 1.8, acc: 330, life: 8,  vmin: 0,   air: 0.5, bear: 0.2,  fuze: 8,  blast: 16, boom: 0.6, rearm: 2,  salvo: 4, flare: 0 },
  truck: { name: 'Monster trucks', hud: 'TRK', type: 'Monster truck', n: 6, seek: 'spot', range: 4000, cone: 1, hold: 1, lockT: 1, rearm: 5, salvo: 1, flare: 0 },
};
export const ORDER = ['ir', 'radar', 'agm', 'rkt', 'truck'];
export const fullStores = () => ({ ir: WEAPONS.ir.n, radar: WEAPONS.radar.n, agm: WEAPONS.agm.n, rkt: WEAPONS.rkt.n, truck: WEAPONS.truck.n });

# Salish Skies: module contract

Static site, no build step. ES modules in `js/`, three.js vendored at `vendor/three.module.min.js` and
imported as `import * as THREE from 'three'` via an importmap. Must run on phones and desktops (WebGL2),
low memory: pool everything, no per-frame allocation in hot paths. No network requests except own data files.
The game is also hosted in a sandboxed iframe: no alert/confirm, no motion sensors, localStorage in try/catch,
pointer lock / fullscreen / audio only from user gestures and may be refused.

## Conventions
- World metres: +X east, +Y up, +Z south (north = -Z). y=0 is sea level.
- Aircraft body frame: nose = -Z, up = +Y, right wing = +X. `quat` is body->world.
- heading: radians clockwise from north (0 = north/-Z, pi/2 = east/+X). pitch up +, roll right +. Radians everywhere.
- Rendering is linear HDR; post does atmosphere, bloom, tonemap. Sun radiance about 1 to 20; emissive fx may be 5 to 60.
- Camera-relative precision: the world is 160 km wide, so GPU buffers hold positions relative to an object/anchor, never raw world floats.

## js/world.js (renderer author) gives sim a `world`
`heightAt(x,z)` ground metres (0 over sea) · `isWater(x,z)` · `obstacleAt(x,z)` top of building/bridge or ground.

## js/sim.js
`class Sim { constructor(world); on(type,cb); start(opts); update(dt, controls); planes; player; missiles; flares; bullets; mode; score; wave; target; lock; incoming; time }`
start opts: `{mode:'free'|'dogfight', aircraft:'jet'|'cessna'|'tutor'|'zoom'|'raven', spawn:{x,y,z,heading,speed,onGround}, difficulty:'easy'|'normal'|'ace'}`
(co-op: `mode:'coop'`, `link:` a `Coop`, see the end of this file)
Plane: `{id, kind:'jet'|'cessna'|'bandit', team:0|1, name, pos:Vector3, quat, vel, throttle, ab (0..1 smoothed), aoa, slip, g, speed (m/s), mach, agl, heading, pitch, roll, health 0..1, alive, onGround, gear 0..1, flaps 0..1, brake 0..1, stall 0..1, surf:{ail,ele,rud} -1..1, rpm 0..1, ammo, missiles, flares, firing}`
missiles: `{pos, vel, quat, alive, owner, target, age, burning}`; flares `{pos, vel, alive, age}`; bullets: pooled struct-of-arrays `{n, x,y,z,vx,vy,vz,age,team}` Float32/64Arrays with dead ones compacted out.
`target` Plane|null; `lock` 0..1 (1 = tone/solid lock); `incoming` missiles array tracking player.
events: `fire`(plane) `missile`(m) `flare`(f) `hit`(plane,pos,byPlayer) `explode`(pos,size,'air'|'ground'|'water') `impact`(pos,'ground'|'water') `kill`(plane,byPlayer) `playerDown`(cause) `wave`(n) `lock`(bool) `incoming`(bool) `touchdown`(fpm) `message`(text)

## js/input.js
`class Input { constructor(rootEl, opts); controls; update(dt, sim); setAircraft(kind); setVisible(b); isTouch; settings; on(type,cb) }`
controls: `{pitch, roll, yaw (-1..1, pitch + = nose up), throttle 0..1, boost, fire, missile, flare, cycleTarget, brake, gear, flaps, trigger edge flags consumed by sim (sets false)}`. throttle above 0.9 = afterburner for the jet.
ui events: `camera` `pause` `look`(dx,dy) `map` `mute` `hud`

## js/hud.js
`class Hud { constructor(canvas); resize(w,h,dpr); draw({sim, camera, dt, landmarks, input, units}) }` canvas 2D overlay.
landmarks: `[{name,x,y,z,kind}]`

## js/audio.js
`class GameAudio { constructor(); unlock(); setMuted(b); setPaused(b); attach(sim); update(dt, sim, camera, view) }` all sound synthesised with WebAudio.

## js/aircraft.js
`createJet(opts)`, `createBandit(opts)`, `createCessna(opts)`, `createMissile()` -> `{object:THREE.Group, update(dt, plane, env), dispose()}`; opts `{quality:'low'|'med'|'high'}`. Standard three materials (MeshStandard/Physical), lit by one DirectionalLight + scene.environment from the renderer.

## js/fx.js
`class Fx { constructor({quality}); scene; attach(sim); update(dt, sim, camera, env); setDepth(texture, near, far, w, h) }`
fx.scene is drawn AFTER the opaque scene and atmosphere, into an HDR target without a depth buffer, so its materials must depth-test
themselves in the fragment shader against the opaque pass depth texture (standard perspective 0..1 depth), with soft-particle fade.
env: `{sunDir:Vector3 (towards sun), sunColor:Color, ambient:Color, fog(dist)->0..1}`

# Headline mission: "Scramble" (the first thing the player does)
First-person cockpit on YVR runway 26L (heading ~ west, over the sea). The canopy closes, player lights the
afterburners, takes off, and goes to intercept Russian aircraft entering Canadian airspace from the west coast.
sim.start: `{mode:'scramble', aircraft:'jet', spawn:{x,y,z,heading,speed:0,onGround:true}, difficulty}`.

## sim.mission (null in other modes)
`{phase, t (seconds in phase), canopy 0 open..1 closed, objective:string, waypoint:{pos:Vector3,label}|null, bombers:Plane[], escorts:Plane[], result:null|'success'|'failure', reason, stats}`
Phases:
1. `canopy` (~6 s): engines spooling at idle, canopy goes 0->1, flight controls respond visually but brakes locked. Radio calls. Any fire/throttle press may skip.
2. `takeoff`: objective "Light the afterburners"; ends when airborne above 60 m. Gear auto-raises.
3. `vector`: waypoint tracks bogeys, which start ~38 km out to the W/SW over Vancouver Island's side at ~5500 m inbound for Vancouver: 2 Tu-95 bombers (kind 'bear', team 1, slow, no weapons but tail gun) with 2 Su-35 escorts (kind 'bandit'; 4 on ace, weaker on easy) in formation. Before hostilities they are `hostile:false` (HUD shows yellow "unknown"), and cannot be locked by missiles.
4. `identify`: within ~11 km of a bomber (4 km on ace): "visual ID, Tu-95 Bear", warning given on guard.
5. `engage`: escorts turn hostile (`hostile:true`, red), weapons free, dogfight. Bombers circle first (3 laps of 2 min on easy, 1 on normal, 0 on ace; `PACE` in sim-mission.js), then press on. `mission.margin` = metres until they win. If the player attacks earlier, jump here.
6. `turnback`: escorts down, so bombers turn west and leave (player may shoot them, no penalty). Then success.
Failure: player down, or a bomber gets within ~9 km of downtown (x=-20700, z=-32080).
7. `rtb`: success is already recorded; after "Keep flying", stopping on the ground anywhere (`stats.landed`) ends the sortie; YVR (`stats.home`) gives a bonus; waypoint is the runway.
Extra Plane fields: `hostile` bool. Extra events: `radio`({from,text}) lines (callsigns: player "Viper 1", controller "Sidecar", tower "Vancouver Tower"), `phase`(name), `missionEnd`(result).

## js/cockpit.js (aircraft/effects author)
`createCockpit(kind, {quality}) -> {object, update(dt, plane, {canopy, sim, env}), setLook(yaw,pitch), eye:Vector3, dispose()}` for 'jet' and 'cessna'.
First-person interior in body frame metres around the pilot eye, rendered by the host in its own late pass (own near plane 0.02 m, cleared depth),
lit by the same sun light + environment. Jet: instrument panel with 3 MFDs (live canvas textures, redrawn <= 10 Hz: attitude, radar, engines), HUD
combiner glass and frame, coaming, side consoles, stick and throttle that move, pilot gloves optional, canopy bow with mirrors, transparent canopy
with faint scratches/reflections, and the canopy hinging closed from behind the pilot's head as `canopy` goes 0->1. Windscreen view must stay open:
panel below ~ -18 degrees in level view. Also `createBear(opts)` in aircraft.js: Tu-95 (46 m long, 50 m span, 35 deg swept wings, 4 contra-rotating prop nacelles, bare metal, red star).

## HUD additions
draw() gets `view:'cockpit'|'chase'|...`. In cockpit view keep symbology compact in the central glass area; the same radar and stores panel as the outside views sit in the bottom corners. Radio subtitles at top/bottom centre, objective line,
waypoint steering cue with range, yellow for non-hostile contacts, result is shown by the host.
## Audio additions
Canopy motor whine + clunk/seal (air gets muffled as canopy closes), engine spool-up, radio squelch clicks around `radio` events, optional speechSynthesis off by default.

## Co-op (two players)
- `js/coop.js`: `Coop`, the simulation side. No DOM, no network. `sim.coop` is set only while `mode === 'coop'`; every hook in sim.js is behind it or behind `plane.remote` / `plane.wing`.
- `js/net.js`: the PeerJS link (`vendor/peerjs.min.js`, MIT, loaded only when hosting or joining). `js/coop-menu.js`: lobby, messages, pause buttons, hidden tabs.
- Authority: each player owns their own aircraft; the host owns bandits, waves and kills. The shooter decides a hit: `hit` goes guest to host, `dmg` host to guest.
- Messages are JSON with `t` (type) and `r` (round). About 20 `s` (state) a second: own aircraft, own missiles, and from the host the bandits and score; these may be lost. Events: `hello start ver full bye hit dmg kill fl bm wave clear`; `ping pong` align the clocks. `parse()` rebuilds each message from range-checked numbers and drops anything else. Raise `PROTO` when a message changes.
- Pausing never stops the world in co-op: the aircraft circles on autopilot and cannot be hurt.
- 1 v 1 (`js/duel.js`): `Duel extends Coop`, chosen by `x` in `start`; `at` names the place (`ARENAS` in main.js). `sim.coop.duel` is true and the other player is `team: 1`, `hostile`, still `wing` and `remote`. Hits go both ways as `dmg`. Each side counts its own losses (`theirs`) and sends them in every `s`, so points survive lost messages. The host sends `merge` (new round, both placed afresh) and `end`; `s` and `dmg` from another round number are ignored. `holdFire` is true until the two pass. Event `duelEnd`(won). `again` asks the host for a rematch. `node tools/test-duel.mjs`.
- `node tools/test-coop.mjs` joins two simulations with delay and loss. `?broker=localhost:PORT` uses a local PeerJS server, and works only when the page itself is on localhost.

## Space flight (js/sim-space.js, js/globe.js, js/hud-space.js)
- `PARAMS[kind].space` turns it on. y is always straight up from the aircraft; gravity falls with height and sideways speed carries weight, so orbits come out right. Earth's rotation is ignored.
- Past 1500 km from the map centre `player.far` is true and `player.M` (3x3: east, up, south as columns) is the true place; `pos.x/z` are only a tally. `sim.on('rebase', {x, z, psi})` tells the camera when they jump. `frameOf(p, M)` works anywhere.
- Player state: `fuel burn heat grip auto wait orb{ap,pe,period,circ,...}`. `sim.setAuto('off'|'orbit'|'pro'|'retro'|'home')`. Never set `pos` without `vel` in orbit.
- `controls.time = 1 | -1` asks for faster or slower time; `sim.warp` is what you got. `_warpMax()` decides, and refuses in co-op.
- `Globe` loads `data/earth/` the first time the camera is above 5 km or 90 km out.

## Lasers in space (js/sim-orbital.js, js/space-targets.js)
- `PARAMS[kind].laser` turns it on; `sim.orbital` (an `Orbital`) exists only while such an aircraft is flown. The targets are not `sim.planes`, so guns, missiles, radar and `sim.target` know nothing about them.
- Everything is held relative to the player (`rel`, metres, local axes), because in orbit it all does 7.7 km/s. Only the player's thrust and drag (`acc` less gravity) moves coasting things about. `turn(psi)` follows the axes when the map coordinates jump. `pos` is the world position, refreshed every frame.
- A group arrives when `quiet`: above 100 km, engine off, normal time, autopilot not flying up or home. Speeding up time removes it, and the same group returns later. `GROUPS`, `KINDS` and `LASER` hold the numbers.
- Bolts are objects with a travel time, not rays. `orbital.aim` is the target within `LASER.cone` of the nose; bolts fired then steer to it.
- Events: `laser`(bolt, side -1|1) `zap`(target, pos) `spaceKill`(target).
- Steering without air (`stepAir`, `P.orbiter`, blended by `grip`): stick across is yaw, not roll; rudder is pure roll; both stick axes also set `player.shift`, a thruster slide in m/s that moves the ship and the targets but is kept out of `vel`, so the orbit does not change. A light touch (0.15) ends hold forwards or backwards.
- Drawing: bolts have their own shader in fx.js (`B_VS`, `B_FS`), scaled by `env.exposure` so they look the same by day and night. `o.mark` and `o.hot` place the molten patch. `Engine.laserLights` adds the red light on the ship (not on low quality, not with reduced motion); it changes slowly on purpose, because a fast bright red flicker can trigger seizures.
- Sound: `js/laser-sound.js` bakes sample buffers with plain arithmetic the first time a laser ship flies.
- `Fx.carry` moves live particles along with a space aircraft. Particles started during `sim.update` have age 0 and are left where they are.

## Battle in space (js/sim-battle.js, js/battle-view.js, js/aliens.js, js/hud-battle.js)
- `sim.battle` exists whenever `sim.orbital` does. `state`: `quiet`, `hail` (waiting for an answer), `arming` (yes was said, the host shows the weapon panel and calls `begin(loadout)` or `decline()`), `fight`, `won`, `lost`. `active` covers the last three. `due` is the wait for the next contact in real seconds: it runs on through sped-up time and burns, and a contact sets time back to normal. `controls.answer = 1` while waiting calls them at once.
- While `active`, orbital mechanics are off: `Battle.step` flies the ship in plain world coordinates instead of `stepPilot`, `Orbital` and `_space` do not run, time stays normal, and `Fx.carry` is off. `begin` stores the orbital velocity in `keep`, `end` gives it back, scaled for any change of height, so the orbit keeps its shape. `leave()` breaks off, `retry()` starts the same encounter again.
- Extra controls: `answer` (1 yes, -1 no), `burn` (held), `sx`, `sy` (-1..1, slide right and up), edges `stop match leave power`. `gear`, `flaps`, `weapon` and `flare` mean next gun, both guns, next missile or reactor power (a number 1 to 4), and decoys. `Input.setBattle` changes keys and phone buttons.
- `GUNS`, `MISSILES`, `FOES`, `ENCOUNTERS`, `SKILLS` and `SHIP` hold the numbers. At most `SKILLS.tokens` enemies press the attack at once, and one that breaks off runs with its tail showing so that it can be chased. Shots fired within `SHIP.assist` of the lead mark are helped onto it.
- New waves start `FAR` metres out, high on the side away from the Earth, in state `approach`: a fast run in, no shooting. Ramming (`_apart`) hurts both ships by closing speed; `hurt(dmg, at, through)` lets part of it past the shield.
- `step` moves `player.M` by the ship's velocity times `SWEEP`, so that the Earth visibly rolls by; `far` is set for the fight. Dust and drifting rocks (battle-view.js) are for the eye only.
- `hurt` carries (pos, reachedHull, side, taken by the shield); also `ram`(pos, 0..1) `boost`(on) `shieldDown`(side) `close`(foe).
- Glows in `engine.objects` leave no depth. Over open space the composite pass adds them back (`lit` in COMPOSITE, by `uHi`); below about 7 km it does not, so effects there belong in fx.js.
- Events: `contact`(info) `contactGone` `engage`(info) `battle`(on, how, stats) `battleWon` `arrive`(foe) `bolt`(b, gun, side) `foeBolt`(b, foe) `shieldHit`(foe, pos) `hullHit`(foe, pos, vel) `foeDown`(foe) `hurt`(pos, reachedHull, side) `rocket`(m) `rocketEnd`(m, hit) `decoy`(d).
- The Thrum, their ships and the weapons are this game's own inventions; keep it that way when adding more.

## Thrusters (js/thrusters.js)
- `player.jets` is what the ship is asked to do: pitch, yaw left, roll right, right, up, forward, about -1..1. `stepAir` fills it in thin air and `Battle.step` in a fight; each nozzle fires if its push would help. Control surfaces are scaled by `grip`, so nothing moves on the wings where there is no air.
- The jets are a separate object from the ship's model, so the nose ones are drawn in cockpit view too.

## Under water (js/seabed.js, js/sim-sea.js, js/seascape.js, js/sealife.js, js/hud-sea.js)
- `PARAMS[kind].diver` turns it on. `sim.sea` (a `Sea`: animals, sonar, log) exists only while a diver is flown, and only if the world has `world.sea` (a `Seabed`). Every other aircraft still ditches or crashes.
- `player.wet` is the switch: `Sim._swim` flies it instead of `stepPilot`, the camera stays below the surface (`seaCam`), the HUD hands over to `SeaHud`, and `Engine.render` calls `renderSea`, which draws `seascape.scene` instead of the land, sky and clouds. Bloom, tone mapping and cockpit are shared (`finish`).
- `world.heightAt` is still 0 over the sea. The floor is `world.sea.bedAt(x, z)`, a pure function of place: surveyed depth on a 40 m grid, plus invented rock. What is drawn and what is bumped into use the same function, and `rocksIn` / `archIn` / `push` do the same for boulders and arches. Tiles load on `ensure(x, z, r)`; nothing loads until a diver flies.
- Animals are simulated in `Sea` (`KINDS` holds sizes, speeds, depths and facts) and drawn by `Seascape.life`, which is also rendered above water, so whales can leap. Fish are drawn only: their motion is in the vertex shader.
- Events: `splash`(pos, size, 'in'|'out'|'animal') `bump`(pos, 0..1) `ping`(pos) `spotted`(KIND, key).
- Colours under water use their own units: exposure is fixed at 1 there, and `TIME` in seascape.js sets the light for each time of day.

## Splashes (js/splash.js)
- In easy mode a flat, fast landing sets `player.skim` (seconds so far): `Sim._skim` ploughs along the surface, slowing with the square of speed, then calls `_dive`. Pulling up skips off again. Steep or slow landings dive at once. `inV` and `inA` hold the speed and angle of the entry; events `skim`(plane, speed) and `skimEnd`(plane, skippedOff).
- `engine.under` says which side of the surface the CAMERA is on; `player.wet` is the craft. They differ for a moment on purpose: `hangBack` in main.js holds the camera to watch the splash, `medium` decides the change.
- Waves: a 112 m square of the wave equation on the GPU (`WAVES`), following the splash, read by the sea shaders on both sides through `ripple()`. Sheets: one mesh whose points are parcels launched over time in free fall (`SHEET_VS`). Droplets, mist and bubbles: launched once from the CPU, moved in the vertex shader. The air pocket opens and closes slice by slice. All of it is idle when the water has been left alone for 9 seconds.

## Afloat (stepFloat in js/sim-sea.js, js/wreck.js)
- `player.float` (seconds afloat) is the third state besides flying and `wet`. The Puffin gets there by landing gently (within `SAFE`) or by surfacing (`_float(q, up)`, which also sheds its speed through `unport`). It leaves by lifting off at `LIFTOFF` with the stick back, or by holding the stick forward when slow (`_dive`).
- `start({realSea: true})` sets `sim.real`: any contact outside `SAFE` ends in `_breakUp` (event `breakup`(plane)), and diving needs under 26 m/s. In easy mode nothing about the water can hurt it.
- The Puffin's air brakes open by themselves with the throttle closed; without them it cannot slow down enough to land.

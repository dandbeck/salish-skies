# Salish Skies

A flight simulator and dogfight game for desktop and mobile browsers, set over Vancouver, Victoria and the water between.
No build step: static files, WebGL 2, three.js (vendored).

    python3 -m http.server 8000     # then open http://localhost:8000

## Play
- **NORAD scramble**: cockpit view at YVR as the canopy closes. Light the afterburners, take off, identify and stop the intruders.
- **Fly together**: two players, two CF-18s, over the Lower Mainland. One hosts and gets a five-character code and a link; the other opens the link or types the code. Waves of bandits for two, or no enemies at all. The browsers talk directly (WebRTC); the public PeerJS broker only introduces them. Only flight data is sent.
  *1 v 1 dogfight* puts the two on opposite sides with nobody else in the sky, over a place the host picks. Each round starts head-on; hold fire until you pass. A loss or a crash gives the other player the point, both get a fresh jet, and the first to 5 wins. Guns, Sidewinders and rockets.
- **Under the sea**: the Puffin, a little jet that swims. Fly into the water at any speed and it carries on as a submarine: orcas, humpbacks, a blue whale, dolphins, sharks, turtles, manta rays, jellyfish and a giant octopus to find, coral and kelp, canyons, and stone arches to fly through. Space (or the sonar button) calls the whales over. To fly again, come up to the surface: it floats like a flying boat and needs a take-off run. *Water: Realistic* means landing below 200 km/h and slowing down before you can dive; hit the water any faster and the Puffin breaks up. Starts at Lime Kiln Point, where the real orcas pass.
- **Dogfight**: waves of Su-35s. **Free flight**: CF-18, Cessna 172, CT-114 Tutor (Snowbirds, with display smoke), Puffin (swims, see above), CF-104X (rocket Starfighter, tops out near 130 km) or Raven (spaceplane that reaches orbit; Z cycles its autopilot).
- **Space lasers**: pick the Raven in free flight and it starts in space with targets ahead. Hold Space (RT, or the LASER button) to fire. Dead satellites, rocks that split, weaving drones, and a flying saucer every fourth group; nothing shoots back. Works above 100 km with the engine off, also after flying up from a runway. Out there the Raven steers like a spaceship: the stick swings the nose left, right, up and down and slides the ship that way on thrusters; Q and E (D-pad left, right) are pure roll.
- **Battle in space**: while the Raven coasts in orbit, strange ships turn up (NEXT SHIPS on the panel counts down, about 20 seconds after a fight; Y calls them at once) and you are asked whether to engage (Y or N; A or B on a gamepad; buttons on a phone). Say yes, pick two guns and two kinds of missile, and it becomes an arcade dogfight against the Thrum. The orbit waits: the throttle sets a speed, letting go stops the turn, and afterwards you are back on the orbit you left. Each win brings a harder group, up to a Maw, 130 m long. *Opposition* in the menu sets how good they are.
  Tab (LT) boost · hold B and steer (right stick) to slide on thrusters · Space (RT) guns · M (A) missile, better after a lock · G (D-pad down) next gun: one, the other, then both at half speed each · Z (D-pad up) next missile · X (B) decoys · T (X) next target · R (right stick press) match its speed · Backspace stop · 1 2 3 reactor power to guns, shields or engines, 4 even (left stick press steps through) · J break off.
  Above the air the flaps and rudders stay still; small thrusters turn and slide the ship, and you can see which ones fire.

**Time speed-up**: `.` faster, `,` slower (gamepad: right stick press; phone: the ×1 button). ×2, ×4, ×10, and up to ×100 in space. The stick goes gentle, and it drops back to normal near terrain, enemies or missiles.
**Edge of the map**: there is none. Detailed scenery ends about 80 km out, coarser terrain about 240 km out, then satellite pictures cover the rest of the globe. The Earth's own rotation is left out.

Keyboard, mouse, gamepad and touch controls are listed under *Controls* in the menu.
URL options: `?q=low|med|high`, `?noadapt=1` (fixed render resolution).

## Code
`js/engine.js` render pipeline, `js/shaders.js` sky, clouds, water reflections, tone mapping, `js/world.js` streamed terrain, trees and buildings, `js/local.js` the detailed square in Langford,
`js/sim*.js` flight model, AI and mission (no rendering; `node tools/test-sim.mjs`), `js/sim-space.js` orbits, rocket and autopilot (`node tools/test-space.mjs`), `js/sim-orbital.js` lasers and targets in space (`node tools/test-lasers.mjs`), `js/space-targets.js` their models, `js/sim-battle.js` battles in orbit (`node tools/test-battle.mjs`), `js/battle-view.js` and `js/aliens.js` how they look, `js/hud-battle.js` their instruments, `js/thrusters.js` attitude jets, `js/laser-sound.js` the blaster, hit and explosion sounds (baked in the browser), `js/globe.js` Earth from space and stars,
`js/seabed.js` the sea floor, `js/sim-sea.js` swimming and the animals (`node tools/test-sea.mjs`), `js/seascape.js` everything drawn under water, `js/sealife.js` whales, fish and coral, `js/hud-sea.js` depth, sonar and sea log, `js/splash.js` landings on water: ripples, sheets, droplets, air pocket, `js/aircraft.js`, `js/aircraft-more.js`, `js/cockpit.js`, `js/fx.js`,
`js/hud-hornet.js` F/A-18 HUD and helmet symbology, `js/hud-space.js` orbit display, `js/hud.js` other overlays, `js/input.js`, `js/audio.js`.
`CONTRACT.md` describes the module interfaces.

## Weapons
Keys 1 to 5 (or Z, or the button above the missile button on a phone): Sidewinder, AMRAAM, Maverick, rockets, monster trucks. All fire without a lock. Nothing reloads in the air: stop on the ground for two seconds, or clear a dogfight wave. Free flight in the jet adds target drones and barges. `js/sim-weapons.js` holds the numbers, `js/sim-ground.js` the barges and trucks.

**Monster trucks** is a mode for small children: one button, assisted flying, no crashes.

## Voices
Radio and warning lines are synthetic speech from Kokoro-82M (Apache-2.0). `tools/voices/lines.mjs` lists them, `tools/voices/pack.py` builds `data/voices.mp3`.

## Data
`tools/bake_*.py` build the tiles from source data, `tools/pack.py` groups them into `data/pk`.
- Earth from space: NASA Earth Observatory Blue Marble and Black Marble, via NASA GIBS (public domain); stars from d3-celestial 0.7.35, Olaf Frohn (BSD-3)
- Contains modified Copernicus Sentinel data 2019 and 2023; far backdrop EOxCloudless 2016 by EOX (CC BY 4.0)
- Buildings, roads, water: OpenStreetMap contributors, Overture Maps Foundation (ODbL)
- Building heights: contains information licensed under the Open Government Licence - Vancouver
- Langford detail (`data/local`, built by `tools/local`): contains information licensed under the Open Government Licence - British Columbia (LidarBC 2023), and OpenStreetMap contributors (ODbL)
- Sea floor: NOAA NCEI, British Columbia 3 arc-second bathymetric DEM, 2013 (public domain), baked by `tools/bake_6_sea.py`. Depths are real; ridges, side canyons, pinnacles, boulders, arches and tropical-style coral are invented on top
- Terrain: Terrain Tiles (AWS open data) and their sources

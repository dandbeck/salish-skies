# The detailed square in Langford

A 1440 m square (`BOX` in `js/local.js`) with 2.5 m terrain, painted ground, measured roofs, trees, cars and fences. `js/local.js` loads `data/local/` when the camera is within 7.5 km.

Run in one working folder, in number order (numpy, scipy, pillow, laspy[lazrs], pyproj, shapely; about 12 GB of memory):

- `dl/1_2_{1..4}.laz`: LidarBC 2023 point cloud, tiles `bc_092b043_1_2_1` to `_4`
- `osm_area.json`: OpenStreetMap extract of the area (Overpass JSON: roads, paths, land use, water, golf, parking)
- outputs go to `out/`; copy them to `data/local/`

Files: `h.bin` heights, 577 x 577 posts, 1 cm steps (gzip, zigzag 2-D delta). `g4.webp`, `g2.webp` ground colour at 4096 and 2048. `e.webp` signed distances, 1.4 m full scale: R asphalt, G concrete, B painted centre line, A water. `o.bin` roofs, cars, fences (gzip JSON). `t.bin` trees, 8 bytes each: x, z, height, crown radius, kind, tint.

Measured: ground, roof shapes, tree places, heights and crowns, most parked cars and fences. Guessed: tree species (from return strength and shape), wall and roof colours, windows, and which side the garage is on.

`check.cjs` starts the game over the square in Chromium and checks heights, walls, roofs, the border and reloading (serve the repository on port 8143 first).

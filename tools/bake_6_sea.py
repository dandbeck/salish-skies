"""Stage 6: sea floor. usage: bake_6_sea.py <work dir>   (run after the packs exist; writes data/pk/sea_*.bin and adds them to data/packs.json)
Source: NOAA NCEI "British Columbia 3 arc-second bathymetric DEM" (public domain), read at 40 m through the DEM_all image service.
Every tile is 257 x 257 depths in steps of 0.25 m, planar-delta coded and gzipped, on the same 10.24 km grid as the level 4 heights.
The game's own coastline wins: depth is zero on its shore, and water the survey missed gets a gentle slope."""
import sys, os, json, gzip, subprocess, urllib.parse, concurrent.futures as cf
import numpy as np, tifffile
from scipy import ndimage as nd
ROOT = os.path.join(os.path.dirname(__file__), '..', 'data'); W = sys.argv[1]; os.makedirs(W, exist_ok=True)
E0, N1, N, C = 430000, 5508840, 1024, 40.0
def part(a):
    i, j = a; f = f'{W}/bc_{i}_{j}.tif'; w = N * C; x0, y1 = E0 + i * w, N1 - j * w
    if not os.path.exists(f):
        rule = urllib.parse.quote(json.dumps({'mosaicMethod': 'esriMosaicLockRaster', 'lockRasterIds': [182]}))
        subprocess.run(['curl', '-sf', '-m', '100', '--retry', '3', '-o', f, f'https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer/exportImage?bbox={x0},{y1-w},{x0+w},{y1}&bboxSR=32610&imageSR=32610&size={N},{N}&format=tiff&pixelType=F32&noData=-9999&interpolation=RSP_BilinearInterpolation&f=image&mosaicRule={rule}'], check=True)
    return i, j, tifffile.imread(f)
B = np.zeros((4 * N, 4 * N), np.float32)
with cf.ThreadPoolExecutor(8) as ex:
    for i, j, a in ex.map(part, [(i, j) for i in range(4) for j in range(4)]): B[j * N:(j + 1) * N, i * N:(i + 1) * N] = a
B = np.pad(B, ((0, 1), (0, 1)), 'edge'); seen = B > -9000                      # samples sit half a cell off the corners: 20 m, below what 90 m data can tell
# the game's own heights at every second sample (40 m)
packs = json.load(open(ROOT + '/packs.json')); where = {f: (k, o, n) for k, l in packs.items() for f, o, n in l}; blobs = {}
H = np.zeros((4 * N + 1, 4 * N + 1), np.float32)
for ty in range(16):
    for tx in range(16):
        k, o, n = where[f'hgt/4/{tx}_{ty}.bin']; b = blobs.setdefault(k, open(f'{ROOT}/pk/{k}', 'rb').read()); u = np.frombuffer(gzip.decompress(b[o:o + n]), np.uint8); m = 257; mm = m * m
        for p in range(4):
            q = u[p * mm * 2:(p + 1) * mm * 2].astype(np.int32); z = q[:mm] | q[mm:] << 8; d = ((z >> 1) ^ -(z & 1)).reshape(m, m); v = np.cumsum(np.cumsum(d, 0), 1) & 0xffff
            h = np.where(v < 4000, v / 20, 200 + (v - 4000) / 2)[::2, ::2]; y, x = ty * 256 + (p >> 1) * 128, tx * 256 + (p & 1) * 128; H[y:y + 129, x:x + 129] = h
wet = H < 0.6; dist = nd.distance_transform_edt(wet) * C - C / 2; dist[~wet] = 0
idx = nd.distance_transform_edt(~seen, return_distances=False, return_indices=True); D = -B[tuple(idx)]; D[~seen] = np.minimum(D[~seen], 12)   # holes: the nearest survey value, kept shallow
D = nd.gaussian_filter(D, 0.8); D = np.maximum(D, np.minimum(dist * 0.09, 9)); D = np.minimum(D, 0.5 + dist * 1.3); D[~wet] = 0
q = np.round(np.clip(D, 0, 600) * 4).astype(np.int32); out = {}; total = 0
for ty in range(16):
    for tx in range(16):
        t = q[ty * 256:ty * 256 + 257, tx * 256:tx * 256 + 257]
        if (t > 0).mean() < 0.002: continue
        d = t.copy(); d[1:, 1:] -= t[1:, :-1] + t[:-1, 1:] - t[:-1, :-1]; d[0, 1:] -= t[0, :-1]; d[1:, 0] -= t[:-1, 0]
        z = ((d << 1) ^ (d >> 31)).astype(np.uint32).astype(np.uint16).ravel(); out.setdefault(f'sea_{tx >> 1}_{ty >> 1}.bin', []).append((f'sea/{tx}_{ty}.bin', gzip.compress((z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes(), 9, mtime=0)))
for k in [k for k in packs if k.startswith('sea_')]: del packs[k]
for k, l in out.items():
    b = b''; packs[k] = []
    for f, c in l: packs[k].append([f, len(b), len(c)]); b += c
    open(f'{ROOT}/pk/{k}', 'wb').write(b); total += len(b)
json.dump(packs, open(ROOT + '/packs.json', 'w'), separators=(',', ':')); np.save(W + '/depth.npy', D.astype(np.float32)); np.save(W + '/height.npy', H)
print(len(out), 'packs', total // 1024, 'KB, deepest', D.max(), 'm, water', round(wet.mean() * 100), '%, unsurveyed water', round((wet & ~seen).sum() / wet.sum() * 100, 1), '%')

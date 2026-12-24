"""Group neighbouring tiles into packs so the game makes fewer, larger requests.
Usage: python3 tools/pack.py <raw data dir> <output data dir>. Image packs are ordinary multi-frame .webp files, one tile per frame with its bitstream unchanged; heights and buildings are plain .bin.
Raw dir holds img/, hgt/, bld/ as the bake scripts write them."""
import struct, sys, os, json, re, glob, collections, shutil
src, out = sys.argv[1:3]; os.makedirs(out + '/pk', exist_ok=True)
SHIFT = {'img3': 1, 'img4': 1, 'img5': 1, 'img6': 1, 'hgt3': 2, 'hgt4': 1, 'bld': 2}
packs = collections.OrderedDict()
for f in sorted(glob.glob(src + '/img/**/*.*', recursive=True) + glob.glob(src + '/hgt/**/*.*', recursive=True) + glob.glob(src + '/bld/*.bin')):
    rel = os.path.relpath(f, src); m = re.match(r'(img|hgt|bld)/(?:(\w+)/)?(\d+)_(\d+)\.', rel); lv = (m.group(1) + (m.group(2) or '')) if m else ''
    key = 'base' if lv in ('img0', 'img1', 'hgt0', 'hgt1', 'hgt2') or not m else 'far' if lv.endswith('far') else 'img2' if lv == 'img2' else f"{lv}_{int(m.group(3)) >> SHIFT[lv]}_{int(m.group(4)) >> SHIFT[lv]}"
    if rel.startswith('img/') and not key.startswith('img'): key = 'img' + key
    packs.setdefault(key, []).append(rel)
u24 = lambda v: struct.pack('<I', v)[:3]
def chunks(b):
    p = 12; out = []
    while p + 8 <= len(b): n = struct.unpack('<I', b[p + 4:p + 8])[0]; out.append((b[p:p + 4], b[p + 8:p + 8 + n])); p += 8 + n + (n & 1)
    return out
def chunk(k, d): return k + struct.pack('<I', len(d)) + d + (b'\0' if len(d) & 1 else b'')
def webp(files):
    """-> animated WebP bytes and [offset, length] of each frame's bitstream"""
    body = b''; pos = []; W = H = 0; head = 12 + 18 + 14
    for f in files:
        c = chunks(open(f, 'rb').read()); data = b''.join(chunk(k, d) for k, d in c if k in (b'ALPH', b'VP8 ', b'VP8L'))
        x = dict(c); v = x.get(b'VP8 ')
        if v: w, h = (q & 0x3fff for q in struct.unpack('<HH', v[6:10]))
        else: q = struct.unpack('<I', x[b'VP8L'][1:5])[0]; w, h = (q & 0x3fff) + 1, (q >> 14 & 0x3fff) + 1
        W, H = max(W, w), max(H, h); pos.append([head + len(body) + 24, len(data)])
        body += chunk(b'ANMF', u24(0) + u24(0) + u24(w - 1) + u24(h - 1) + u24(1000) + b'\2' + data)
    r = b'WEBP' + chunk(b'VP8X', b'\x12\0\0\0' + u24(W - 1) + u24(H - 1)) + chunk(b'ANIM', b'\0\0\0\0\0\0') + body
    return b'RIFF' + struct.pack('<I', len(r)) + r, pos
idx = {}; big = 0
for k, fs in packs.items():
    if k.startswith('img'): name = k + '.webp'; blob, pos = webp([f'{src}/{r}' for r in fs])
    else:
        name = k + '.bin'; blob = b''; pos = []
        for r in fs: d = open(f'{src}/{r}', 'rb').read(); pos.append([len(blob), len(d)]); blob += d
    open(f'{out}/pk/{name}', 'wb').write(blob); idx[name] = [[r, *q] for r, q in zip(fs, pos)]; big = max(big, len(blob))
json.dump(idx, open(out + '/packs.json', 'w'), separators=(',', ':'))
print(len(idx), 'packs, largest', big // 1024, 'KB')

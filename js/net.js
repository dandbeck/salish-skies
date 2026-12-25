// The link between two players: WebRTC through PeerJS (vendor/peerjs.min.js, MIT). The public PeerJS broker only introduces the
// two browsers to each other; after that the game talks directly (or through PeerJS's relay when a home router is strict).
// One unordered, reliable channel: a late packet never holds up newer ones, and events always arrive.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', PREFIX = 'salish-skies-', CODE = 5, JOIN_WAIT = 18000;

export const cleanCode = (s) => String(s || '').toUpperCase().split('').filter((c) => LETTERS.includes(c)).join('').slice(0, CODE);
export const goodCode = (s) => cleanCode(s).length === CODE;
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(CODE)), (b) => LETTERS[b % LETTERS.length]).join('');

let lib = null;
function library() {
  return lib || (lib = new Promise((ok, no) => {
    if (window.Peer) { ok(window.Peer); return; }
    const s = document.createElement('script'); s.src = new URL('../vendor/peerjs.min.js', import.meta.url).href;
    s.onload = () => window.Peer ? ok(window.Peer) : no(new Error('peerjs')); s.onerror = () => { lib = null; s.remove(); no(new Error('peerjs')); }; document.head.append(s);
  }));
}
/** For testing on one machine only: ?broker=localhost:9000 */
function broker() {
  if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return null;
  const m = /^(localhost|127\.0\.0\.1):(\d{2,5})$/.exec(new URLSearchParams(location.search).get('broker') || ''); return m && { host: m[1], port: +m[2], path: '/', secure: false };
}

/** events: code(string) up() text(string) down() error('code'|'broker'|'blocked'|'browser'). `down` means the other player's line closed. */
export class Net {
  constructor({ host, code, on }) { this.host = host; this.code = code || ''; this.on = on; this.peer = this.conn = null; this.dead = false; this.tries = 0; this.timer = 0; this.count = 0; this.stamp = 0; }
  async open() {
    let Peer; try { Peer = await library(); } catch { if (!this.dead) this._fail('broker'); return; } if (this.dead) return;
    if (!Peer || typeof RTCPeerConnection === 'undefined') { this._fail('browser'); return; }
    if (this.host) this.code = newCode(); const o = { debug: 0, ...(broker() || {}) };
    let p; try { p = this.peer = this.host ? new Peer(PREFIX + this.code, o) : new Peer(o); } catch { this._fail('browser'); return; }
    this.timer = setTimeout(() => { if (!this.conn?.open) this._fail(this.ready ? 'blocked' : 'broker'); }, JOIN_WAIT);
    p.on('open', () => {
      if (this.dead || this.peer !== p) return; this.tries = 0; const first = !this.ready; this.ready = true;
      if (this.host) { clearTimeout(this.timer); if (first) this.on.code(this.code); } else if (first) this._use(p.connect(PREFIX + this.code, { reliable: false, serialization: 'raw' }));
    });
    p.on('connection', (c) => {
      if (this.dead || !this.host) { c.close(); return; }
      if (this.conn?.open) { c.on('open', () => { try { c.send('{"t":"full"}'); } catch { } setTimeout(() => c.close(), 400); }); return; }
      this.conn?.close(); this._use(c);
    });
    // Losing the broker does not matter to a flight in progress, but the host has to be found again by a wingman who rejoins.
    p.on('disconnected', () => { if (this.dead || this.peer !== p || p.destroyed) return; if (!this.ready || this.tries > 40) return; setTimeout(() => { if (!this.dead && this.peer === p && p.disconnected && !p.destroyed) { this.tries++; try { p.reconnect(); } catch { } } }, Math.min(15000, 1500 + this.tries * 1000)); });
    p.on('error', (e) => {
      if (this.dead || this.peer !== p) return; const k = e?.type;
      if (k === 'unavailable-id' && this.host && !this.ready && this.tries++ < 4) { clearTimeout(this.timer); p.destroy(); this.open(); return; }
      if (k === 'peer-unavailable') { if (!this.host) this._fail('code'); return; }
      if (this.conn?.open || this.host && this.ready && k !== 'browser-incompatible') return;
      this._fail(k === 'browser-incompatible' ? 'browser' : k === 'webrtc' ? 'blocked' : 'broker');
    });
  }
  _use(c) {
    this.conn = c;
    c.on('open', () => { if (this.dead || this.conn !== c) return; clearTimeout(this.timer); this.on.up(); });
    c.on('data', (d) => { if (this.dead || this.conn !== c || typeof d !== 'string') return; const s = Math.floor(performance.now() / 1000); if (s !== this.stamp) { this.stamp = s; this.count = 0; } if (this.count++ < 400) this.on.text(d); });
    const end = () => { if (this.conn !== c) return; this.conn = null; if (!this.dead) this.on.down(); }; c.on('close', end); c.on('error', () => { try { c.close(); } catch { } end(); });
  }
  _fail(k) { if (this.dead) return; this.close(); this.on.error(k); }
  /** droppable messages are skipped while the line is congested */
  send(o, droppable) { const c = this.conn; if (!c?.open) return false; if (droppable && c.dataChannel?.bufferedAmount > 30000) return false; try { c.send(JSON.stringify(o)); return true; } catch { return false; } }
  /** Let the present wingman go and wait for another. */
  hangUp() { const c = this.conn; this.conn = null; if (c) try { c.close(); } catch { } }
  close() { if (this.dead) return; this.dead = true; clearTimeout(this.timer); const p = this.peer, c = this.conn; this.peer = this.conn = null; const f = () => { try { c?.close(); p?.destroy(); } catch { } }; c?.open ? setTimeout(f, 250) : f(); }   // time for a last goodbye
}

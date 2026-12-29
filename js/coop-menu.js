// "Fly together": hosting, joining, and what each player is told on the way. Text from the other side is never shown.
import { Net, cleanCode, goodCode } from './net.js';
import { Coop, parse, PROTO } from './coop.js';
import { Duel } from './duel.js';

const WHY = {
  code: ['No flight with that code', (c) => `Nobody is waiting under ${c}. Check the letters, and ask your host to keep the game open on screen.`],
  broker: ['Could not get online', () => 'The service that connects two players did not answer. Check the internet connection and try again.'],
  blocked: ['Could not connect', () => 'The other player was not reachable directly. Your host should keep the game open on screen. If that does not help, one of your networks may block direct links: try another one, or a phone hotspot.'],
  browser: ['Not possible here', () => 'This browser or page does not allow a direct link between two players. Open the game in a normal browser tab.'],
  full: ['That flight is full', () => 'Two players are already flying under this code.'],
  ver: ['Different versions', () => 'You and the other player have different versions of the game. Both of you should reload the page, then try again.'],
};
const SLEEPER = 'let i;onmessage=e=>{clearInterval(i);if(e.data)i=setInterval(()=>postMessage(0),50)}';

/** ui: { panel(title, text, stats, buttons), fly(setup), menu(), sim(), say(text), times, places, state(), settings() } */
export class Session {
  constructor(ui) {
    this.ui = ui; this.net = this.link = this.setup = null; this.host = false; this.round = 0; this.met = false; this.last = 0; this.worker = null;
    document.addEventListener('visibilitychange', () => this._sleep()); addEventListener('pagehide', () => { this.net?.send({ t: 'bye' }); });
  }
  get who() { return (this.setup || this.ui.settings()).duel ? 'opponent' : 'wingman'; }
  get active() { return !!this.net || !!this.link; }

  open(host, code) {
    this.leave(); this.setup = null; this.host = host; this.round = 0; this.met = false; const c = cleanCode(code);
    if (!host && !goodCode(code)) { this.ui.panel('Enter the code', 'Your host sees a code of five letters and numbers after choosing Host.', [], [['Back', () => this.ui.menu()]]); return; }
    const net = this.net = new Net({ host, code: c, on: {
      code: (k) => this.net === net && this._waiting(k), up: () => this.net === net && this._up(), text: (s) => this.net === net && this._text(s),
      down: () => this.net === net && this._down(), error: (k) => this.net === net && this._stop(k, c) } });
    this.ui.panel(host ? 'Fly together' : 'Joining ' + c, host ? 'Getting a code for your flight.' : 'Looking for your host.', [], [['Cancel', () => this.ui.menu()]]); net.open();
  }
  _url(code) { const u = new URL(location.pathname, location.origin), b = new URLSearchParams(location.search).get('broker'); u.searchParams.set('join', code); if (b) u.searchParams.set('broker', b); return u.href; }
  _waiting(code) {
    const url = this._url(code), copy = async (e) => { const b = e?.currentTarget; let ok = false; try { await navigator.clipboard.writeText(url); ok = true; } catch { } if (b) b.textContent = ok ? 'Link copied' : 'Copy the link below'; };
    const share = navigator.share && matchMedia('(pointer:coarse)').matches ? ['Send link', () => navigator.share({ title: 'Salish Skies', url }).catch(() => { })] : ['Copy link', copy];
    this.ui.panel('Waiting for your ' + this.who, `Send the link, or read out the code: they choose Fly together, then Join. Keep this page open. ${this.who === 'opponent' ? 'The fight starts' : 'You both take off'} as soon as they are in.`, [['Code', `<span class="code">${code}</span>`], ['Link', `<span class="link">${url.replace(/&/g, '&amp;')}</span>`]], [share, ['Cancel', () => this.ui.menu()]]);   // both made here, from known letters
  }
  _up() { if (!this.host) { this.net.send({ t: 'hello', v: PROTO }); this.ui.panel('Found your host', 'Getting the flight plan.', [], [['Cancel', () => this.ui.menu()]]); } }
  _text(s) {
    const m = parse(s); if (!m) return;
    switch (m.t) {
      case 'hello': if (!this.host || this.met) return;
        if (m.v !== PROTO) { this.net.send({ t: 'ver', v: PROTO }); if (this.link) { this.ui.say('The other player needs to reload the game'); setTimeout(() => this.net?.hangUp(), 400); } else this._stop('ver'); return; }
        this.met = true; if (this.link) { this.link.expect(); this._start(); this.ui.say(`Your ${this.who} is on the way`); } else { this.setup = { ...this.ui.settings() }; this.round = 1; this._start(); this._fly(); } return;
      case 'start': if (this.host || m.r <= this.round) return; if (!Object.hasOwn(this.ui.times, m.tm) || !Object.hasOwn(this.ui.places, m.at)) return; { const again = this.round > 0; this.round = m.r; this.setup = { difficulty: m.d, foes: m.f, time: m.tm, weather: m.w, duel: m.x, place: m.at }; this._fly(again); } return;
      case 'ver': if (!this.host) this._stop('ver'); return;
      case 'full': if (!this.host) this._stop('full'); return;
      case 'again': if (this.host && this.link?.phase === 'over') this.restart(); return;
      case 'bye': this.link?.drop(`Your ${this.who} has left. Flying on alone`); this._free(); return;
      default: this.link?.receive(m);
    }
  }
  _start() { const s = this.setup; this.net.send({ t: 'start', r: this.round, d: s.difficulty, f: s.foes, tm: s.time, w: +s.weather, x: s.duel, at: s.place }); }
  _fly(again = false) {
    const alone = !this.net?.conn, link = this.link = new (this.setup.duel ? Duel : Coop)({ host: this.host || alone, foes: this.setup.foes, round: this.round, clock: () => performance.now() / 1000, send: (m, d) => this.net?.send(m, d) }); link.onGone = () => this._free();
    link.solo = alone; this.ui.fly({ ...this.setup, link, host: this.host, again });
  }
  /** The other player's line closed. The host keeps the code open, so the same link works again. */
  _down() {
    if (!this.link) { if (this.host) this.met = false; else this._stop('blocked'); return; }
    this.link.drop(`Your ${this.who} has gone. Flying on alone`); this._free();
  }
  _free() { if (this.host) { this.met = false; this.net?.hangUp(); } else { this.net?.close(); this.net = null; } }
  _stop(k, code) { this.net?.close(); this.net = null; if (this.link) return; const w = WHY[k] || WHY.broker, h = this.host; this.ui.panel(w[0], w[1](code), [], [...(k === 'full' ? [] : [['Try again', () => this.open(h, code)]]), ['Menu', () => this.ui.menu()]]); }

  /** Buttons of the pause panel. */
  buttons(resume) {
    const l = [['Resume', resume]]; if (this.host || this.link?.solo) l.push(['Restart', () => this.restart()]); else if (this.link?.phase === 'over') l.push(['Rematch', () => this.rematch()]);
    if (this.host && this.net && this.link?.solo) l.push(['Invite', () => this._invite(resume)]); return [...l, ['Menu', () => this.ui.menu()]];
  }
  _invite(resume) { const url = this._url(this.net.code); this.ui.panel(this.who === 'opponent' ? 'Invite an opponent' : 'Invite a wingman', 'They can join while you fly.', [['Code', `<span class="code">${this.net.code}</span>`], ['Link', `<span class="link">${url.replace(/&/g, '&amp;')}</span>`]], [['Copy link', (e) => { const b = e.currentTarget; navigator.clipboard?.writeText(url).then(() => { b.textContent = 'Link copied'; }, () => { }); }], ['Resume', resume]]); }
  /** Either player may ask for another match; the host starts it. */
  rematch() { if (this.host || !this.net) this.restart(); else this.net.send({ t: 'again' }); }
  restart() { this.round++; if (this.host && this.net?.conn) this._start(); this._fly(true); }
  leave() { if (!this.active) return; this.net?.send({ t: 'bye' }); this.net?.close(); this.net = this.link = null; this.met = false; this._sleep(); }

  /** Browsers stop drawing hidden tabs. Keep the simulation going so the other player's sky does not freeze. */
  _sleep() {
    const on = document.hidden && !!this.link && this.ui.state() === 'play';
    if (!on) { this.worker?.postMessage(0); if (this.back) { clearInterval(this.back); this.back = 0; } return; }
    this.last = performance.now(); const tick = () => { if (!document.hidden || !this.link || this.ui.state() !== 'play') return; const now = performance.now(); let d = Math.min(1.5, (now - this.last) / 1000); this.last = now; while (d > 0.002) { const h = Math.min(0.05, d); this.ui.sim().update(h, {}); d -= h; } };
    if (!this.worker) try { this.worker = new Worker(URL.createObjectURL(new Blob([SLEEPER], { type: 'text/javascript' }))); this.worker.onmessage = () => tick(); this.worker.onerror = () => { this.worker = null; if (!this.back) this.back = setInterval(tick, 250); }; } catch { this.worker = null; }
    if (this.worker) this.worker.postMessage(1); else if (!this.back) this.back = setInterval(tick, 250);
  }
}

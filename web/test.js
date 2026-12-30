// How fast do two devices reach each other? The first device shows a QR code,
// the second one opens it, and the browsers connect to each other with WebRTC.
// Only the greeting runs through the server (/ws); the test data goes from one
// device to the other.
export const LINKS = 4; // connections that carry the data side by side
const CHUNK = new Uint8Array(64 * 1024);
const HIGH = 1024 * 1024, LOW = 256 * 1024;
// One direction: how long, and how much at most. Between two networks the data
// can cost money (mobile data), so less of it is sent.
export const LIMITS = { local: { ms: 7000, bytes: 1.5e9 }, internet: { ms: 5000, bytes: 40e6 } };

const LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0, 1, I or O

/** A code short enough to type on a TV: a billion possible ones. */
export const newRoom = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => LETTERS[b % 32]).join("");

/** The code in a typed text or at the end of an address, or "". */
export function roomFrom(text) {
  const code = String(text || "").replace(/^#/, "").replace(/[\s-]/g, "").toUpperCase();
  return /^[2-9A-HJ-NP-Z]{6}$/.test(code) ? code : "";
}

/** Megabits per second, from bytes and milliseconds. */
export const mbps = (bytes, ms) => (ms > 0 ? (bytes * 8) / ms / 1000 : 0);

/** A number the way the page's language writes it: 0.8, 9.7, 94, 943. */
export const show = (value, lang) => new Intl.NumberFormat(lang, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value > 0 ? value : 0);

/** "27 seconds", "6.7 minutes", "2.2 hours", in the page's language. */
export function duration(seconds, lang) {
  if (!Number.isFinite(seconds)) return "–";
  const [n, unit] = seconds < 90 ? [seconds, "second"] : seconds < 5400 ? [seconds / 60, "minute"] : [seconds / 3600, "hour"];
  return new Intl.NumberFormat(lang, { style: "unit", unit, unitDisplay: "long", maximumFractionDigits: n < 10 ? 1 : 0 }).format(n);
}

export function median(list) {
  const s = [...list].sort((a, b) => a - b), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0;
}

/**
 * The description of a device with its real address in the local network.
 * Browsers write a random "….local" name instead of it, and many Wi-Fi networks
 * do not pass on the multicast that finds such a name. The server tells each
 * device the address it sees (`ip`), and that is added next to the name.
 */
export function withAddress(sdp, ip) {
  if (!ip) return sdp;
  const v6 = ip.includes(":");
  return sdp.split("\r\n").flatMap((line) => {
    const m = /^(a=candidate:)(\S+)( \d+ udp )(\d+) \S+\.local (\d+ typ host.*)$/i.exec(line);
    if (!m) return [line];
    return [line, `${m[1]}${v6 ? 9 : 8}${m[2].slice(-6)}${m[3]}${m[4]} ${ip} ${m[5]}`];
  }).join("\r\n");
}

/** Seconds for one gigabyte at this speed. */
export const gigabyteSeconds = (value) => (value > 0 ? 8000 / value : Infinity);

const v6net = (a) => { // the first four groups: the network of an IPv6 address
  const [head, tail] = a.split("%")[0].toLowerCase().split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const all = a.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return all.slice(0, 4).map((x) => parseInt(x, 16)).join(":");
};
const isPrivate = (a) => /\.local$/i.test(a) || /^(10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^(f[cd]|fe[89ab])[0-9a-f]*:|^::1$/i.test(a);

/** The public addresses a browser names when it says how it can be reached. */
export const publicOf = (sdp) => [...String(sdp || "").matchAll(/^a=candidate:\S+ \d+ \S+ \d+ (\S+) \d+ typ srflx/gm)].map((m) => m[1]);

/** Behind one router: the same public IPv4 address or the same IPv6 network. */
export const oneRouter = (mine, theirs) => mine.some((a) => theirs.some((b) => (a.includes(":") && b.includes(":") ? v6net(a) === v6net(b) : a === b)));

/**
 * True when the chosen way leads to a private address of the other device.
 * Browsers hide those, so a "host" without an address is one; for the other
 * kinds no address means nothing.
 */
export const isHome = (remote) => remote?.candidateType === "host" && (!remote.address || isPrivate(remote.address));

/**
 * "local" | "internet". Phones of one mobile provider can share an address, so
 * that counts only with a short delay; without any clue only a very short one.
 */
export function route({ home, together, known, ms }) {
  if (home) return "local";
  return ms < (together ? 30 : known ? 0 : 5) ? "local" : "internet";
}

/**
 * The speed of what arrives. The first 15% (a connection starts slowly) and
 * the last 5% (a few late packets) do not count.
 */
export class Meter {
  constructor() { this.marks = []; this.all = 0; }
  add(bytes, now) {
    this.all += bytes;
    const last = this.marks[this.marks.length - 1];
    if (last && now - last[0] < 20) last[1] = this.all; else this.marks.push([now, this.all]);
  }
  get value() {
    const m = this.marks;
    if (m.length < 3) return 0;
    const from = m.find((x) => x[1] >= this.all * 0.15), to = m.find((x) => x[1] >= this.all * 0.95);
    const [a, b] = to[0] - from[0] >= 200 ? [from, to] : [m[0], m[m.length - 1]];
    return mbps(b[1] - a[1], b[0] - a[0]);
  }
}

function gathered(pc, wait = 1500) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, wait);
    pc.addEventListener("icegatheringstatechange", () => { if (pc.iceGatheringState === "complete") done(); });
  });
}

/**
 * One device of the test. on(event, data): "waiting", "connecting",
 * "begin", "ping" {ms, jitter}, "route" {route}, "speed" {way, value}, "result"
 * {way, value}, "done", "failed" {why}.
 */
export class LanTest {
  constructor({ room, host, on, signal, limits = LIMITS }) {
    Object.assign(this, { room, host, on, signal, limits });
    this.me = newRoom() + newRoom();
    this.peer = "";
    this.pcs = []; this.data = []; this.closed = false;
  }

  start() {
    const ws = this.ws = new WebSocket(`${this.signal}?room=${this.room}`);
    ws.onmessage = ({ data }) => {
      let f; try { f = JSON.parse(data); } catch { return; }
      if (f.type === "joined") {
        this.ip = f.ip || "";
        this.ice = (f.stun || []).map((urls) => ({ urls }));
        if (this.host) { if (!this.peer) this.on("waiting"); } else if (!this.peer) { this.on("connecting"); this.greet(); }
        return;
      }
      if (f.from === this.me || (f.to && f.to !== this.me)) return;
      this.heard(f).catch(() => this.fail("connect"));
    };
    // The first device may wait for minutes: a dropped socket is opened again.
    ws.onclose = () => {
      if (this.ready || this.closed) return;
      if ((this.drops = (this.drops || 0) + 1) > 5) return this.fail("server");
      setTimeout(() => { if (!this.ready && !this.closed) this.start(); }, 1000 * this.drops);
    };
    if (!this.host && !this.timer) this.giveUp(25000, "nobody");
  }

  say(frame) {
    if (this.ws.readyState !== 1) return;
    this.ws.send(JSON.stringify({ ...frame, from: this.me, to: this.peer || undefined }));
  }

  /** What this device says about how it can be reached. */
  sdp(pc) { return withAddress(pc.localDescription.sdp, this.ip); }

  /** Until the first device answers: it may be connecting again itself. */
  greet() {
    this.say({ t: "hello" });
    clearInterval(this.hello);
    this.hello = setInterval(() => { if (this.peer || this.closed) clearInterval(this.hello); else this.say({ t: "hello" }); }, 3000);
  }

  giveUp(ms, why) { clearTimeout(this.timer); this.timer = setTimeout(() => { if (!this.ready) this.fail(why); }, ms); }

  async heard(f) {
    if (f.t === "hello" && this.host) {
      if (this.peer) { if (f.from !== this.peer) this.say2(f.from, { t: "busy" }); return; }
      this.peer = f.from;
      this.on("connecting");
      this.giveUp(25000, "connect");
      for (let i = 0; i <= LINKS; i++) this.link(i);
      await Promise.all(this.pcs.map(async (pc, i) => {
        await pc.setLocalDescription(await pc.createOffer());
        await gathered(pc);
        this.say({ t: "call", i, sdp: this.sdp(pc) });
      }));
    } else if (f.t === "call" && !this.host && !this.pcs[f.i] && f.i <= LINKS) {
      this.peer = f.from;
      this.giveUp(25000, "connect");
      const pc = this.link(f.i);
      await pc.setRemoteDescription({ type: "offer", sdp: f.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      this.say({ t: "reply", i: f.i, sdp: this.sdp(pc) });
    } else if (f.t === "reply" && this.host && f.from === this.peer) {
      await this.pcs[f.i]?.setRemoteDescription({ type: "answer", sdp: f.sdp });
    } else if (f.t === "busy" && !this.host && !this.peer) this.fail("busy");
  }

  say2(to, frame) { const p = this.peer; this.peer = to; this.say(frame); this.peer = p; }

  /** Connection 0 carries the talk, the others the data. */
  link(i) {
    const pc = this.pcs[i] = new RTCPeerConnection({ iceServers: this.ice || [] });
    const dc = pc.createDataChannel(i ? "data" : "talk", { negotiated: true, id: 0, ordered: i === 0 });
    dc.binaryType = "arraybuffer";
    if (i) {
      this.data[i - 1] = dc;
      dc.bufferedAmountLowThreshold = LOW;
      dc.onmessage = ({ data }) => { if (this.meter) { const now = performance.now(); this.meter.add(data.byteLength, now); } };
    } else {
      this.talk = dc;
      dc.onmessage = ({ data }) => this.told(JSON.parse(data));
      dc.onclose = () => { if (!this.closed) this.fail("lost"); };
    }
    dc.onopen = () => this.opened();
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed" && !this.closed) this.fail(this.ready ? "lost" : "connect"); };
    return pc;
  }

  async opened() {
    if (this.ready || this.talk?.readyState !== "open" || this.data.filter((d) => d.readyState === "open").length < LINKS) return;
    this.ready = true;
    clearTimeout(this.timer);
    this.ws.onclose = null; this.ws.close();
    // Both say what they see of the way; the first device decides (run).
    this.tell({ t: "way", home: await this.atHome().catch(() => false) });
  }

  async atHome() {
    const stats = await this.pcs[1].getStats(), by = new Map(); let pair;
    stats.forEach((s) => by.set(s.id, s));
    stats.forEach((s) => { if (s.type === "transport" && s.selectedCandidatePairId) pair = by.get(s.selectedCandidatePairId); });
    if (!pair) stats.forEach((s) => { if (s.type === "candidate-pair" && (s.selected || (s.nominated && s.state === "succeeded"))) pair = s; });
    return isHome(by.get(pair?.remoteCandidateId));
  }

  decide(ms) {
    const pc = this.pcs[1], mine = publicOf(pc.localDescription?.sdp), theirs = publicOf(pc.remoteDescription?.sdp);
    return route({ home: this.home, together: oneRouter(mine, theirs), known: mine.length > 0 && theirs.length > 0, ms });
  }

  tell(m) { if (this.talk?.readyState === "open") this.talk.send(JSON.stringify(m)); }

  told(m) {
    if (m.t === "way") {
      if (this.host) this.atHome().catch(() => false).then((home) => { this.home = home || m.home; this.run(); });
    } else if (m.t === "route") {
      this.route = m.route;
      this.on("route", { route: m.route });
    } else if (m.t === "ping") this.tell({ t: "pong", n: m.n });
    else if (m.t === "pong") this.pong?.(m.n);
    else if (m.t === "delay") this.on("ping", m);
    else if (m.t === "take") { // the other side starts sending
      this.meter = new Meter();
      this.on("speed", { way: "in", value: 0 });
      clearInterval(this.tick);
      this.tick = setInterval(() => { const v = this.meter?.value || 0; this.on("speed", { way: "in", value: v }); this.tell({ t: "now", value: v }); }, 250);
      this.tell({ t: "go" });
    } else if (m.t === "go") this.go?.();
    else if (m.t === "now") this.on("speed", { way: "out", value: m.value });
    else if (m.t === "sent") { // everything of this direction is sent
      clearInterval(this.tick);
      const value = this.meter?.value || 0; this.meter = null;
      this.on("result", { way: "in", value });
      this.tell({ t: "got", value });
    } else if (m.t === "got") { this.on("result", { way: "out", value: m.value }); this.got?.(m.value); }
    else if (m.t === "your-turn") this.send().then(() => this.tell({ t: "finished" }));
    else if (m.t === "finished") this.finished?.();
    else if (m.t === "again") { if (this.host) this.run(); }
    else if (m.t === "begin") this.on("begin");
    else if (m.t === "done") this.on("done");
  }

  again() { if (this.host) this.run(); else this.tell({ t: "again" }); }

  async run() { // the first device leads
    if (this.running) return;
    this.running = true;
    try {
      this.tell({ t: "begin" }); this.on("begin");
      const delay = await this.delay();
      this.on("ping", delay); this.tell({ t: "delay", ...delay });
      this.route = this.decide(delay.ms);
      this.on("route", { route: this.route }); this.tell({ t: "route", route: this.route });
      await this.send();
      const turn = new Promise((r) => { this.finished = r; });
      this.tell({ t: "your-turn" });
      await turn;
      this.tell({ t: "done" }); this.on("done");
    } finally { this.running = false; }
  }

  async delay(count = 20) {
    const times = [];
    for (let n = 0; n < count && !this.closed; n++) {
      const t = performance.now();
      await Promise.race([new Promise((r) => { this.pong = (k) => { if (k === n) r(); }; this.tell({ t: "ping", n }); }), new Promise((r) => setTimeout(r, 1500))]);
      times.push(performance.now() - t);
      await new Promise((r) => setTimeout(r, 40));
    }
    const ms = median(times);
    return { ms, jitter: median(times.map((x) => Math.abs(x - ms))) };
  }

  /** Sends test data over all links until the time or the amount is used up. */
  async send() {
    this.on("speed", { way: "out", value: 0 });
    await new Promise((r) => { this.go = r; this.tell({ t: "take" }); });
    const { ms, bytes } = this.limits[this.route] || this.limits.local, end = performance.now() + ms;
    let left = bytes;
    await Promise.all(this.data.map((dc) => new Promise((resolve) => {
      const more = () => {
        while (dc.readyState === "open" && left > 0 && dc.bufferedAmount < HIGH) {
          if (performance.now() >= end) break;
          left -= CHUNK.byteLength;
          try { dc.send(CHUNK); } catch { break; }
        }
        if (dc.readyState !== "open" || left <= 0 || performance.now() >= end) { dc.onbufferedamountlow = null; resolve(); }
      };
      dc.onbufferedamountlow = more;
      setTimeout(() => { dc.onbufferedamountlow = null; resolve(); }, ms + 200);
      more();
    })));
    const drained = performance.now() + 4000; // what is still queued must not count for the way back
    while (this.data.some((d) => d.readyState === "open" && d.bufferedAmount > 0) && performance.now() < drained) await new Promise((r) => setTimeout(r, 20));
    const got = new Promise((r) => { this.got = r; });
    this.tell({ t: "sent" });
    await got;
  }

  fail(why) { if (this.closed) return; this.close(); this.on("failed", { why }); }

  close() {
    this.closed = true;
    clearTimeout(this.timer); clearInterval(this.tick); clearInterval(this.hello);
    try { this.ws.onclose = null; this.ws.close(); } catch { /* never opened */ }
    for (const pc of this.pcs) try { pc.close(); } catch { /* already closed */ }
  }
}

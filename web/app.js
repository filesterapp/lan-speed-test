import { LanTest, newRoom, roomFrom, show, duration, gigabyteSeconds } from "./test.js";
import { qrMatrix, qrPath } from "./qr.js";

/** Above this the browser can be what holds the speed back, not the network. */
const BROWSER_LIMIT = 250;

const WHY = {
  nobody: ["The first device does not answer", "Open the test on the first device again and scan the new code."],
  busy: ["This test already has two devices", "Start a new test on one of them and scan the new code."],
  connect: ["The two devices cannot reach each other", "Put both in the same network, not a guest Wi-Fi, and switch off any VPN. On a Mac or an iPhone, allow the browser to use the local network."],
  lost: ["The connection was lost", "One page was closed or a screen went dark. Start the test again."],
  server: ["No connection to the test server", "Check that it is still running and that this device can reach it."],
  unsupported: ["This browser cannot run the test", "WebRTC is switched off or missing here. Try another browser, or pause the extension that blocks it."],
};

const $ = (id) => document.getElementById(id);
const lang = document.documentElement.lang;
let second = roomFrom(location.hash);
let test = null, results = {}, finished = false, wake = null;

function view(name) { for (const v of ["start", "connecting", "waiting", "result", "failed"]) $(`${v}-view`).hidden = v !== name; }

const awake = async () => { try { wake = await navigator.wakeLock?.request("screen"); } catch { /* the screen may go dark */ } };
const asleep = () => { wake?.release?.().catch(() => {}); wake = null; };

/** The address of this page as another device can open it: never "localhost". */
async function shareable(room) {
  let origin = location.origin;
  if (/^(localhost|127\.|\[::1\])/.test(location.hostname)) {
    try {
      const { url, addresses } = await (await fetch("config")).json();
      if (url) return `${url}#${room}`;
      if (addresses[0]) origin = `${location.protocol}//${addresses[0]}${location.port ? `:${location.port}` : ""}`;
    } catch { /* keep what we have */ }
  }
  return `${origin}${location.pathname}#${room}`;
}

function draw(link) {
  const { d, size } = qrPath(qrMatrix(link));
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  $("qr").setAttribute("viewBox", `0 0 ${size} ${size}`);
  $("qr").replaceChildren(path);
  $("link").value = link;
  $("code").textContent = link.slice(-6);
}

function on(event, d) {
  if (event === "waiting" || event === "connecting") view(event);
  else if (event === "begin") {
    results = {}; finished = false; view("result");
    $("head").textContent = "Testing… Keep both screens on.";
    for (const id of ["out", "in", "ping", "jitter"]) $(id).textContent = "–";
    $("done").hidden = $("internet").hidden = true;
    awake();
  } else if (event === "ping") { $("ping").textContent = show(d.ms, lang); $("jitter").textContent = show(d.jitter, lang); }
  else if (event === "route") $("internet").hidden = d.route !== "internet";
  else if (event === "speed" || event === "result") {
    $(d.way).textContent = show(d.value, lang);
    if (event === "result") results[d.way] = d.value;
  } else if (event === "done") {
    finished = true; asleep();
    $("head").textContent = "Finished";
    $("gigabyte").textContent = duration(gigabyteSeconds(results.out), lang);
    $("fast").hidden = Math.max(results.in || 0, results.out || 0) < BROWSER_LIMIT;
    $("done").hidden = $("again").hidden = false;
  } else if (event === "failed") {
    asleep();
    if (finished) { $("again").hidden = true; return; } // the other page is closed: the result stays
    [$("why").textContent, $("hint").textContent] = WHY[d.why] || WHY.connect;
    view("failed");
  }
}

async function begin() {
  test?.close();
  finished = false;
  if (typeof RTCPeerConnection !== "function" || typeof WebSocket !== "function") return on("failed", { why: "unsupported" });
  view("connecting");
  const room = second || newRoom();
  if (!second) draw(await shareable(room));
  const signal = new URL("ws", location.href);
  signal.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  signal.hash = "";
  test = new LanTest({ room, host: !second, on, signal: signal.href });
  test.start();
}

$("start").addEventListener("click", begin);
$("retry").addEventListener("click", begin);
$("join").addEventListener("submit", (e) => {
  e.preventDefault();
  const room = roomFrom($("typed").value);
  $("typed").setAttribute("aria-invalid", String(!room));
  $("bad").hidden = !!room;
  if (room) location.hash = room; // hashchange joins
  else $("typed").focus();
});
$("again").addEventListener("click", () => test?.again());
$("link").addEventListener("focus", (e) => e.target.select());
addEventListener("pagehide", () => test?.close());
// A new code scanned while this page is open changes only the end of the address.
addEventListener("hashchange", () => { const room = roomFrom(location.hash); if (room) { second = room; begin(); } });
if (second) begin();

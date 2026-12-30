import assert from "node:assert/strict";
import test from "node:test";
import { Meter, duration, gigabyteSeconds, isHome, newRoom, oneRouter, roomFrom, route, withAddress } from "../web/test.js";

const NAMED = "a=candidate:3034129512 1 udp 2113937151 3f2b.local 54321 typ host generation 0";
test("a hidden address gets the one the server sees next to it", () => {
  const sdp = ["v=0", NAMED, "a=candidate:1 1 tcp 1518280447 3f2b.local 9 typ host tcptype active", "a=end-of-candidates", ""].join("\r\n");
  const out = withAddress(sdp, "192.168.1.20").split("\r\n");
  assert.equal(out.length, 6);
  assert.equal(out[1], NAMED);
  assert.match(out[2], /^a=candidate:\d+ 1 udp 2113937151 192\.168\.1\.20 54321 typ host generation 0$/);
  assert.equal(withAddress(sdp, ""), sdp);
});
test("a device that shows its address keeps its description", () => {
  const sdp = "v=0\r\na=candidate:1 1 udp 2113937151 192.168.1.20 54321 typ host\r\n";
  assert.equal(withAddress(sdp, "192.168.1.20"), sdp);
});
test("the room is read from the end of the address only when it is one", () => {
  for (const good of ["#ABC234", "abc234", "abc 234", "ABC-234"]) assert.equal(roomFrom(good), "ABC234");
  for (const bad of ["", "#", "ABC", "ABC1O0", "ABC2345", "#r=ABC234"]) assert.equal(roomFrom(bad), "");
  for (let i = 0; i < 200; i++) { const room = newRoom(); assert.equal(roomFrom(room), room); }
});
test("speed: the slow start and the stragglers do not count", () => {
  const m = new Meter(); let now = 0;
  for (; now < 500; now += 25) m.add(1000, now);
  for (; now < 5500; now += 25) m.add(312500, now); // 100 Mbit/s
  assert.ok(Math.abs(m.value - 100) < 2, String(m.value));
});
test("same network or internet", () => {
  assert.ok(isHome({ candidateType: "host", address: "192.168.1.4" }));
  assert.ok(!isHome({ candidateType: "srflx", address: "203.0.113.9" }));
  assert.ok(oneRouter(["203.0.113.9"], ["203.0.113.9"]));
  assert.equal(route({ home: true, ms: 90 }), "local");
  assert.equal(route({ home: false, together: false, known: true, ms: 2 }), "internet");
});
test("time for a gigabyte", () => {
  assert.equal(duration(gigabyteSeconds(80), "en"), "1.7 minutes");
  assert.equal(duration(gigabyteSeconds(0), "en"), "–");
});

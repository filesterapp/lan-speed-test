// Two real browsers against the real server: node test/browser.mjs
// PLAYWRIGHT=<path to playwright's index.mjs> when it is not installed here.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const pw = await import(process.env.PLAYWRIGHT || "playwright");
const root = path.resolve(import.meta.dirname, "..");
const bin = path.join(mkdtempSync(path.join(tmpdir(), "lst-")), "lst");
execFileSync("go", ["build", "-o", bin, "."], { cwd: root });
const port = 18090, server = spawn(bin, ["-listen", `:${port}`], { stdio: "ignore" });
const base = `http://localhost:${port}/`;
for (let i = 0; i < 50; i++) { try { if ((await fetch(`${base}healthz`)).ok) break; } catch { /* not yet */ } await new Promise((r) => setTimeout(r, 100)); }
let failed = 0;
async function check(name, run) {
  try { console.log(`ok   ${name}${(await run()) || ""}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message.split("\n")[0]}`); }
}
const open = async (engine, url) => { const p = await (await engine.newContext()).newPage(); const errors = []; p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); }); await p.goto(url); return Object.assign(p, { errors }); };
const visible = (p, id, ms = 40000) => p.locator(`#${id}`).waitFor({ state: "visible", timeout: ms });
const assert = (yes, text) => { if (!yes) throw new Error(text); };

const engines = { chromium: await pw.chromium.launch() };
for (const name of ["firefox", "webkit"]) try { engines[name] = await pw[name].launch(); } catch { console.log(`skip ${name}: not installed`); }

for (const other of Object.keys(engines)) await check(`chromium and ${other}`, async () => {
  const a = await open(engines.chromium, base);
  await a.click("#start"); await visible(a, "waiting-view");
  const link = await a.inputValue("#link");
  assert(!link.includes("localhost"), `the link for the other device is ${link}`);
  const b = await open(engines[other], link);
  await visible(a, "done"); await visible(b, "done");
  const [out, into, there] = [await a.textContent("#out"), await a.textContent("#in"), await b.textContent("#in")];
  assert(Number(out.replace(/\D/g, "")) > 0 && Number(into.replace(/\D/g, "")) > 0, `${out} / ${into}`);
  assert(out === there, `the two pages disagree: ${out}, ${there}`);
  assert(await a.locator("#internet").isHidden(), "called it the internet");
  await b.click("#again"); await a.waitForFunction(() => /Testing/.test(document.querySelector("#head").textContent)); await visible(a, "done");
  await b.close(); await a.waitForTimeout(1500);
  assert(await a.locator("#result-view").isVisible(), "the result went away with the other device");
  assert(!a.errors.length && !b.errors.length, [...a.errors, ...b.errors].join("; "));
  await a.context().close();
  return `  ${out} / ${into} Mbit/s`;
});
await check("a third device is told that the test is taken", async () => {
  const a = await open(engines.chromium, base); await a.click("#start"); await visible(a, "waiting-view");
  const link = await a.inputValue("#link"); const b = await open(engines.chromium, link), c = await open(engines.chromium, link);
  await Promise.race([visible(b, "failed-view"), visible(c, "failed-view")]);
  const text = (await b.textContent("#why")) || (await c.textContent("#why"));
  assert(/already has two/.test(text), text);
  for (const p of [a, b, c]) await p.context().close();
});
await check("an old code says so", async () => {
  const p = await open(engines.chromium, `${base}#ZZZZZZ`); await visible(p, "failed-view");
  assert(/does not answer/.test(await p.textContent("#why")), await p.textContent("#why"));
});
await check("the code can be typed", async () => {
  const a = await open(engines.chromium, base); await a.click("#start"); await visible(a, "waiting-view");
  const b = await open(engines.chromium, base);
  await b.fill("#typed", "abc"); await b.click(".second"); await visible(b, "bad", 2000);
  await b.fill("#typed", (await a.textContent("#code")).toLowerCase()); await b.click(".second");
  await visible(a, "result-view"); await visible(b, "result-view");
  for (const p of [a, b]) await p.context().close();
});
for (const [name, viewport] of [["phone", { width: 360, height: 740 }], ["desktop", { width: 1280, height: 800 }]]) await check(`no sideways scrolling: ${name}`, async () => {
  const p = await (await engines.chromium.newContext({ viewport })).newPage(); await p.goto(base); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}-start.png` }); await p.click("#start"); await visible(p, "waiting-view");
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "wider than the screen");
});
for (const e of Object.values(engines)) await e.close();
server.kill();
process.exit(failed ? 1 : 0);

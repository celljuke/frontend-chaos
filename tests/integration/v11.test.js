import { expect, test } from "vitest";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import { scan, groupControls } from "../../dist/packages/reporter/src/scan.js";
import { measureControls } from "../../dist/packages/playwright/src/index.js";

async function setup(t, html) {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const server = createServer((req, res) => {
    if (req.url === "/data") {
      res.end("{}");
      return;
    }
    res.setHeader("content-type", "text/html");
    res.end(req.url === "/" ? html() : "");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => server.close());
  return {
    browser,
    project: { origin: "http://127.0.0.1:" + server.address().port },
  };
}
const peers = (
  i,
) => `<a href="/item" data-index="${i}" style="position:relative;display:block;width:300px;height:42px">
<button aria-labelledby="s" style="position:absolute;left:0;width:160px;height:30px">private title</button>
<span role="button" aria-label="Assignee" style="position:absolute;left:8px;width:24px;height:24px"><span>AB</span></span></a>`;
test("overlapping peers have local coverage, stable identities and numbered maps despite layout differences", async (t) => {
  let n = 0;
  const { browser, project } = await setup(
    t,
    () =>
      "<span hidden id=s>Set status</span>" +
      peers(1) +
      peers(2) +
      (++n === 1 ? '<div style="width:2000px">extra</div>' : ""),
  );
  const report = await scan(browser, project, {
    path: "/",
    profiles: ["desktop"],
    controlsOnly: true,
    repeat: 2,
  });
  const row = report.rows[0];
  expect(row.controlsStatus).toBe("confirmed");
  expect(row.reproduction.differences).toContain("layout");
  const g = row.geometry;
  expect(g.problems[0]).toMatchObject({
    peer: true,
    rowIndex: 1,
    receiver: "Assignee (control)",
    geometricCoverage: 12,
    centerIntercepted: false,
    measuredBlocker: { w: 24 },
  });
  expect(g.problems[0].name).toContain("Set status");
  expect(JSON.stringify(g)).not.toContain("private title");
  expect(groupControls([row])[0]).toMatchObject({
    observations: 2,
    reproduced: 2,
  });
  const png = PNG.sync.read(readFileSync(join(report.dir, row.annotated)));
  expect(png.height).toBeGreaterThan(800);
  expect(png.data.indexOf(Buffer.from([152, 33, 58, 255]))).toBeGreaterThan(-1);
}, 30000);
test("scroll limits distinguish reachable controls, sidebar starvation and clipped tags", async (t) => {
  const { browser } = await setup(t, () => "");
  const page = await browser.newPage({
    viewport: { width: 1024, height: 800 },
  });
  await page.setContent(
    '<style>body{margin:0}</style><div style="width:1119px;overflow:hidden"><button style="margin-left:1160px">Menu</button></div><button style="margin-left:1050px;width:50px">Edit</button>',
  );
  const g = await page.evaluate(measureControls);
  expect(g.problems).toHaveLength(1);
  expect(g.problems[0].horizontal).toMatchObject({
    offsets: [95],
    maximum: { x: 1065 },
    centerHit: false,
    visiblePercent: 0,
  });
  expect(g.horizontalChecks.some((h) => h.probe.centerHit)).toBe(true);
  expect(await page.evaluate(() => scrollX)).toBe(0);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.setContent(
    '<body style="margin:0;display:flex"><aside style="width:208px;height:600px"></aside><main style="width:80px;overflow:hidden"><button style="margin-left:200px">Search</button></main>',
  );
  expect(
    (await page.evaluate(measureControls)).problems[0].sidebar,
  ).toMatchObject({ width: 208, remaining: 80 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.setContent(
    '<div style="display:flex;overflow:hidden"><span style="min-width:1350px">tags</span><button>Menu</button></div>',
  );
  expect((await page.evaluate(measureControls)).problems[0]).toMatchObject({
    kind: "unreachable",
    cause: "Non-wrapping flex container",
  });
}, 30000);
test("later virtual windows retain full metrics and repeated failures", async (t) => {
  const { browser, project } = await setup(
    t,
    () => `<main style="height:160px;overflow:auto"><div style="height:600px"><div id="rows" style="position:sticky;top:0"><div data-index="0">start</div></div></div></main>
 <script>const root=document.querySelector("main");root.onscroll=()=>{rows.innerHTML=root.scrollTop?'<div data-index="48" style="width:110px;overflow:hidden;white-space:nowrap">'+('<button style="margin-left:150px">Menu</button>').repeat(9)+'</div>':'<div data-index="0">start</div>'}</script>`,
  );
  const r = await scan(browser, project, {
    path: "/",
    profiles: ["desktop"],
    repeat: 2,
    virtualized: true,
    windowScreenshots: true,
    controlsOnly: true,
  });
  const row = r.rows[0],
    w = row.windowFiles.find((f) => f.index === 1);
  for (const window of row.windowFiles) {
    expect(readFileSync(join(r.dir, window.image)).length).toBeGreaterThan(50);
    expect(readFileSync(join(r.dir, "report.html"), "utf8")).toContain(
      window.image,
    );
  }
  expect(row.windowFiles.some((f) => f.attempt === 2)).toBe(true);
  const raw = JSON.parse(readFileSync(join(r.dir, w.file), "utf8"));
  expect(raw.geometry.problems).toHaveLength(9);
  expect(raw.geometry.observations).toHaveLength(9);
  const exported = readFileSync(join(r.dir, r.regression), "utf8");
  expect(exported).toContain(row.geometry.problems[8].id);
  expect(exported).toContain("window.offset");
  expect(raw.geometry.horizontalChecks).toHaveLength(9);
  expect(row.geometry.problems).toHaveLength(9);
  expect(row.geometry.problems[8]).toMatchObject({
    windowIndex: 1,
    rowIndex: 48,
    measured: { w: expect.any(Number) },
  });
  expect(row.controlsStatus).toBe("confirmed");
  expect(readFileSync(join(r.dir, "report.html"), "utf8")).toContain(w.map);
}, 30000);
test("successful retries distinguish transient alerts, generic alerts and persistent errors", async (t) => {
  let clear = true;
  const { browser, project } = await setup(
    t,
    () => `<div id="error" role="alert" hidden>Retry</div><script>
 async function load(){let r=await fetch('/data');if(!r.ok){document.querySelector('#error').hidden=false;return load()}document.body.dataset.ready='yes';if(${clear})setTimeout(()=>document.querySelector('#error').hidden=true,240)}load()</script>`,
  );
  const run = async (errorMarker) =>
    (
      await scan(browser, project, {
        path: "/",
        profiles: ["desktop"],
        api: "/data",
        ready: "[data-ready]",
        errorMarker,
      })
    ).rows.at(-1);
  expect(await run("#error")).toMatchObject({
    status: "pass",
    recovery: "transient-alert-cleared",
  });
  clear = false;
  expect(await run("#error")).toMatchObject({
    status: "review",
    recovery: "persistent-error",
  });
  expect(await run()).toMatchObject({
    status: "review",
    recovery: "persistent-alert",
  });
}, 30000);

test("desktop captures mask recycled assignees even in clean windows", async (t) => {
  const { browser, project } = await setup(
    t,
    () => `<style>body{margin:0}span{display:block;width:22px;height:22px;background:lime}</style>
 <main style="height:120px;overflow:auto"><div style="height:500px"><div id="item" data-index="0" style="position:sticky;top:0"><span data-assignee>AB</span><span class="name">AB</span></div></div></main>
 <script>const root=document.querySelector("main");root.onscroll=()=>{item.dataset.index=String(root.scrollTop);item.firstChild.textContent="CD"}</script>`,
  );
  const report = await scan(browser, project, {
    path: "/",
    profiles: ["desktop"],
    virtualized: true,
    screenshot: true,
    windowScreenshots: true,
    mask: [".name"],
  });
  const windows = report.rows[0].windowFiles;
  expect(windows.length).toBeGreaterThan(1);
  for (const w of windows) {
    const img = PNG.sync.read(readFileSync(join(report.dir, w.image)));
    for (const y of [10, 32]) {
      const offset = 4 * (y * img.width + 10);
      expect([...img.data.subarray(offset, offset + 3)]).toEqual([255, 0, 255]);
    }
  }
}, 30000);

test("empty and screen-reader-only alerts are not mistaken for errors", async (t) => {
  let late = false;
  const { browser, project } = await setup(
    t,
    () => `<style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}</style>
<div role="alert" class="sr"></div><div role="alert" style="width:80px;height:20px"></div>
<div class="sr"><p role="alert" id="inner">Announced</p></div><route-announcer></route-announcer>
<div id="shown" role="alert" style="height:20px"></div><main>Ready</main><script>
customElements.define('route-announcer',class extends HTMLElement{constructor(){super();this.attachShadow({mode:'open'}).innerHTML='<p role="alert" style="position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden">Alerts</p>'}});
let n=0;const load=()=>fetch('/data').then(r=>{if(!r.ok){n++;setTimeout(load,150)}else{inner.textContent='Loaded';if(${late})shown.textContent='Could not load'}});load()</script>`,
  );
  const run = async () =>
    (
      await scan(browser, project, {
        path: "/",
        ready: "main",
        api: "/data",
        profiles: ["desktop"],
      })
    ).rows.at(-1);
  const quiet = await run();
  expect(quiet).toMatchObject({ status: "pass", recovery: "recovered" });
  expect(quiet.network.baselineCount).toBe(0);
  expect(quiet.network.events.some((e) => e.error)).toBe(false);
  late = true;
  // The same markup still reports a visible message.
  expect((await run()).recovery).toBe("persistent-alert");
}, 60000);

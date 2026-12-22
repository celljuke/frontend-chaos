import { expect, test } from "vitest";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scan } from "../../dist/packages/reporter/src/scan.js";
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
import { execFileSync } from "node:child_process";
import {
  triage,
  explainScroll,
} from "../../dist/packages/reporter/src/triage.js";
test("summary groups reciprocal peers and repeated rows while separating unrelated components", () => {
  const a = "list > row(*) > button",
    b = "list > row(*) > span";
  const peer = {
    component: a,
    receiverPath: b,
    peer: true,
    name: "Status (button) · row 1",
    receiver: "Assignee",
    kind: "partially-covered",
    cause: "Overlap",
    confidence: "high",
    geometricCoverage: 20,
    sampledInterception: 10,
    fix: "Wrap tags",
  };
  const clipped = {
    name: "Menu",
    component: a,
    kind: "unreachable",
    cause: "Flex",
    visiblePercent: 0,
    fix: "Shrink",
  };
  const problems = [
    peer,
    {
      ...peer,
      component: b,
      receiverPath: a,
      name: "Assignee",
      receiver: "Status",
    },
    clipped,
    { ...clipped, component: "other > row(*) > button" },
  ];
  const { summary, defects } = triage(
    [320, 375].map((width) => ({
      width,
      name: "normal-" + width,
      status: "review",
      geometry: { problems },
      reproduction: {
        result: "intermittent",
        attempts: 2,
        controlMatches: [2, 2, 1, 1],
      },
    })),
    1,
  );
  expect(defects).toHaveLength(3);
  expect(defects[0]).toMatchObject({
    observations: 4,
    confirmed: 4,
    widths: [320, 375],
  });
  expect(summary).toMatchObject({ intermittent: 2, skipped: 1 });
  expect(summary.actions[0].confirmed).toBe(true);
});
test("semantic names stay private and explain nested scrolling", async (t) => {
  const { browser } = await setup(t, () => "");
  const page = await browser.newPage({
    viewport: { width: 1024, height: 800 },
  });
  await page.setContent(
    '<!doctype html><body style="width:1119px;margin:0"><main style="margin-left:919px;width:200px;overflow:auto"><div data-index="7" style="width:419px;position:relative;height:50px"><button style="position:absolute;right:0;width:32px;height:32px" aria-label="Customer private" data-testid="row-menu"><svg width=10 height=10 class=lucide-ellipsis></svg></button></div></main><div style="overflow:hidden;width:80px"><button style="margin-left:140px" aria-label="Set status Set stat">Customer private</button><div aria-haspopup="dialog" style="margin-left:140px;width:25px;height:25px"><span class="rounded-full overflow-hidden">AB</span></div><button id="row-status-trigger" style="margin-left:140px">New</button></div>',
  );
  const g = await page.evaluate(measureControls, true);
  expect(JSON.stringify(g)).not.toContain("Customer private");
  expect(g.problems.some((p) => p.name.includes("Set status"))).toBe(true);
  expect(g.problems.map((p) => p.name)).toEqual(
    expect.arrayContaining(["Avatar (control)", "Status (button)"]),
  );
  const menu = g.horizontalChecks.find((c) => c.name.includes("Menu"));
  expect(menu.probe.outcome).toBe("reachable");
  expect(explainScroll(menu)).toContain("main +219px");
  expect(explainScroll(menu)).toContain("page +95px");
  expect(
    await page.evaluate(() => [
      scrollX,
      document.querySelector("main").scrollLeft,
    ]),
  ).toEqual([0, 0]);
}, 30000);
test("an existing notice survives recovery while changed or explicit errors require review", async (t) => {
  let change = false;
  const { browser, project } = await setup(
    t,
    () => `<div id="msg" role="alert">private notice</div><script>
 async function load(){let r=await fetch('/data');if(!r.ok){if(${change})document.getElementById("msg").textContent="private other";return load()}document.body.dataset.ready='yes'}load()</script>`,
  );
  const run = (errorMarker) =>
    scan(browser, project, {
      path: "/",
      profiles: ["desktop"],
      api: "/data",
      ready: "[data-ready]",
      errorMarker,
    });
  const r = await run();
  expect(r.rows.at(-1)).toMatchObject({
    status: "pass",
    recovery: "unchanged-alert",
  });
  expect(
    JSON.parse(
      execFileSync(
        process.execPath,
        ["src/cli.js", "report", r.dir, "--summary"],
        { encoding: "utf8" },
      ),
    ),
  ).toEqual(r.summary);
  expect((await run("#msg")).rows.at(-1)).toMatchObject({
    status: "review",
    recovery: "existing-error",
  });
  change = true;
  const changed = await run();
  expect(changed.rows.at(-1)).toMatchObject({
    status: "review",
    recovery: "persistent-alert",
  });
  for (const file of ["report.json", "report.html"])
    expect(readFileSync(join(changed.dir, file), "utf8")).not.toMatch(
      /private (notice|other)/,
    );
}, 30000);
test("network outcomes survive automatic discovery, and priorities cover distinct causes", () => {
  const make = (name, cause) => ({
    name,
    kind: "click-intercepted",
    cause,
    fix: "Inspect",
    receiver: "Menu (button)",
    confidence: "high",
    centerIntercepted: true,
    geometricCoverage: 50,
    sampledInterception: 45,
    component: name,
  });
  const layout = {
    status: "confirmed",
    width: 1280,
    geometry: {
      problems: [
        make("Search", "Flex"),
        make("Search (input)", "Fixed height"),
        make("Edit", "Flex"),
        make("Save", "Grid"),
        make("Apply", "Sticky"),
      ],
    },
    reproduction: {
      attempts: 2,
      result: "reproduced",
      controlMatches: [2, 2, 2, 2, 2],
    },
    network: { retries: 0 },
    recovery: "unchanged-alert",
  };
  const { summary, defects } = triage([
    {
      name: "slow",
      status: "pass",
      network: { retries: 0 },
      recovery: "unchanged-alert",
    },
    {
      name: "retry-503",
      status: "pass",
      network: { retries: 1 },
      recovery: "unchanged-alert",
    },
    ...Array.from({ length: 44 }, (_, i) => ({
      ...layout,
      name: "normal-" + i,
    })),
  ]);
  expect(defects).toHaveLength(5);
  expect(summary.actions.map((a) => a.control)).toEqual([
    "Search",
    "Save",
    "Apply",
  ]);
  expect(summary.actions[0].title).toBe("Search blocked by Menu");
  expect(summary.network).toEqual([
    "slow · pass · unchanged-alert · 0 retries",
    "retry-503 · pass · unchanged-alert · 1 retry",
  ]);
  expect(
    triage([{ name: "retry-offline", status: "incomplete" }]).summary.network,
  ).toEqual(["retry-offline · incomplete"]);
});
test("centering removes temporary header interception but retains overlapping peers and restores scroll", async (t) => {
  const { browser } = await setup(t, () => "");
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><style>body{margin:0}main{height:240px;overflow:auto}header{position:sticky;top:0;height:48px;background:black;z-index:10}button{position:absolute;width:40px;height:30px;top:0}</style>
 <main><header></header><div style="height:400px"></div><div data-index="3" style="position:relative;height:500px">
 <button role="checkbox"></button><button style="left:100px"><svg data-icon="trash"></svg></button><button style="left:105px"><svg aria-label="More options"></svg></button></div></main>`);
  await page.locator("main").evaluate((e) => (e.scrollTop = 440));
  const g = await page.evaluate(measureControls, true);
  expect(g.suppressed["interception cleared after centering"]).toBeGreaterThan(
    0,
  );
  expect(
    g.observations.find((a) => a.name.startsWith("Select row")),
  ).toMatchObject({ scrolled: true, centerIntercepted: false });
  expect(g.problems).toHaveLength(1);
  expect(g.problems[0]).toMatchObject({
    name: "Delete (button) · row 3",
    receiver: "More options (button)",
    centerIntercepted: true,
    peer: true,
  });
  expect(await page.locator("main").evaluate((e) => e.scrollTop)).toBe(440);
  await page.locator("main").evaluate((e) => (e.scrollTop = 380));
  const collision = (await page.evaluate(measureControls)).problems[0];
  expect(collision).toMatchObject({
    peer: true,
    rect: { y: 68 },
    blocker: { y: 68 },
    scrolled: false,
  });
  expect(await page.locator("main").evaluate((e) => e.scrollTop)).toBe(380);
}, 30000);
test("icon clues map to safe words without copying hidden or user-specific text", async (t) => {
  const { browser } = await setup(t, () => "");
  const page = await browser.newPage();
  await page.setContent(
    '<button><svg class="lucide-panel-left"></svg></button><button><svg><use href="#icon-bell"></use></svg></button><button><span class="sr-only">Edit</span>Private Customer</button><button><svg data-icon="private-account"></svg></button>',
  );
  const g = await page.evaluate(measureControls, true);
  expect(g.observations.map((a) => a.name)).toEqual([
    "Toggle sidebar (button)",
    "Notifications (button)",
    "Edit (button)",
    "Action (button)",
  ]);
  expect(JSON.stringify(g)).not.toMatch(/private/i);
}, 30000);

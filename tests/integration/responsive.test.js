import { test, expect } from "vitest";
import { planScan, parseScenario } from "../../dist/packages/core/src/index.js";
import { scan } from "../../dist/packages/reporter/src/index.js";
import { inspect, stress } from "../../dist/packages/ui/src/index.js";
import {
  measureControls,
  mediaWidths,
} from "../../dist/packages/reporter/src/responsive.js";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";

test("explicit profiles stay narrow, default and explicit matrices cover intermediate widths", () => {
  const widths = [320, 640, 768, 820, 1024];
  const basic = planScan({ path: "/" });
  expect(basic.automatic).toBe(true);
  expect(basic.checks.map((c) => c.width)).toEqual(
    expect.arrayContaining(widths),
  );
  expect(planScan({ path: "/", profiles: ["desktop"] }).checks).toHaveLength(1);
  const full = planScan({ path: "/", widths });
  expect(full.checks).toHaveLength(20);
  expect(new Set(full.checks.map((c) => c.name)).size).toBe(20);
  for (const bad of [[640, 640], [], [0], [5000]])
    expect(() => planScan({ path: "/", widths: bad })).toThrow();
  const scenario = {
    path: "/",
    name: "budget",
    steps: [],
    expect: { selector: "body", maxIssues: 0 },
  };
  expect(parseScenario(scenario).expect.maxIssues).toBe(0);
  expect(() =>
    parseScenario({
      ...scenario,
      expect: { selector: "body", maxIssues: 10000 },
    }),
  ).toThrow();
});

test("visible proxy peers, word boundaries, actual clipping and scroll reachability", async (t) => {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 640, height: 800 } });
  await page.setContent(`<style>@media (min-width: 40rem) {p{color:red}} @media (width >= 711px){p{color:black}}</style>
 <form><button role="checkbox">Remember me</button><input type="checkbox" aria-hidden="true" tabindex="-1" style="opacity:0;pointer-events:none">
 <p>Need help signing in?</p></form>`);
  expect(await page.evaluate(mediaWidths)).toEqual([640, 711]);
  expect(await page.evaluate(inspect, "body")).toHaveLength(0);
  await page.locator("body").evaluate(stress, "expand");
  expect(await page.locator("p").textContent()).toBe(
    "Need help signing in? Need help signing",
  );
  await page.locator("button").evaluate((el) => (el.hidden = true));
  expect((await page.evaluate(inspect, "body")).map((i) => i.kind)).toContain(
    "invisible-control",
  );
  await page.setContent(
    '<form><button role="switch">Switch</button><input type="checkbox" style="opacity:0"></form>',
  );
  expect((await page.evaluate(inspect, "body")).map((i) => i.kind)).toContain(
    "invisible-control",
  );
  await page.setContent(
    '<div style="height:220px;overflow:hidden"><div style="height:850px"></div><button>Submit</button></div>',
  );
  expect((await page.evaluate(measureControls)).errors).toHaveLength(1);
  await page.locator("body>div").evaluate((el) => (el.style.overflow = "auto"));
  expect((await page.evaluate(measureControls)).errors).toHaveLength(0);
});

test("CSS discovery, comparison and unchanged generated Playwright test on broken and repaired form", async (t) => {
  let broken = true;
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(`<style>body{margin:0} @media (min-width:711px){main{width:50vw} aside{position:absolute;inset:0 0 0 50%;background:gray}}
 button{width:480px;${broken ? "" : "max-width:100%"}}</style><main><button>Submit</button></main><aside></aside>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.onTestFinished(() => server.close());
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const project = { origin: "http://127.0.0.1:" + server.address().port };
  const input = { path: "/", ready: "button", screenshot: true };
  const first = await scan(browser, project, input);
  expect(first.breakpoints).toContain(711);
  const at = first.rows.find((r) => r.width === 711);
  expect(at.geometry.errors.join()).toContain("covered");
  expect(first.rows.some((r) => r.width === 710)).toBe(true);
  const dir = mkdtempSync(".frontend-chaos/regression-");
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "geometry.spec.mjs");
  writeFileSync(file, readFileSync(join(first.dir, first.regression)));
  const run = (env = {}) =>
    promisify(execFile)(
      process.execPath,
      [
        "node_modules/@playwright/test/cli.js",
        "test",
        "geometry.spec.mjs",
        "--config",
        dir,
        "--workers=1",
        "--reporter=line",
        "--grep",
        "normal-711",
        "--output",
        join(dir, "out"),
      ],
      { env: { ...process.env, ...env, NO_COLOR: "1" } },
    );
  const failure = await run().catch((e) => e);
  expect(failure.code, failure.stdout + failure.stderr).toBe(1);
  expect(failure.stdout).toContain("covered");
  const portable = readFileSync(join(first.dir, first.standalone));
  writeFileSync(file, portable);
  const ci = { BASE_URL: project.origin };
  const red = await run(ci).catch((e) => e);
  expect(red.stdout).toContain("covered");
  broken = false;
  const second = await scan(browser, project, input, first.dir);
  expect(second.status, JSON.stringify(second.rows.map((r) => r.detail))).toBe(
    "pass",
  );
  expect(second.rows.find((r) => r.width === 711).comparison).toContain(
    "geometry 1 → 0",
  );
  expect((await run()).stdout).toContain("1 passed");
  expect((await run(ci)).stdout).toContain("1 passed");
  writeFileSync(file, readFileSync(join(first.dir, first.regression)));
  expect((await run()).stdout).toContain("1 passed");
  const html = readFileSync(join(second.dir, "report.html"), "utf8");
  expect(html).toContain("Viewport review");
  expect(html).toContain("Previous run");
  expect(html).toContain("geometry.spec.mjs.txt");
}, 90000);

test("all 20 checks run with their original widths and profiles", async (t) => {
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<button>Go</button>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.onTestFinished(() => server.close());
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const widths = [320, 640, 768, 820, 1024];
  const result = await scan(
    browser,
    { origin: "http://127.0.0.1:" + server.address().port },
    { path: "/", ready: "button", widths },
  );
  expect(result.status).toBe("pass");
  expect(result.rows).toHaveLength(20);
  for (const width of widths)
    expect(
      result.rows.filter((r) => r.width === width).map((r) => r.mode),
    ).toEqual([undefined, "expand", "rtl", "zoom"]);
  expect(result.rows.every((r) => !r.image)).toBe(true);
}, 60000);

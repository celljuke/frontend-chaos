import { test, expect } from "vitest";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { join } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { scan, groupControls } from "../../dist/packages/reporter/src/scan.js";
import { measureControls } from "../../dist/packages/playwright/src/index.js";
import { planScan } from "../../dist/packages/core/src/index.js";

async function setup(t) {
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(
      '<style>@media(max-width:600px){.wide{display:none}}@media(min-width:601px){.small{display:none}}</style><main><button class="wide">Save</button><button class="small">Save</button><div hidden class="secret">private</div></main>',
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.onTestFinished(() => server.close());
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  return {
    browser,
    project: { origin: "http://127.0.0.1:" + server.address().port },
  };
}
const matrix = {
  path: "/",
  profiles: ["desktop"],
  widths: [320, 375, 500, 768, 1280],
  timeoutMs: 800,
};
test("visible matches work across breakpoints and checkpoints stay private", async (t) => {
  const { browser, project } = await setup(t);
  const updates = [];
  const r = await scan(
    browser,
    project,
    { ...matrix, ready: "button" },
    undefined,
    (e) => {
      if (e.attempt === 1) {
        const file = readFileSync(join(e.dir, "partial.json"), "utf8");
        expect(JSON.parse(file).rows.length).toBe(e.completed);
        expect(file).not.toContain("private");
        updates.push(e.completed);
      }
    },
  );
  expect(updates).toEqual([0, 1, 2, 3, 4]);
  expect(r.status).toBe("pass");
  expect(existsSync(join(r.dir, "partial.json"))).toBe(false);
  expect(readFileSync(join(r.dir, r.standalone), "utf8")).toMatch(
    /filter\(\{\s*visible:\s*true/,
  );
}, 30000);
test("stops on consecutive hidden markers, reports missing markers and respects override", async (t) => {
  const { browser, project } = await setup(t);
  const run = (ready, opts = {}) =>
    scan(browser, project, { ...matrix, timeoutMs: 400, ready, ...opts });
  const stopped = await run(".wide");
  expect(stopped.stopped.skipped).toBe(2);
  expect(stopped.status).toBe("incomplete");
  expect(stopped.rows[0].readiness).toMatchObject({
    reason: "hidden",
    matches: 1,
  });
  expect(readFileSync(join(stopped.dir, "report.html"), "utf8")).toContain(
    "2 planned checks skipped",
  );
  const all = await run(".wide", { readyFailureLimit: 0 });
  expect(all.rows).toHaveLength(5);
  expect(all.rows[4].status).toBe("pass");
  const missing = await run(".missing", { readyFailureLimit: 1 });
  expect(missing.rows[0].readiness.reason).toBe("missing");
  const reset = await run(".wide", {
    readyFailureLimit: 2,
    widths: [320, 768, 375],
  });
  expect(reset.rows).toHaveLength(3);
}, 30000);
test("focus-only navigation and decorative icons do not hide actionable collisions", async (t) => {
  const { browser } = await setup(t);
  const page = await browser.newPage();
  await page.setContent(
    '<nav style="position:absolute;width:1px;height:1px;clip:rect(0,0,0,0);overflow:hidden"><a href="#main">Skip</a></nav><main id="main"><input style="width:200px;height:32px"><svg style="position:absolute;top:18px;left:15px;width:12px;height:12px"></svg></main>',
  );
  const result = await page.evaluate(measureControls);
  expect(result.suppressed["focus-only candidate"]).toBe(1);
  expect(result.suppressed["decorative input edge candidate"]).toBe(1);
  await page.locator("svg").evaluate((el) => el.setAttribute("role", "button"));
  expect(
    (await page.evaluate(measureControls)).problems.some(
      (p) => p.kind === "partially-covered",
    ),
  ).toBe(true);
});
test("patterns preserve different targets, widths and intermittent counts", () => {
  const rows = [320, 375].map((width) => ({
    width,
    name: "normal-" + width,
    geometry: {
      problems: [
        { id: "a", kind: "unreachable" },
        { id: "b", kind: "unreachable" },
      ],
    },
    reproduction: {
      attempts: 2,
      controlMatches: width === 320 ? [1, 2] : [2, 2],
      result: width === 320 ? "intermittent" : "reproduced",
    },
  }));
  expect(groupControls(rows)).toHaveLength(2);
  expect(groupControls(rows)[1]).toMatchObject({
    reproduced: 2,
    intermittent: 0,
  });
  expect(groupControls(rows)[0]).toMatchObject({
    widths: [320, 375],
    intermittent: 1,
  });
  expect(() => planScan({ ...matrix, readyFailureLimit: -1 })).toThrow();
});
test("an interrupted scan stays readable via the CLI without a false success", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const { browser, project } = await setup(t);
  let dir;
  await expect(
    scan(browser, project, { ...matrix, ready: "button" }, undefined, (e) => {
      dir = e.dir;
      if (e.completed === 1) throw Error("simulate interruption");
    }),
  ).rejects.toThrow("simulate interruption");
  expect(existsSync(join(dir, "report.json"))).toBe(false);
  expect(
    JSON.parse(readFileSync(join(dir, "check-normal-320.json"), "utf8")).status,
  ).toBe("pass");
  const cli = spawnSync(
    process.execPath,
    ["src/cli.js", "report", dir, "--json"],
    { encoding: "utf8" },
  );
  expect(cli.status).toBe(2);
  expect(JSON.parse(cli.stdout)).toMatchObject({
    status: "incomplete",
    completed: 1,
    check: "normal-375",
  });
}, 15000);

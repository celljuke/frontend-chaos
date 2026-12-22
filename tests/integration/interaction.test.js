import { test, expect } from "vitest";
import { chromium, firefox, webkit } from "playwright";
import {
  measureControls,
  fixture,
} from "../../dist/packages/playwright/src/index.js";
import { planScan } from "../../dist/packages/core/src/index.js";
import { scan } from "../../dist/packages/reporter/src/scan.js";
import { readyAssets } from "../../dist/packages/reporter/src/probes.js";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("bounded fixtures and profiles", () => {
  const opts = {
    count: 2,
    fields: { id: "id", tags: "many-tags", name: "long-name" },
  };
  expect(fixture(opts)).toEqual(fixture(opts));
  expect(fixture(opts)[0].tags).toHaveLength(12);
  expect(() => fixture({ ...opts, count: 501 })).toThrow();
  expect(planScan({ path: "/", depth: "quick" }).checks).toHaveLength(2);
  expect(planScan({ path: "/", depth: "deep" }).automatic).toBe(true);
  expect(() => planScan({ path: "/", repeat: 8 })).toThrow();
});
for (const engine of process.env.FC_ALL_BROWSERS
  ? [chromium, firefox, webkit]
  : [chromium]) {
  test(
    engine.name() + " measures hits, labels, clipping and restores scroll",
    async (t) => {
      const browser = await engine.launch();
      t.onTestFinished(() => browser.close());
      const page = await browser.newPage({
        viewport: { width: 375, height: 800 },
      });
      await page.setContent(
        '<button style="position:absolute;top:10px;left:10px;width:100px;height:30px">Change status</button><button style="position:absolute;top:10px;left:50px;width:60px;height:30px">More actions</button>',
      );
      const hit = (await page.evaluate(measureControls)).problems[0];
      expect(hit).toMatchObject({
        kind: "click-intercepted",
        centerIntercepted: true,
        geometricCoverage: 60,
      });
      expect(hit.receiver).toContain("More actions");
      await page
        .locator("button")
        .first()
        .evaluate((el) => el.setAttribute("role", "switch"));
      expect((await page.evaluate(measureControls)).ids).not.toContain(hit.id);
      await page.setContent(
        '<div style="width:100px;overflow:hidden"><button style="margin-left:150px">private-name</button></div>',
      );
      const clipped = await page.evaluate(measureControls);
      expect(clipped.problems[0].kind).toBe("unreachable");
      expect(JSON.stringify(clipped)).not.toContain("private-name");
      await page.locator("div").evaluate((e) => (e.style.overflow = "auto"));
      expect((await page.evaluate(measureControls)).errors).toEqual([]);
      expect(await page.locator("div").evaluate((e) => e.scrollLeft)).toBe(0);
      await page.setContent(
        '<button><span>Submit</span></button><input type=hidden><button disabled>Submit</button><img width=24 height=24 src="data:image/png;base64,AA==">',
      );
      expect((await page.evaluate(measureControls)).errors).toEqual([]);
      expect((await page.evaluate(readyAssets)).failed).toBe(1);
    },
    30000,
  );
}
test("reproduces covered controls and detects a missing target during comparison", async (t) => {
  let removed = false;
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(
      "<main><button>Submit</button>" +
        (removed
          ? ""
          : '<button style="position:absolute;inset:0;width:120px;height:60px">Menu</button>') +
        "</main>",
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.onTestFinished(() => server.close());
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const project = { origin: "http://127.0.0.1:" + server.address().port };
  const input = { path: "/", profiles: ["desktop"], screenshot: true };
  const report = await scan(browser, project, input);
  expect(report.rows[0].reproduction?.matches).toBe(2);
  expect(report.rows[0].crops.length).toBeGreaterThan(0);
  expect(
    readFileSync(join(report.dir, report.standalone), "utf8"),
  ).not.toContain(project.origin);
  removed = true;
  const after = await scan(browser, project, input, report.dir);
  expect(after.rows[0].changes.missing.length).toBe(1);
  expect(after.status).toBe("review");
  expect(after.rows[0].pair).toBeTruthy();
  const [pair] = after.rows[0].pairedCrops;
  expect(readFileSync(join(after.dir, pair)).readUInt32BE(16)).toBeGreaterThan(
    256,
  );
  expect(readFileSync(join(after.dir, "report.html"), "utf8")).toContain(pair);
}, 30000);

test("typed standalone export compiles with strict Playwright types", async (t) => {
  const { geometrySpec } =
    await import("../../dist/packages/reporter/src/responsive.js");
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const dir = mkdtempSync("typed-export-");
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const source = geometrySpec(
    [
      {
        name: "test",
        width: 1280,
        geometry: { counts: { button: 1 }, ids: ["a"], problems: [] },
      },
    ],
    { path: "/", auth: true },
    "https://private.example",
    true,
    true,
    true,
  );
  expect(source).not.toContain("private.example");
  expect(source).not.toContain("frontend-chaos/project");
  const path = join(dir, "generated.spec.ts");
  writeFileSync(path, source);
  execFileSync("node_modules/.bin/tsc", [
    "--ignoreConfig",
    "--noEmit",
    "--module",
    "nodenext",
    "--types",
    "node",
    "--strict",
    "--target",
    "es2022",
    "--skipLibCheck",
    path,
  ]);
}, 30000);

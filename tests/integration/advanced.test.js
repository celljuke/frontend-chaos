import { describe, beforeAll, afterAll, test } from "vitest";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { findings } from "../../dist/packages/reporter/src/visual.js";
import { serve } from "../../dist/apps/playground/server.js";
import {
  runScenario,
  parseScenario,
  decisions,
  inspect,
  summarize,
} from "../../dist/packages/playwright/src/index.js";
import {
  load,
  pageFor,
  execute,
  replayData,
  compare,
  spec,
} from "../../dist/packages/reporter/src/index.js";
import { existsSync, readFileSync } from "node:fs";
const input = () => load("skills/frontend-chaos/scenarios/pending.json");
test("seeded failures and jitter are reproducible", () => {
  const plan = input();
  const rule = {
    ...plan.requests[0],
    jitterMs: 500,
    delayMs: 2,
    failureRate: 1,
  };
  assert.deepEqual(decisions(42, [rule]), decisions(42, [rule]));
  assert.equal(decisions(42, [rule])[0].fail, true);
  assert.throws(() =>
    parseScenario({
      ...plan,
      requests: [{ ...rule, method: "POST", response: { kind: "pass" } }],
    }),
  );
});
describe("resilience controls", () => {
  let server, browser;
  beforeAll(async () => {
    server = await serve();
    browser = await chromium.launch();
  });
  afterAll(async () => {
    server?.close();
    await browser?.close();
  });
  const run = async (plan) => {
    const page = await pageFor(browser, server.origin);
    try {
      return await runScenario(page, server.origin, plan);
    } finally {
      await page.close();
    }
  };
  test("repeated GET in reverse order, count and delay", async () => {
    const p = input();
    p.requests.push({ ...p.requests[0], id: "second", delayMs: 10 });
    p.steps.splice(
      2,
      0,
      { op: "fill", selector: "#query", value: "Paris" },
      { op: "hold", id: "second" },
      { op: "release", id: "second" },
    );
    p.expect = { url: "/search?q=Paris", count: 2 };
    const result = await run(p);
    assert.equal(result.status, "pass", JSON.stringify(result));
  });
  test("layout stress finds clipped text", async () => {
    const r = await run({
      name: "layout",
      path: "/fixture",
      steps: [
        { op: "viewport", width: 340, height: 650 },
        { op: "stress", selector: "#label", profile: "names" },
      ],
      expect: { selector: "body", maxIssues: 0 },
    });
    assert.equal(r.status, "fail", JSON.stringify(r));
    assert.ok(r.issues.length);
  });
  test("native text scrolling is valid, outer overflow and label clipping still count", async () => {
    const page = await pageFor(browser, server.origin);
    try {
      await page.setContent(
        '<main style="width:120px"><input type="search" style="width:100px"><div id="label" style="width:80px;overflow:hidden">' +
          "W".repeat(50) +
          "</div></main>",
      );
      await page.fill("input", "x".repeat(100));
      const issues = await page.locator("body").evaluate(inspect);
      assert.deepEqual(
        issues.map((i) => i.target),
        ["#label"],
      );
      assert.equal(issues[0].severity, "error");
      await page.locator("input").evaluate((el) => {
        el.style.width = "2000px";
      });
      assert.ok((await page.locator("input").boundingBox()).width >= 2000);
      const wide = await page.locator("body").evaluate(inspect);
      const result = summarize(wide);
      assert.ok(
        wide.some((i) => i.target === "input" && i.kind === "outside-viewport"),
      );
      assert.ok(result.warnings > 0 && result.errors > 0);
      assert.ok(result.groups.length < wide.length);
      assert.ok(result.groups.every((g) => g.hint));
    } finally {
      await page.close();
    }
  });
  test("distinguishes responsive alternatives from rendered invisible controls", async () => {
    const page = await pageFor(browser, server.origin);
    try {
      await page.setContent(`<style>@media(max-width:500px){.desktop{display:none}}</style>
        <input type="hidden"><div hidden><button>Hidden</button></div>
        <div class="desktop"><a href="/">Desktop</a></div>
        <button id="zero" style="width:0;height:0;padding:0;border:0"></button>
        <button id="transparent" style="opacity:0">Save</button>
        <button id="invisible" style="visibility:hidden">Cancel</button>`);
      await page.setViewportSize({ width: 375, height: 800 });
      const issues = await page.locator("body").evaluate(inspect);
      assert.deepEqual(
        issues
          .filter((i) => i.kind === "invisible-control")
          .map((i) => i.target),
        ["#zero", "#transparent", "#invisible"],
      );
    } finally {
      await page.close();
    }
  });
  test("only exempts reachable overflow inside a visible horizontal scroller", async () => {
    const page = await pageFor(browser, server.origin);
    try {
      await page.setViewportSize({ width: 375, height: 800 });
      await page.setContent(`<style>section{width:250px;overflow-x:auto}article{width:900px;height:20px}</style>
       <section><article id="wide"></article><button id="fixed" style="position:fixed;left:600px">Fixed</button></section>
       <section dir="rtl"><article id="rtl"></article></section>
       <section style="overflow:hidden" id="clip"><article id="lost"></article></section>
       <section style="width:500px" id="oversize"><article id="child"></article></section>
       <section><article id="shifted" style="margin-left:-500px"></article></section>
       <article id="page-wide"></article>`);
      for (const scroll of [0, 400]) {
        await page.evaluate((x) => {
          for (const el of document.querySelectorAll("section"))
            el.scrollLeft = el.dir === "rtl" ? -x : x;
        }, scroll);
        const issues = await page.locator("body").evaluate(inspect);
        const outside = issues
          .filter((i) => i.kind === "outside-viewport")
          .map((i) => i.target);
        const reasons = new Map(
          issues
            .filter((i) => i.kind === "outside-viewport")
            .map((i) => [i.target, i.viewportReason]),
        );
        assert.equal(reasons.get("#fixed"), "positioned");
        assert.equal(reasons.get("#lost"), "clipping-ancestor");
        assert.equal(reasons.get("#child"), "offscreen-scroller");
        assert.equal(reasons.get("#shifted"), "beyond-scroll-range");
        assert.equal(reasons.get("#page-wide"), "no-scroller");
        for (const id of ["#wide", "#rtl"])
          assert.ok(!outside.includes(id), id);
        for (const id of [
          "#fixed",
          "#lost",
          "#oversize",
          "#child",
          "#shifted",
          "#page-wide",
        ])
          assert.ok(outside.includes(id), id);
        assert.ok(
          issues.some((i) => i.kind === "clipped" && i.target === "#clip"),
        );
      }
    } finally {
      await page.close();
    }
  });
  test("off-screen descendants share a group and retain their individual warnings", async () => {
    const page = await pageFor(browser, server.origin);
    try {
      await page.setContent(
        '<div style="position:fixed;left:2000px;width:180px"><div>One</div><div>Two</div></div>',
      );
      const issues = await page.locator("body").evaluate(inspect);
      const report = summarize(issues);
      assert.equal(report.warnings, 3);
      assert.deepEqual(report.viewport, {
        count: 3,
        groups: 1,
        reasons: { positioned: 3 },
      });
      assert.match(findings(report), /3 off-screen measurements in 1 groups?/);
      assert.equal(summarize([]).viewport, undefined);
    } finally {
      await page.close();
    }
  });
  test("warning threshold is opt-in and leaves evidence intact", async () => {
    const scenario = {
      name: "warning",
      path: "/fixture",
      expect: { selector: "#offscreen", maxIssues: 0 },
    };
    const strict = await run(scenario);
    assert.equal(strict.status, "fail");
    const relaxed = await run({
      ...scenario,
      expect: { ...scenario.expect, minSeverity: "error" },
    });
    assert.equal(relaxed.status, "pass");
    assert.equal(relaxed.warnings, 1);
    assert.equal(relaxed.actual, 0);
  });
  for (const [name, width, height] of [
    ["mobile-long-result", 375, 800],
    ["desktop-long-result", 1280, 800],
    ["mobile-long-names", 340, 650],
    ["desktop-names", 1280, 800],
  ]) {
    test(name + " retains the single-line search field", async () => {
      const city = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch";
      const names = name.endsWith("names");
      const plan = {
        name,
        path: "/",
        requests: names
          ? []
          : [
              {
                id: "long",
                url: "/search?q=" + city,
                response: { kind: "json", body: { result: city } },
              },
            ],
        steps: [
          { op: "viewport", width, height },
          ...(names
            ? [{ op: "stress", selector: "body", profile: "names" }]
            : [
                { op: "fill", selector: "#query", value: city },
                { op: "hold", id: "long" },
                { op: "release", id: "long" },
                { op: "wait", selector: "#status", text: "Settled" },
              ]),
        ],
        expect: { selector: "body", maxIssues: 0 },
      };
      const page = await pageFor(browser, server.origin);
      try {
        const r = await runScenario(page, server.origin, plan);
        assert.equal(r.status, "pass", JSON.stringify(r));
        assert.equal(await page.locator("input#query").count(), 1);
        if (!names)
          assert.equal(await page.locator("#fixed").innerText(), city);
      } finally {
        await page.close();
      }
    });
  }
  test("compare embeds masked evidence and rejects changed assertions", async () => {
    const plan = { ...input(), mask: ["#query"] };
    const left = await execute(browser, server.origin, plan, {
      screenshot: true,
    });
    const right = await execute(browser, server.origin, plan, {
      screenshot: true,
    });
    const file = compare(left.dir, right.dir).file;
    const html = readFileSync(file, "utf8");
    assert.equal(html.match(/data:image\/png;base64/g)?.length, 2);
    const other = await execute(browser, server.origin, {
      ...plan,
      expect: { selector: "#fixed", text: "wrong" },
    });
    assert.throws(() => compare(left.dir, other.dir), /identical/);
    assert.match(
      spec({ ...plan, expect: { selector: "body", maxIssues: 0 } }, true),
      /executePlan/,
    );
  });
  test("live GET and trace, masks guard", async () => {
    const p = input();
    p.requests[0].response = { kind: "pass" };
    const report = await execute(browser, server.origin, p, { trace: true });
    assert.equal(report.status, "pass", JSON.stringify(report));
    assert.ok(existsSync(report.dir + "/trace.zip"));
    assert.deepEqual(replayData(report.dir).scenario, p);
    await assert.rejects(
      execute(
        browser,
        server.origin,
        { ...p, mask: ["input"] },
        { trace: true },
      ),
    );
  });
  test("POST is mocked and retry after 503 passes", async () => {
    const post = (id) => ({
      id,
      url: "/save",
      method: "POST",
      response: { kind: "json", status: id === "first" ? 503 : 200, body: {} },
    });
    const r = await run({
      name: "retry",
      path: "/fixture",
      requests: [post("first"), post("retry")],
      steps: [
        { op: "click", selector: "#retry" },
        ...["first", "retry"].flatMap((id) => [
          { op: "hold", id },
          { op: "release", id },
        ]),
        { op: "wait", selector: "#out", text: "saved" },
      ],
      expect: { url: "/save", method: "POST", count: 2 },
    });
    assert.equal(r.status, "pass", JSON.stringify(r));
  });
  test("detect explicit cancellation", async () => {
    const r = await run({
      name: "cancel",
      path: "/fixture",
      requests: [
        {
          id: "one",
          url: "/old",
          response: { kind: "abort", error: "failed" },
        },
      ],
      steps: [
        { op: "click", selector: "#start" },
        { op: "hold", id: "one" },
        { op: "click", selector: "#stop" },
        { op: "cancelled", id: "one" },
      ],
      expect: { selector: "#out", text: "cancelled" },
    });
    assert.equal(r.status, "pass", JSON.stringify(r));
  });
});
test("synthetic streams, sockets and file input", async (t) => {
  const server = await serve();
  t.onTestFinished(server.close);
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  for (const [key, extra, action, value] of [
    [
      "socket",
      { sockets: [{ url: "/events", messages: ["a", "a"], interrupt: true }] },
      { op: "click", selector: "#ws" },
      "aa [closed]",
    ],
    [
      "stream",
      {
        streams: [{ url: "/chat", messages: ["hello", "!"], interrupt: true }],
      },
      { op: "click", selector: "#chat" },
      "hello! [interrupted]",
    ],
    [
      "file",
      {},
      { op: "upload", selector: "#file", name: "notes.txt", bytes: 1024 },
      "1024",
    ],
  ]) {
    const page = await pageFor(browser, server.origin);
    const result = await runScenario(page, server.origin, {
      name: key,
      path: "/fixture",
      ...extra,
      steps: [action, { op: "wait", selector: "#out", text: value }],
      expect: { selector: "#out", text: value },
    });
    await page.close();
    assert.equal(result.status, "pass", JSON.stringify(result));
  }
});

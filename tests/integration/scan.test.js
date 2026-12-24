import { test, expect } from "vitest";
import { chromium } from "playwright";
import { createServer } from "node:http";
import {
  existsSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  scan,
  readableScan,
  createLoginPage,
  verifyProject,
  detectNext,
} from "../../dist/packages/reporter/src/index.js";
import { planScan } from "../../dist/packages/core/src/index.js";
import { matchRead } from "../../dist/packages/reporter/src/recovery.js";
import {
  storeSession,
  logout,
  verifyLogin,
  checkAnonymous,
  loginCheck,
} from "../../dist/packages/cli/src/login.js";

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "fc-scan-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args) =>
    spawnSync(process.execPath, [resolve("src/cli.js"), ...args], {
      cwd,
      encoding: "utf8",
    });
  return { cwd, run };
}
test("plans are strict, CLI can replay an agent plan without a browser", (t) => {
  const { cwd, run } = fixture(t);
  const plan = run(
    "scan",
    "/inbox",
    "--plan",
    "--ready=main",
    "--auth",
    "--trpc=case.list",
  );
  expect(plan.status, plan.stderr).toBe(0);
  writeFileSync(join(cwd, "plan.json"), plan.stdout);
  expect(run("scan", "--from=plan.json", "--plan").stdout).toBe(plan.stdout);
  expect(run("scan", "/inbox", "--auth", "--plan").status).toBe(2);
  expect(run("scan", "//example.org", "--plan").status).toBe(2);
  expect(run("scan", "/", "--unknown").status).toBe(2);
  expect(run("scan", "/cases", "--auth", "--ready=main").stderr).toContain(
    "frontend-chaos login",
  );
  expect(() =>
    planScan({
      path: "/",
      profiles: ["rtl"],
      ready: "main",
      expect: "#indicator",
      text: "x",
    }),
  ).toThrow(/desktop/);
  expect(run("login").stderr).toContain("interactive terminal");
  expect(() =>
    planScan({ path: "/", api: "/todos", graphql: "Todos" }),
  ).toThrow();
  expect(() =>
    planScan({ path: "/", ready: "main", expect: "main", text: "ready" }),
  ).toThrow();
  expect(
    detectNext({ origin: "http://localhost", nextDebug: false }).nextDebug,
  ).toBe(false);
});
test("exact operation matching handles changed batch positions and inputs", () => {
  const origin = "http://localhost:3000";
  const read = (path, opts) => matchRead(new URL(path, origin), origin, opts);
  const input = { trpc: "case.list" };
  const original = read(
    '/api/trpc/users,case.list?batch=1&input={"1":{"x":2}}',
    input,
  );
  expect(original.index).toBe(1);
  expect(
    read('/api/trpc/case.list?batch=1&input={"0":{"x":2}}', input).key,
  ).toBe(original.key);
  expect(
    read('/api/trpc/case.list?batch=1&input={"0":{"x":3}}', input).key,
  ).not.toBe(original.key);
  expect(read("/api/trpc/case.listAll", input)).toBeUndefined();
  expect(read("/api/trpc/case.list,case.list", input)).toBeUndefined();
  expect(read("https://other.test/api/trpc/case.list", input)).toBeUndefined();
  expect(
    read("/graphql?operationName=Others", { graphql: "Cases" }),
  ).toBeUndefined();
  expect(
    read("/graphql?operationName=Cases", { graphql: "Cases" }),
  ).toBeDefined();
});
async function app(t) {
  const server = createServer((req, res) => {
    if (req.url === "/expired") {
      res.writeHead(302, { location: "/sign-in?token=sensitive" });
      res.end();
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "/" });
      res.end();
      return;
    }
    if (req.url === "/signin" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        if (body === "login")
          res.setHeader("set-cookie", "session=synthetic; HttpOnly; Path=/");
        res.end("ok");
      });
      return;
    }
    if (req.url === "/private" && req.headers.cookie !== "session=synthetic") {
      res.writeHead(401);
      res.end();
      return;
    }
    if (
      req.url.startsWith("/api/trpc") ||
      req.url.startsWith("/graphql") ||
      req.url === "/data"
    ) {
      res.setHeader("content-type", "application/json");
      res.end(
        req.url.startsWith("/api/trpc")
          ? '[{"result":{"data":{"items":[]}}}]'
          : '{"data":{"items":[]}}',
      );
      return;
    }
    const target =
      req.url === "/trpc"
        ? "/api/trpc/case.list?batch=1"
        : req.url === "/gql"
          ? "/graphql?operationName=Cases"
          : "/data";
    res.setHeader("content-type", "text/html");
    res.end(`<main><p id="status">ready</p><span id="value">private-text</span><div style="width:10px;white-space:nowrap;overflow:hidden">a very long label</div></main>
 <script>async function load(){let r=await fetch("${target}");if(r.status===503)r=await fetch("${target}");if(r.ok)document.querySelector('main').classList.add('loaded')}load()</script>`);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => server.close());
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  return { browser, origin: "http://127.0.0.1:" + server.address().port };
}
test("separates visual review, confirmed mismatches and incomplete navigation", async (t) => {
  const { browser, origin } = await app(t);
  const run = (opts) =>
    scan(
      browser,
      { origin },
      { path: "/", ready: ".loaded", profiles: ["desktop"], ...opts },
    );
  const review = await run({
    profiles: ["desktop", "expand"],
    screenshot: true,
    mask: ["#value"],
  });
  expect(review.status).toBe("review");
  expect(review.rows[0].examples[0].selector).toContain("body >");
  expect(JSON.stringify(review)).not.toContain("private-text");
  expect(review.rows[0].counts.clipped).toBeGreaterThan(0);
  expect(readableScan(review)).toContain("Local report");
  for (const file of [
    "report.html",
    "report.json",
    "expand-before.png",
    "expand.png",
  ])
    expect(existsSync(join(review.dir, file))).toBe(true);
  const confirmed = await run({ expect: "#value", text: "expected" });
  expect(confirmed.status).toBe("confirmed");
  expect(JSON.stringify(confirmed)).not.toContain("private-text");
  expect((await run({ path: "/redirect" })).rows[0].detail).toContain(
    "Redirect",
  );
  expect((await run({ ready: ".missing", timeoutMs: 500 })).status).toBe(
    "incomplete",
  );
  expect((await run({ api: "/never", timeoutMs: 700 })).status).toBe(
    "incomplete",
  );
});
test("REST, tRPC and GraphQL inject and observe real GET retries", async (t) => {
  const { browser, origin } = await app(t);
  const delayed = await scan(
    browser,
    { origin },
    {
      path: "/",
      api: "/data",
      slowMs: 100,
      profiles: ["desktop"],
      ready: ".loaded",
      timeoutMs: 5000,
    },
  );
  expect(delayed.rows.map((r) => r.name)).toEqual([
    "desktop",
    "slow",
    "fails-503",
    "retry-503",
  ]);
  expect(delayed.rows[1].status).toBe("pass");
  for (const options of [
    { path: "/", api: "/data" },
    { path: "/trpc", trpc: "case.list" },
    { path: "/gql", graphql: "Cases" },
  ]) {
    const result = await scan(
      browser,
      { origin },
      { ...options, profiles: ["mobile"], ready: ".loaded", timeoutMs: 3500 },
    );
    expect(result.rows.at(-1), JSON.stringify(result)).toMatchObject({
      status: "pass",
      injected: true,
    });
  }
}, 90000);
test("login permits POST only during sign-in, scopes and removes session", async (t) => {
  const { browser, origin } = await app(t);
  const { cwd } = fixture(t);
  const page = await createLoginPage(browser, { origin });
  await page.goto(origin + "/");
  await page.evaluate(() =>
    fetch("/signin", { method: "POST", body: "login" }).then((r) => r.text()),
  );
  const old = process.cwd();
  try {
    process.chdir(cwd);
    await storeSession(page.context(), origin, false);
    const storageState = ".frontend-chaos/session/state.json";
    expect(statSync(storageState).mode & 0o077).toBe(0);
    await expect(storeSession(page.context(), origin, false)).rejects.toThrow(
      /replace/,
    );
    await expect(
      verifyProject({ origin: "http://127.0.0.1:1234", storageState }),
    ).rejects.toThrow(/another origin/);
    const report = await scan(
      browser,
      { origin },
      { path: "/private", auth: true, ready: ".loaded", profiles: ["desktop"] },
    );
    expect(report.status).toBe("review");
    expect(readFileSync(join(report.dir, "report.html"), "utf8")).not.toContain(
      "synthetic",
    );
    logout();
    expect(existsSync(storageState)).toBe(false);
  } finally {
    process.chdir(old);
  }
});

test("highlights new clipping, masks private text and compares a repaired page", async (t) => {
  let repaired = false;
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(
      `<main><header><button id="private-id" style="font:16px monospace;white-space:nowrap;overflow:hidden;width:${repaired ? 30 : 13}ch;padding:0;border:0">abcdefghij</button></header><div style="position:fixed;left:-200px;width:50px;">private-text</div></main>`,
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => server.close());
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const project = { origin: "http://127.0.0.1:" + server.address().port };
  const input = {
    path: "/",
    ready: "main",
    profiles: ["desktop", "expand"],
    screenshot: true,
    mask: ["button"],
  };
  const before = await scan(browser, project, input);
  const row = before.rows[1];
  expect(row.newClips).toBe(1);
  expect(row.findings[0]).toMatchObject({
    confidence: "high",
    kind: "clipped",
    area: "main › header › button",
    fresh: true,
  });
  expect(row.findings.some((f) => f.confidence === "low")).toBe(true);
  expect(readableScan(before)).toContain("main › header › button");
  const html = readFileSync(join(before.dir, "report.html"), "utf8");
  expect(html).toContain('class="box"');
  expect(html + JSON.stringify(before)).not.toMatch(
    /private-text|private-id|abcdefghij/,
  );
  const page = await browser.newPage();
  await page.goto(new URL("file://" + resolve(before.dir, "report.html")).href);
  const mark = page.locator(".box").first();
  expect(await mark.isVisible()).toBe(true);
  expect(
    await page
      .locator("img")
      .first()
      .evaluate((i) => i.naturalWidth),
  ).toBe(1280);
  repaired = true;
  const after = await scan(browser, project, input, before.dir);
  expect(after.rows[1].newClips).toBe(0);
  expect(after.rows[1].comparison).toContain("1 no longer measured");
  expect(after.rows[1].priorImage).toContain("/expand.png");
  await expect(
    scan(browser, project, { ...input, path: "/other" }, before.dir),
  ).rejects.toThrow(/same origin/);
});

test("automatic login only accepts a local protected target and marker", () => {
  expect(() =>
    loginCheck("http://localhost", "/signin", "//external", ".loaded"),
  ).toThrow(/protected path/);
  expect(() => loginCheck("http://localhost", "/signin", "/private")).toThrow(
    /--ready/,
  );
  expect(() => planScan({ path: "/", windowScreenshots: true })).toThrow(
    /virtualized/,
  );
});
test("automatic login verifies a stalled sign-in and preserves state on failure", async (t) => {
  const { browser, origin } = await app(t);
  const interactive = await chromium.launch();
  t.onTestFinished(() => interactive.close());
  const { cwd } = fixture(t);
  const old = process.cwd();
  try {
    process.chdir(cwd);
    const check = loginCheck(origin, "/signin", "/private", ".loaded");
    await expect(
      checkAnonymous(browser, { origin }, { ...check, target: "/" }),
    ).rejects.toThrow(/before sign-in/);
    await checkAnonymous(browser, { origin }, check);
    const page = await createLoginPage(interactive, { origin });
    await page.goto(origin + "/signin");
    const saving = verifyLogin(browser, page, { origin }, check, true, 15000);
    await page.evaluate(async () => {
      document.body.textContent = "Signing in";
      await fetch("/signin", { method: "POST", body: "login" });
    });
    await saving;
    expect(page.url()).toBe(origin + "/signin");
    expect(loginCheck(origin, "/signin")).toEqual(check);
    expect(
      loginCheck(origin, "/signin", undefined, undefined, true),
    ).toBeUndefined();
    expect(loginCheck(origin, "/other")).toBeUndefined();
    const file = ".frontend-chaos/session/state.json";
    const saved = readFileSync(file, "utf8");
    const report = await scan(
      browser,
      { origin },
      { path: "/expired", auth: true, ready: ".loaded", profiles: ["desktop"] },
    );
    expect(report.rows[0].detail).toContain("may have expired");
    expect(report.rows[0].detail).not.toContain("sensitive");
    const failed = await createLoginPage(interactive, { origin });
    await failed.goto(origin + "/signin");
    await failed.evaluate(() => {
      localStorage.setItem("guest", "yes");
    });
    const retry = verifyLogin(browser, failed, { origin }, check, true, 1200);
    await failed.evaluate(() =>
      fetch("/signin", { method: "POST", body: "wrong" }).then((r) => r.text()),
    );
    await expect(retry).rejects.toThrow(/still asked for sign-in.*not saved/);
    // The reason tells an untouched window from a wrong marker.
    const attempt = async (ready, timeout, act) => {
      const page = await createLoginPage(interactive, { origin });
      await page.goto(origin + "/signin");
      const seen = [];
      const done = verifyLogin(
        browser,
        page,
        { origin },
        { ...check, ready },
        true,
        timeout,
        (text) => seen.push(text),
      );
      await Promise.all([
        expect(done).rejects.toThrow(
          act ? /ready marker did not appear/ : /No sign-in was detected/,
        ),
        act && page.evaluate(act),
      ]);
      return seen;
    };
    await attempt(".loaded", 700);
    const seen = await attempt(".missing", 3000, () =>
      fetch("/signin", { method: "POST", body: "login" }).then(() => {}),
    );
    expect(seen.at(-1)).toContain("ready marker did not appear");
    expect(readFileSync(file, "utf8")).toBe(saved);
  } finally {
    process.chdir(old);
  }
}, 45000);

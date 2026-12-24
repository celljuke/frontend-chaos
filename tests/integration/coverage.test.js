import { test, expect } from "vitest";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import {
  scan,
  execute,
  readableScan,
  verifyProject,
  digest,
  spec,
} from "../../dist/packages/reporter/src/index.js";
import { parseScenario } from "../../dist/packages/core/src/index.js";
import { cleanText, impactOf } from "../../dist/packages/network/src/index.js";

const listen = (t, handler) =>
  new Promise((done) => {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1", () =>
      done("http://127.0.0.1:" + server.address().port),
    );
    t.onTestFinished(() => server.close());
  });
async function setup(t, pages) {
  const writes = [];
  const api = await listen(t, (req, res) => {
    if (req.method !== "GET") writes.push(req.method);
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("content-type", "application/json");
    res.end('{"name":"Real data"}');
  });
  const origin = await listen(t, (req, res) => {
    if (req.url === "/moved") {
      res.writeHead(302, { location: "/login?token=secret" });
      return res.end();
    }
    if (req.url === "/broken-api") {
      res.writeHead(500);
      return res.end("{}");
    }
    const body = pages[req.url];
    if (!body) res.statusCode = 404;
    res.setHeader("content-type", "text/html");
    res.end(
      "<!doctype html><title>t</title><main>" +
        (body ?? "missing").replaceAll("API", api) +
        "</main>",
    );
  });
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const run = (path, project = {}, input = {}) =>
    scan(browser, { origin, ...project }, { path, depth: "quick", ...input });
  return { api, origin, browser, run, writes };
}
const load = (url, options = "") =>
  `<button>Go</button><p id="o">loading</p><script>fetch("${url}"${options}).then(r=>r.json()).then(d=>o.textContent=d.name,()=>o.textContent="Something went wrong")</script>`;

test("a blocked local API cannot pass until its origin is allowed", async (t) => {
  const { api, run, writes } = await setup(t, {
    "/": load("API/items?token=secret"),
    "/post": load("API/items", ',{method:"POST"}'),
  });
  const hidden = await run("/");
  expect(hidden.status).toBe("incomplete");
  expect(hidden.rows[0].runtime.blocked).toEqual([
    {
      method: "GET",
      target: api + "/items",
      type: "fetch",
      reason: "cross-origin",
      impact: "incomplete",
      count: 1,
    },
  ]);
  const text = readableScan(hidden);
  expect(text).toContain("allowOrigins");
  expect(text).not.toContain("No further issues");
  expect(JSON.stringify(hidden)).not.toContain("secret");

  const allowed = await run(
    "/",
    { allowOrigins: [api] },
    { ready: "button", expect: "#o", text: "Real data" },
  );
  expect(allowed.status).toBe("pass");
  expect(allowed.rows[0].runtime).toBeUndefined();
  expect(readFileSync(join(allowed.dir, allowed.standalone), "utf8")).toContain(
    api,
  );
  // Opening an origin never opens writes to it.
  expect((await run("/post", { allowOrigins: [api] })).status).toBe(
    "incomplete",
  );
  expect(writes).toEqual([]);
  expect((await run("/post", { ignoreBlocked: [api] })).status).toBe("pass");
});

test("allowOrigins accepts exact loopback origins only", async () => {
  const origin = "http://localhost:3000";
  for (const value of ["http://192.0.2.1", "http://localhost:4000/api", "nope"])
    await expect(
      verifyProject({ origin, allowOrigins: [value] }),
    ).rejects.toThrow(/allowOrigins/);
});

test("writes, redirects and server errors on load change the verdict", async (t) => {
  const { run } = await setup(t, {
    "/write": load("/graphql", ',{method:"POST"}'),
    "/redirect": load("/moved"),
    "/server": load("/broken-api"),
  });
  const write = await run("/write");
  expect(write.status).toBe("incomplete");
  expect(write.summary.coverage[0]).toContain("POST /graphql (blocked write)");
  const redirect = await run("/redirect");
  expect(redirect.status).toBe("incomplete");
  expect(redirect.rows[0].runtime.blocked[0].reason).toBe("redirect");
  expect(JSON.stringify(redirect)).not.toContain("secret");
  const server = await run("/server");
  expect(server.status).toBe("review");
  expect(server.summary.coverage[0]).toContain("GET /broken-api returned 500");
});

test("impact separates page data from telemetry, prefetch and assets", () => {
  const origin = "http://localhost:3000";
  const rate = (url, type, reason, extra = {}, ignore) =>
    impactOf(
      { url, type, method: "GET", headers: {}, ...extra },
      reason,
      origin,
      ignore,
    );
  expect(rate(origin + "/api", "fetch", "write")).toBe("incomplete");
  expect(rate("http://localhost:8000/x", "xhr", "cross-origin")).toBe(
    "incomplete",
  );
  expect(rate("https://api.example.com/x", "fetch", "cross-origin")).toBe(
    "review",
  );
  expect(rate("https://fonts.example.com/x", "font", "cross-origin")).toBe(
    "note",
  );
  expect(rate(origin + "/log", "ping", "write")).toBe("note");
  expect(
    rate(origin + "/next", "fetch", "redirect", {
      headers: { "next-router-prefetch": "1" },
    }),
  ).toBe("note");
  expect(rate(origin + "/log/a", "fetch", "write", {}, ["/log"])).toBe("note");
  expect(rate(origin + "/login", "fetch", "write", {}, ["/log"])).toBe(
    "incomplete",
  );
  expect(cleanText("Error: bad http://localhost/a?token=secret next")).toBe(
    "Error: bad http://localhost/a next",
  );
});

test("uncaught exceptions are confirmed and the exported test catches them", async (t) => {
  const { run, origin } = await setup(t, {
    "/": "<button>Go</button><script>console.error('noted');throw Error('boom')</script>",
    "/fixed": "<button>Go</button>",
    "/external":
      "<button>Go</button><script src='https://cdn.example.invalid/a.js'></script><script>missingLibrary()</script>",
    "/stress":
      "<button>Go</button><script>new MutationObserver(()=>{throw Error('stress only')}).observe(document.body,{subtree:true,characterData:true})</script>",
  });
  const broken = await run("/");
  expect(broken.status).toBe("confirmed");
  expect(broken.rows[0].confirmedErrors).toEqual(["Error: boom"]);
  expect(broken.summary.coverage.join()).toContain("Console · noted");
  // One attempt is not enough to confirm.
  expect((await run("/", {}, { repeat: 1 })).status).toBe("review");
  // The tool blocked the library, so it must not blame the app.
  expect((await run("/external")).status).toBe("review");
  // Changing text nodes is artificial. Ignore exceptions it triggers.
  expect(
    (await run("/stress", {}, { widths: [800], profiles: ["expand"] })).status,
  ).toBe("pass");

  const dir = broken.dir;
  const source = readFileSync(join(broken.dir, broken.standalone), "utf8");
  const verify = (path) => {
    writeFileSync(
      join(dir, "a.spec.mjs"),
      source.replace('const path="/"', "const path=" + JSON.stringify(path)),
    );
    // Stay asynchronous so the fixture server in this process can respond.
    return new Promise((done) =>
      execFile(
        process.execPath,
        [
          "node_modules/@playwright/test/cli.js",
          "test",
          "a.spec.mjs",
          "--config",
          dir,
          "--workers=1",
          "--reporter=line",
          "--output",
          dir + "/out",
        ],
        { env: { ...process.env, CHAOS_ORIGIN: origin } },
        (error, stdout, stderr) =>
          done({ code: error?.code ?? 0, output: stdout + stderr }),
      ),
    );
  };
  const red = await verify("/");
  expect(red.code, red.output).toBe(1);
  expect(red.output).toContain("Uncaught exception");
  const green = await verify("/fixed");
  expect(green.code, green.output).toBe(0);
});

test("pages with no measurable controls need review", async (t) => {
  const covered =
    '<div style="position:relative;height:50px"><button style="position:absolute;width:90px;height:40px">Pay</button><i style="position:absolute;width:90px;height:40px;background:red"></i></div>';
  const { run } = await setup(t, {
    "/shadow": `<button>Light</button><x-pay></x-pay><script>document.querySelector("x-pay").attachShadow({mode:"open"}).innerHTML='${covered}'</script>`,
    "/frame": `<button>Light</button><iframe srcdoc='${covered}'></iframe>`,
    "/empty": "<p>No controls here</p>",
    "/plain-frame":
      "<button>Light</button><iframe srcdoc='<p>Text</p>'></iframe>",
  });
  const shadow = await run("/shadow");
  expect(shadow.status).toBe("review");
  expect(shadow.rows[0].unmeasured.shadowControls).toBe(1);
  const frame = await run("/frame");
  expect(frame.status).toBe("review");
  expect(frame.rows[0].unmeasured.frames).toBe(1);
  const empty = await run("/empty");
  expect(empty.status).toBe("review");
  expect(empty.rows[0].controlsStatus).toBeUndefined();
  expect((await run("/plain-frame")).status).toBe("pass");
});

test("scenarios list blocked writes and strict mode refuses them", async (t) => {
  const { origin, browser } = await setup(t, {
    "/": `<button id="s">Save</button><p id="o">idle</p><script>s.onclick=()=>{o.textContent="clicked";fetch("/save?token=secret",{method:"POST"}).catch(()=>{})}</script>`,
    "/throws": `<p id="o">ready</p><script>throw Error("boom")</script>`,
  });
  const plan = {
    name: "save",
    path: "/",
    steps: [
      { op: "click", selector: "#s" },
      { op: "wait", selector: "#o", text: "clicked" },
    ],
    expect: { selector: "#o", text: "clicked" },
  };
  // Saved runs from earlier versions keep their fingerprint.
  expect(parseScenario(plan)).not.toHaveProperty("strict");
  expect(digest(parseScenario(plan))).not.toBe(
    digest(parseScenario({ ...plan, strict: true })),
  );
  const loose = await execute(browser, origin, plan);
  expect(loose.status).toBe("pass");
  expect(loose.blocked[0]).toMatchObject({ method: "POST", target: "/save" });
  expect(loose.timeline).toContainEqual(
    expect.objectContaining({ event: "blocked", id: "POST /save" }),
  );
  expect(JSON.stringify(loose)).not.toContain("secret");
  const strict = await execute(browser, origin, { ...plan, strict: true });
  expect(strict.status).toBe("error");
  expect(strict.error).toContain("POST /save");
  const throws = {
    name: "throws",
    path: "/throws",
    expect: { selector: "#o", text: "ready" },
  };
  const noted = await execute(browser, origin, throws);
  expect(noted).toMatchObject({ status: "pass", pageErrors: ["Error: boom"] });
  expect(
    (await execute(browser, origin, { ...throws, strict: true })).status,
  ).toBe("fail");
  // The short native export cannot express strict mode.
  expect(spec({ ...plan, strict: true }, true)).toContain("executePlan");
});

test("scan --changed does not succeed when no page was checked", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "fc-changed-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
      { cwd },
    );
  git("init", "-q");
  git("-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "x");
  writeFileSync(join(cwd, "util.ts"), "export {}");
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [resolve("src/cli.js"), "scan", "--changed", ...args],
      { cwd, encoding: "utf8" },
    );
  const result = run();
  expect(result.status).toBe(2);
  expect(result.stderr).toContain("No page checked");
  expect(run("--plan").status).toBe(0);
});

const covered = `<div style="position:relative;height:60px"><button style="width:120px;height:40px">Save</button><div style="position:absolute;inset:0;background:#ccc">Footer</div></div>`;
const heartbeat = `<script>fetch("/api/trpc/presence.heartbeat",{method:"POST"}).catch(()=>{});fetch("/api/trpc/a.seen,b.save?batch=1",{method:"POST"}).catch(()=>{})</script>`;
const trpcRead = `<script>fetch("/api/trpc/alert.list?input=1").catch(()=>{})</script>`;

test("tRPC background writes are listed without hiding the verdict", async (t) => {
  const { run } = await setup(t, {
    "/api/trpc/alert.list?input=1": "{}",
    "/ok": "<button>Go</button>" + trpcRead + heartbeat,
    "/bad": covered + trpcRead + heartbeat,
    // Without a GET read, a POST could be the page's data.
    "/unknown": "<button>Go</button>" + heartbeat,
    "/other":
      "<button>Go</button>" + trpcRead + load("/orders", ',{method:"POST"}'),
  });
  const ok = await run("/ok");
  expect(ok.status).toBe("review");
  const text = readableScan(ok);
  expect(text).toContain("POST /api/trpc/presence.heartbeat (blocked write)");
  expect(text).toContain("POST /api/trpc/a.seen,b.save (blocked write)");
  expect((await run("/bad")).status).toBe("confirmed");
  expect((await run("/unknown")).status).toBe("incomplete");
  expect((await run("/other")).status).toBe("incomplete");
});

test("a confirmed defect is reported even when page data was blocked", async (t) => {
  const { run } = await setup(t, {
    "/": covered + load("/orders", ',{method:"POST"}'),
  });
  const report = await run("/");
  expect(report.status).toBe("confirmed");
  expect(report.rows[0].detail).toContain("other problems may be hidden");
  expect(report.summary.next).toContain("did not receive all of its data");
  expect(readableScan(report)).toContain("POST /orders (blocked write)");
});

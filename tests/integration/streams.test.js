// An event stream must stay open, also on a local name with its own
// certificate. Otherwise apps connect again and show messages about it.
import { expect, test } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as http } from "node:http";
import { createServer as https } from "node:https";
import { connect } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium, firefox, webkit } from "playwright";
import { impactOf } from "../../dist/packages/network/src/index.js";
import "../../dist/packages/reporter/src/index.js";
import { createLocalPage } from "../../dist/packages/reporter/src/project.js";
import { streamProxy } from "../../dist/packages/reporter/src/stream-proxy.js";
import { judgeLayout } from "../../dist/packages/reporter/src/verify.js";
import { findAddresses } from "../../dist/packages/reporter/src/addresses.js";
import { measureControls } from "../../dist/packages/reporter/src/responsive.js";

const app = `<!doctype html><html lang="en"><title>t</title><style>button{width:120px;height:48px}</style><main>
<h1>Orders</h1><button>Filter</button><div id="list"><p aria-busy="true">Loading</p></div><p id="live"></p><p id="note"></p></main><script>
let lost = false;
function listen() {
  const source = new EventSource("/api/stream");
  source.onopen = () => { if (lost) note.textContent = "Connection is back"; };
  source.onmessage = (e) => { live.textContent = e.data; };
  source.onerror = () => { source.close(); lost = true; setTimeout(listen, 200); };
}
listen();
const load = () => fetch("/api/orders").then((r) => { if (!r.ok) throw 1; return r.json(); })
  .then((d) => { list.innerHTML = '<ul id="orders"><li>' + d.name + "</li></ul>"; })
  .catch(() => { list.innerHTML = ""; });
load();
</script>`;
function answer(state) {
  return (req, res) => {
    if (req.url === "/api/stream") {
      state.streams++;
      state.cookies.push(req.headers.cookie);
      res.writeHead(200, { "content-type": "text/event-stream" });
      let n = 0;
      const timer = setInterval(() => res.write("data: " + ++n + "\n\n"), 200);
      res.on("close", () => clearInterval(timer));
      return;
    }
    if (req.url === "/api/orders") {
      res.setHeader("content-type", "application/json");
      return res.end('{"name":"Order one"}');
    }
    res.setHeader("content-type", "text/html");
    res.end(app);
  };
}
async function serve(t, make) {
  const state = { streams: 0, cookies: [] };
  const server = make(answer(state));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return { state, port: server.address().port };
}
function certificate(dir) {
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1"],
      ...["-subj", "/CN=app.frontend-chaos.test"],
      ...["-addext", "basicConstraints=critical,CA:TRUE"],
      ...["-addext", "subjectAltName=DNS:app.frontend-chaos.test,IP:127.0.0.1"],
      ...["-out", join(dir, "ca.pem"), "-keyout", join(dir, "key.pem")],
    ],
    { stdio: "ignore" },
  );
  return {
    cert: readFileSync(join(dir, "ca.pem")),
    key: readFileSync(join(dir, "key.pem")),
  };
}
const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "fc-stream-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("a stream over HTTPS stays open, and a missing error message is found", async (t) => {
  const dir = folder(t);
  const { state, port } = await serve(t, (h) => https(certificate(dir), h));
  const host = process.env.FC_TEST_HOST || "127.0.0.1";
  const origin = "https://" + host + ":" + port;
  writeFileSync(
    join(dir, "frontend-chaos.config.ts"),
    "export default " + JSON.stringify({ origin, caFile: "ca.pem" }),
  );
  const out = await new Promise((done) =>
    execFile(
      process.execPath,
      [resolve("src/cli.js"), "verify", "/", "--json", "--no-clicks"],
      { cwd: dir, encoding: "utf8", maxBuffer: 1e7 },
      (_error, stdout, stderr) => done({ stdout, stderr }),
    ),
  );
  expect(out.stdout, out.stderr).toContain("{");
  const { items } = JSON.parse(out.stdout);
  const failed = items.find((i) => i.title === "Failed GET /api/orders");
  expect(failed).toMatchObject({ status: "broke" });
  expect(failed.reason).toContain("no data and no error message");
  expect(items.find((i) => i.title === "Opens without errors").status).toBe(
    "passed",
  );
  expect(state.streams).toBeGreaterThan(0);
}, 90000);

test("the browser gets every event and never leaves the verified addresses", async (t) => {
  const dir = folder(t);
  const secure = await serve(t, (h) => https(certificate(dir), h));
  const plain = await serve(t, http);
  const cwd = process.cwd();
  process.chdir(dir);
  t.onTestFinished(() => process.chdir(cwd));
  const host = process.env.FC_TEST_HOST || "127.0.0.1";
  const engines = process.env.FC_ALL_BROWSERS
    ? [chromium, firefox, webkit]
    : [chromium];
  const sites = [
    ["https://" + host + ":" + secure.port, { caFile: "ca.pem" }],
    ["http://" + host + ":" + plain.port, {}],
  ];
  for (const [engine, [origin, config]] of engines.flatMap((e) =>
    sites.map((s) => [e, s]),
  )) {
    const browser = await engine.launch();
    t.onTestFinished(() => browser.close());
    const page = await createLocalPage(browser, { origin, ...config });
    await page.goto(origin + "/");
    // Later than any answer that was collected first could arrive.
    await page.waitForFunction(() => Number(live.textContent) > 15);
    expect(await page.locator("#note").textContent()).toBe("");
    await page.close();
  }

  const proxy = await streamProxy(
    new Map([["http://app.test:" + plain.port, "127.0.0.1"]]),
  );
  const at = Number(new URL(proxy.server).port);
  const say = (text) =>
    new Promise((done, fail) => {
      const socket = connect(at, "127.0.0.1", () => socket.write(text));
      socket.once("data", (d) => {
        done(String(d).split("\r\n")[0]);
        socket.destroy();
      });
      socket.on("error", fail);
    });
  const get = (url, method = "GET") =>
    say(`${method} ${url} HTTP/1.1\r\nHost: x\r\n\r\n`);
  const own = "http://app.test:" + plain.port;
  expect(await get(own + "/api/orders")).toContain("200");
  expect(await get(own + "/api/orders", "POST")).toContain("403");
  expect(await get("http://127.0.0.1:" + plain.port + "/")).toContain("403");
  const tunnel = (to) => say(`CONNECT ${to} HTTP/1.1\r\nHost: x\r\n\r\n`);
  expect(await tunnel("app.test:" + plain.port)).toContain("200");
  expect(await tunnel("app.test:22")).toContain("403");
  expect(await tunnel("example.com:443")).toContain("403");
  proxy.close();
  await expect(get(own + "/")).rejects.toThrow();
}, 60000);

test("a line in a diagram is not blocked by the button on it", async (t) => {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const page = await browser.newPage();
  const draw = (shape) =>
    page.setContent(
      `<div style="position:relative;width:400px;height:200px"><svg width="400" height="200"><g tabindex="0" role="button" aria-label="Edge">${shape}</g></svg>
      <button style="position:absolute;left:170px;top:70px;width:60px;height:60px">Add</button></div>`,
    );
  await draw(
    '<path d="M100 60 C200 60 200 140 300 140" fill="none" stroke="#000"/><path d="M100 60 C200 60 200 140 300 140" fill="none" stroke-opacity="0" stroke-width="20"/>',
  );
  const line = await page.evaluate(measureControls);
  expect(line.problems).toEqual([]);
  expect(line.suppressed["line in a diagram"]).toBe(1);
  // A filled shape is a real target.
  await draw('<rect x="160" y="60" width="80" height="80" fill="#08f"/>');
  expect((await page.evaluate(measureControls)).problems).toHaveLength(1);
}, 30000);

test("a page with only text is complete, and a sign-in is named", async (t) => {
  const row = {
    name: "desktop",
    status: "pass",
    geometry: { evaluated: 0, problems: [], errors: [] },
  };
  const report = { dir: ".frontend-chaos/scan-x", rows: [row] };
  expect(judgeLayout(row, report, false, true).status).toBe("look-at");
  expect(judgeLayout(row, report, false, false).status).toBe("not-checked");

  const { port } = await serve(t, () =>
    http((req, res) => {
      res.setHeader("content-type", "text/html");
      res.end(
        req.url === "/login"
          ? "<main>Sign in</main>"
          : '<main>Wait</main><script>location.replace("/login")</script>',
      );
    }),
  );
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const { found, signedOut } = await findAddresses(
    browser,
    { origin: "http://127.0.0.1:" + port },
    {
      wanted: ["/orders/[id]"],
      routes: ["/orders"],
      first: ["/orders"],
      timeoutMs: 3000,
    },
  );
  expect(found.size).toBe(0);
  expect(signedOut).toContain("/orders led to /login");
}, 60000);

test("a blocked sign-in of a live service does not count as missing data", () => {
  const impact = (path) =>
    impactOf(
      {
        url: "http://localhost:3000" + path,
        method: "POST",
        type: "fetch",
        headers: {},
      },
      "write",
      "http://localhost:3000",
    );
  for (const path of [
    "/api/liveblocks-auth",
    "/pusher/auth",
    "/broadcasting/auth",
  ])
    expect(impact(path), path).toBe("review");
  for (const path of ["/api/auth/session", "/api/orders", "/api/pusher/send"])
    expect(impact(path), path).toBe("incomplete");
});

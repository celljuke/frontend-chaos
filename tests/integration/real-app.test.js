import { test, expect } from "vitest";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFile, execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { measureControls } from "../../dist/packages/reporter/src/responsive.js";

const cli = resolve("src/cli.js");
const file = (dir, name, text) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(
    join(dir, name),
    typeof text === "string" ? text : JSON.stringify(text),
  );
};
async function setup(t, { files = {}, changes = {}, handler, config = {} }) {
  const dir = mkdtempSync(join(tmpdir(), "fc-real-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const server = createServer(handler ?? ((q, r) => r.end("ok")));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args],
      { cwd: dir, stdio: "ignore" },
    );
  file(dir, ".gitignore", ".frontend-chaos\nnode_modules\n");
  file(
    dir,
    "frontend-chaos.config.ts",
    "export default " + JSON.stringify({ origin, ...config }),
  );
  for (const [name, text] of Object.entries(files)) file(dir, name, text);
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "start");
  for (const [name, text] of Object.entries(changes)) file(dir, name, text);
  git("add", ".");
  git("commit", "-qm", "change", "--allow-empty");
  const run = (...args) =>
    new Promise((done) =>
      execFile(
        process.execPath,
        [cli, ...args],
        { cwd: dir, encoding: "utf8", maxBuffer: 1e7 },
        (error, stdout, stderr) =>
          done({ code: error?.code ?? 0, stdout, stderr }),
      ),
    );
  const verify = async (...args) => {
    const out = await run("verify", "--json", ...args);
    if (!out.stdout) throw Error(out.stderr);
    const { items, ...rest } = JSON.parse(out.stdout);
    return { ...rest, items, item: (id) => items.find((i) => i.id === id) };
  };
  return { dir, origin, run, verify };
}
const page = (body) =>
  '<!doctype html><html lang="en"><title>t</title><style>button{min-width:120px;min-height:48px}</style><body>' +
  body;

test("changed files of an app in a subfolder lead to its pages", async (t) => {
  const view = "export default () => <main />";
  const app = await setup(t, {
    config: { app: "apps/web" },
    files: {
      "package.json": { private: true },
      "apps/web/package.json": { name: "web", dependencies: { next: "16" } },
      "packages/ui/package.json": {
        name: "@acme/ui",
        exports: { "./*": "./src/*.tsx" },
      },
      "packages/kit/package.json": { name: "@acme/kit", main: "src/index.ts" },
      "apps/web/app/page.tsx": view,
      "apps/web/app/(shop)/orders/page.tsx":
        'import { List } from "@/components/list"; ' + view,
      "apps/web/app/(shop)/bills/page.tsx":
        'import { Badge } from "@acme/ui/badge"; ' + view,
      "apps/web/app/(shop)/teams/page.tsx":
        'import { Card } from "@acme/kit"; ' + view,
      "apps/admin/package.json": {
        name: "admin",
        dependencies: { next: "16" },
      },
      "apps/admin/app/secret/page.tsx": view,
    },
    changes: {
      "apps/web/app/(shop)/people/page.tsx": view,
      "apps/web/components/list.tsx": "export const List = () => <ul />",
      "packages/ui/src/badge.tsx": "export const Badge = () => <b />",
      "packages/kit/src/index.ts": 'export * from "./card"',
      "packages/kit/src/card.tsx": "export const Card = () => <i />",
      "apps/admin/app/secret/page.tsx": view + "\n",
    },
  });
  const { stdout, stderr } = await app.run("verify", "--plan", "--base=HEAD^");
  expect(stderr).toBe("");
  const plan = JSON.parse(stdout);
  expect(plan.pages.map((p) => p.path).sort()).toEqual([
    "/bills",
    "/orders",
    "/people",
    "/teams",
  ]);
  expect(plan.pages.find((p) => p.path === "/people").files).toEqual([
    "apps/web/app/(shop)/people/page.tsx",
  ]);
  // Another app of the repository has pages of its own.
  expect(plan.unmapped).toEqual(["apps/admin/app/secret/page.tsx"]);
});

test("a button on an empty part of a row link is fine, and on its text it is not", async (t) => {
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const tab = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  const row = (text, button = "", link = "") =>
    tab
      .setContent(
        `<!doctype html><style>body{margin:0;font:16px sans-serif}li{position:relative;list-style:none;height:64px;width:900px}a{display:block;height:64px;${link}}button{position:absolute;right:8px;top:16px;width:32px;height:32px;${button}}</style>
<ul style="margin:0;padding:0"><li data-index="1"><a href="/orders/1">${text}</a><button aria-label="Menu">…</button></li></ul>`,
      )
      .then(() => tab.evaluate(measureControls));
  const long = "Order with a very long name ".repeat(8);
  const fine = await row("Order one");
  expect(fine.problems).toEqual([]);
  expect(fine.suppressed["button on an empty part of a row link"]).toBe(1);
  // Text that ends with an ellipsis before the button is not covered.
  expect(
    (
      await row(
        `<span style="display:block;width:800px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${long}</span>`,
      )
    ).problems,
  ).toEqual([]);
  for (const found of [
    await row(
      `<span style="display:block;overflow:hidden;white-space:nowrap;line-height:64px">${long}</span>`,
    ),
    await row("Order one", "left:0;right:auto;top:0"),
    await row("Order one", "width:300px;height:64px;top:0"),
    await row("Order one", "right:-16px"),
  ])
    expect(found.problems[0]).toMatchObject({ peer: true, confidence: "high" });
  expect(
    (await row("Order one", "left:0;right:auto;top:0")).problems[0].coversText,
  ).toBe(true);
}, 30000);

// The shell asks for many things. The list of the page itself comes last.
const busy = (path) =>
  page(`<nav id="shell"></nav><main><h1>Orders</h1><button>Filter</button><div id="slot"><p aria-busy="true">Loading</p></div></main><script>
const names=["me","flags","plan","inbox","teams","tips"];
Promise.all(names.map(n=>fetch("/api/"+n).then(r=>r.json()).then(d=>d.name).catch(()=>""))).then(all=>{shell.textContent=all.join(" ");
${path === "/orders" ? `fetch("/api/table").then(r=>{if(!r.ok)throw 1;return r.json()}).then(d=>{slot.innerHTML='<ul id="orders"><li>'+d.name+"</li></ul>"}).catch(()=>{slot.innerHTML='<div role="alert">No orders yet</div>'})` : `slot.innerHTML="<p>Welcome</p>"`}})</script>`);
test("the requests of the page itself are tested first", async (t) => {
  const app = await setup(t, {
    handler(req, res) {
      const [, api, name] = req.url.split("/");
      if (api !== "api") {
        res.setHeader("content-type", "text/html");
        return res.end(busy(req.url));
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ name: "Value of " + name }));
    },
  });
  const r = await app.verify(
    "/orders",
    "--max-reads=1",
    "--no-clicks",
    "--no-accessibility",
  );
  const failed = r.items.filter((i) => i.title.startsWith("Failed "));
  expect(failed.map((i) => i.title)).toEqual(["Failed GET /api/table"]);
  // It shows an alert, so do not claim that the page says nothing.
  expect(failed[0]).toMatchObject({
    status: "broke",
    reason: expect.stringContaining("nothing to show instead of"),
  });
  const rest = r.items.filter((i) => i.status === "not-checked");
  expect(rest).toHaveLength(1);
  expect(rest[0]).toMatchObject({
    id: "/orders#reads",
    title: "Slow and failed requests, 6 more",
  });
  expect(rest[0].reason).toContain("and 1 more. Other pages make these");
  expect(rest[0].next).toContain("--max-reads=7");
}, 120000);

test("requests that show one message count as one screen reader problem", async (t) => {
  const app = await setup(t, {
    handler(req, res) {
      const url = new URL(req.url, "http://localhost");
      if (!url.pathname.startsWith("/api/")) {
        res.setHeader("content-type", "text/html");
        return res.end(
          page(`<main><h1>Orders</h1><button>Filter</button><div id="slot"><p aria-busy="true">Loading</p></div></main><script>
fetch("/api/trpc/orders.list,orders.count,user.me?batch=1&input=%7B%7D").then(r=>{if(!r.ok)throw 1;return r.json()}).then(all=>{if(all.some(d=>d.error))throw 1;slot.innerHTML='<ul id="orders"><li>One order</li></ul>'}).catch(()=>{slot.innerHTML="<p>Could not load orders.</p>"})</script>`),
        );
      }
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify([1, 2, 3].map((id) => ({ result: { data: { id } } }))),
      );
    },
  });
  const r = await app.verify("/orders", "--no-clicks", "--strict");
  expect(r.item("/orders#announced")).toMatchObject({ status: "broke" });
  expect(r.item("/orders#announced").reason).toMatch(
    /announce · “Could not load orders.” after [\w.]+ fails \(2 more requests show the same message\)\.$/,
  );
}, 120000);

test("wrong options are explained in words", async (t) => {
  const app = await setup(t, {
    handler(req, res) {
      res.setHeader("content-type", "text/html");
      res.end(page("<main><h1>Orders</h1><button>Filter</button></main>"));
    },
  });
  file(app.dir, ".frontend-chaos/state.json", {
    cookies: [],
    origins: [
      { origin: app.origin, localStorage: [{ name: "a", value: "b" }] },
    ],
  });
  const [option, limit, signedIn] = await Promise.all([
    app.run("verify", "/orders", "--base=--output=x"),
    app.run("verify", "/orders", "--max-reads=99"),
    app.verify("/orders", "--storage-state=.frontend-chaos/state.json"),
  ]);
  expect(option).toMatchObject({ code: 2 });
  expect(option.stderr).toContain("Expected a branch name or commit, such as");
  expect(limit.stderr).toMatch(/^maxReads: /);
  for (const { stderr } of [option, limit]) expect(stderr).not.toMatch(/[{}]/);
  expect(signedIn.item("/orders#opens")).toMatchObject({
    status: "not-checked",
    reason: expect.stringContaining("only a signed-in user sees"),
    next: expect.stringContaining("--ready=SELECTOR"),
  });
}, 120000);

// Many tRPC reads travel as one request, and only one of them fails.
const batched = (transform) =>
  page(`<nav id="who"></nav><main><h1>Orders</h1><button>Filter</button><div id="slot"><p aria-busy="true">Loading</p></div><p id="count"></p></main><script>
const names=["user.me","orders.list","tips.all","tips.all"];
const inputs=JSON.stringify({0:{a:1},1:{a:1},2:{a:1},3:{a:2}});
const value=d=>${transform ? "d.json" : "d"};
fetch("/api/trpc/"+names.join(",")+"?batch=1&input="+encodeURIComponent(inputs)).then(async r=>{const all=await r.json();if(!Array.isArray(all))throw 1;return all}).catch(()=>names.map(()=>({error:{}}))).then(([me,list,tips])=>{
who.textContent=me.result?value(me.result.data).name:"Unknown visitor";
if(list.result){slot.innerHTML='<ul id="orders"><li>First order</li><li>Second order</li><li>Third order</li></ul>';count.textContent="1-3 of 3 results"}
else{slot.innerHTML="";count.textContent="0 of 0"}})</script>`);
test("one failing read of a batch leaves the others alone", async (t) => {
  const start = (transform) =>
    setup(t, {
      handler(req, res) {
        const url = new URL(req.url, "http://localhost");
        if (!url.pathname.startsWith("/api/")) {
          res.setHeader("content-type", "text/html");
          return res.end(batched(transform));
        }
        const data = { name: "Someone" };
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify(
            url.pathname
              .slice(10)
              .split(",")
              .map(() => ({
                result: { data: transform ? { json: data } : data },
              })),
          ),
        );
      },
    });
  const scan = async (app) => {
    const out = await app.run(
      "scan",
      "/orders",
      "--trpc=orders.list",
      "--ready=h1",
      "--profiles=desktop",
      "--json",
    );
    return JSON.parse(out.stdout).rows.find((r) => r.name === "fails-503");
  };
  const [plain, wrapped] = await Promise.all([start(false), start(true)]);
  const rows = await Promise.all([scan(plain), scan(wrapped)]);
  // "Unknown visitor" would be new text, and the counter is not a message.
  for (const row of rows)
    expect(row).toMatchObject({
      status: "confirmed",
      failure: { kind: "silent", unclear: false, defect: true },
    });
  const r = await plain.verify("/orders", "--no-clicks", "--no-accessibility");
  expect(r.items.find((i) => i.title === "Failed orders.list").status).toBe(
    "broke",
  );
  expect(r.items.find((i) => i.title === "Failed user.me").status).not.toBe(
    "broke",
  );
  // The same read twice in one batch can be tested as well.
  expect(r.items.find((i) => i.title === "Failed tips.all").status).toBe(
    "passed",
  );
}, 120000);

test("a request that is sent only once leaves its place to another one", async (t) => {
  let sent = false;
  const app = await setup(t, {
    handler(req, res) {
      if (req.url.startsWith("/api/")) {
        if (req.url === "/api/welcome") sent = true;
        res.setHeader("content-type", "application/json");
        return res.end('{"name":"Someone"}');
      }
      res.setHeader("content-type", "text/html");
      res.end(
        page(
          `<main><h1>Orders</h1><button>Filter</button><p id="a"></p></main><script>${sent ? "" : 'fetch("/api/welcome");'}fetch("/api/table").then(r=>r.json()).then(d=>{a.textContent=d.name})</script>`,
        ),
      );
    },
  });
  const r = await app.verify(
    "/orders",
    "--max-reads=1",
    "--no-clicks",
    "--no-accessibility",
    "--ready=h1",
  );
  const item = (title) => r.items.find((i) => i.title === title);
  expect(item("Slow and failed GET /api/welcome")).toMatchObject({
    status: "look-at",
    reason: expect.stringContaining("not again"),
  });
  expect(item("Slow GET /api/table").status).toBe("passed");
}, 120000);

test("the other changed pages use the sign-in, or stay out on request", async (t) => {
  const view = "export default () => <main />";
  const app = await setup(t, {
    files: { "package.json": { dependencies: { next: "16" } } },
    changes: {
      "app/orders/page.tsx": view,
      "app/bills/page.tsx": view,
      "app/login/page.tsx": view,
    },
    handler(req, res) {
      res.setHeader("content-type", "text/html");
      if (req.url === "/login")
        return res.end(page("<main><button>Sign in</button></main>"));
      // It shows the marker of the named page from the start.
      if (req.url === "/bills" && req.headers.cookie?.includes("session=1"))
        return res.end(
          page('<main><h1 id="title">Bills</h1><button>Pay</button></main>'),
        );
      if (!req.headers.cookie?.includes("session=1")) {
        res.statusCode = 302;
        res.setHeader("location", "/login");
        return res.end();
      }
      res.setHeader("content-type", "text/html");
      res.end(
        page(
          '<main><button>Filter</button><div id="slot"></div></main><script>fetch("/api/title").then(r=>r.text()).then(()=>{slot.innerHTML=\'<h1 id="title">Private</h1>\'})</script>',
        ),
      );
    },
  });
  file(app.dir, ".frontend-chaos/session/state.json", {
    cookies: [
      {
        name: "session",
        value: "1",
        domain: "127.0.0.1",
        path: "/",
        expires: -1,
        httpOnly: false,
        secure: false,
        sameSite: "Lax",
      },
    ],
    origins: [],
  });
  const options = [
    "/orders",
    "--auth",
    "--ready=#title",
    "--base=HEAD^",
    "--no-clicks",
    "--no-accessibility",
  ];
  const [all, one] = await Promise.all([
    app.verify(...options),
    app.verify(...options, "--only"),
  ]);
  expect(all.pages).toEqual(["/orders", "/bills", "/login"]);
  expect(all.item("/bills#opens").status).toBe("passed");
  expect(all.item("/bills#signed-out")).toBeUndefined();
  // Nothing on a public page proves a sign-in, so it is checked without one.
  expect(all.item("/login#opens").status).toBe("passed");
  expect(all.item("/login#mobile").status).toBe("passed");
  expect(all.item("/login#signed-out").status).toBe("look-at");
  expect(one.pages).toEqual(["/orders"]);
  expect(one.item("change#only")).toMatchObject({
    status: "look-at",
    reason: expect.stringContaining("/bills"),
  });
}, 120000);

test("a message that is not announced is found beyond the limit", async (t) => {
  const start = (role) =>
    setup(t, {
      handler(req, res) {
        const url = new URL(req.url, "http://localhost");
        if (url.pathname.startsWith("/api/")) {
          res.setHeader("content-type", "application/json");
          return res.end(
            JSON.stringify(
              url.pathname
                .slice(10)
                .split(",")
                .map((name) => ({
                  result: { data: { name: "Name " + name } },
                })),
            ),
          );
        }
        res.setHeader("content-type", "text/html");
        res.end(
          page(`<main><h1>Orders</h1><button>Filter</button><p id="a"></p><p id="b"${role}></p><p id="c"></p></main><script>
fetch("/api/trpc/orders.list,tips.all,news.all?batch=1&input=%7B%7D").then(r=>r.json()).then(all=>{
a.textContent=all[0].result?.data.name??"";b.textContent=all[1].result?.data.name??"Could not load the tips.";c.textContent=all[2].result?.data.name??""})</script>`),
        );
      },
    });
  const [silent, spoken] = await Promise.all([
    start(""),
    start(' role="status"'),
  ]);
  const options = ["/orders", "--max-reads=1", "--no-clicks", "--ready=h1"];
  const [a, b] = await Promise.all([
    silent.verify(...options),
    spoken.verify(...options),
  ]);
  expect(a.item("/orders#announced")).toMatchObject({
    status: "look-at",
    reason: expect.stringContaining(
      "“Could not load the tips.” after one of 2 untested requests fails",
    ),
  });
  // Silence about what was not tested would look like a pass.
  expect(b.item("/orders#announced")).toMatchObject({
    status: "not-checked",
    reason: expect.stringContaining("2 requests were not tested one by one"),
  });
}, 120000);

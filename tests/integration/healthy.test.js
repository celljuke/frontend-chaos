// A healthy pull request should pass with --require-complete. A real gap must
// still say so.
import { test, expect } from "vitest";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFile, execFileSync } from "node:child_process";
import "../../dist/packages/reporter/src/index.js";
import {
  endpointOf,
  isInert,
  namesEndpoint,
} from "../../dist/packages/reporter/src/change.js";
import { pickAddresses } from "../../dist/packages/reporter/src/addresses.js";
import {
  sentTo,
  testsOf,
  writesOf,
} from "../../dist/packages/reporter/src/linked.js";

const cli = resolve("src/cli.js");
const view = "export default () => null";
const html = (body) =>
  '<!doctype html><html lang="en"><title>t</title><style>button,input{min-width:120px;min-height:48px}</style><body><main>' +
  body +
  "</main>";
const form = (guard, extra = "") =>
  html(
    `<h1>New</h1><form id="f"><label>Name <input name="name"></label><button id="b">Save order</button><p id="m" role="status"></p></form>${extra}<script>
f.onsubmit=async e=>{e.preventDefault();${guard}try{const r=await fetch("/api/orders",{method:"POST",body:JSON.stringify({name:f.name.value})});m.textContent=r.ok?"Saved":"Could not save. Try again."}catch{m.textContent="Could not save. Try again."}b.disabled=false}</script>`,
  );
const once = "if(b.disabled)return;b.disabled=true;";
const source = (more = "") =>
  `export default () => { const save = async () => { await fetch("/api/orders", { method: "POST" }); }; ${more} return <form onSubmit={save}><input name="name" /><button>Save order</button></form>; }`;

async function change(t, { files = {}, changes, pages = {} }) {
  const dir = mkdtempSync(join(tmpdir(), "fc-healthy-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const asked = [];
  const server = createServer((req, res) => {
    asked.push(req.url);
    if (req.url === "/api/stream") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      return res.write("data: Connected\n\n");
    }
    if (req.url.startsWith("/api/")) {
      res.setHeader("content-type", "application/json");
      return res.end('{"name":"Order one"}');
    }
    const body = { "/": html("<h1>Home</h1><button>Go</button>"), ...pages }[
      req.url
    ];
    res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
    res.end(body ?? "missing");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const write = (all, message) => {
    for (const [name, text] of Object.entries(all)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    for (const args of [
      ["add", "."],
      ["commit", "-qm", message],
    ])
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args],
        { cwd: dir },
      );
  };
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  write(
    {
      "package.json": '{"dependencies":{"next":"16"}}',
      ".gitignore": ".frontend-chaos\n",
      "app/page.tsx": view,
      ...files,
    },
    "start",
  );
  write(changes, "change");
  const out = await new Promise((done) =>
    execFile(
      process.execPath,
      [
        cli,
        "ci",
        "--base=HEAD^",
        "--require-complete",
        "--origin=http://127.0.0.1:" + server.address().port,
      ],
      {
        cwd: dir,
        encoding: "utf8",
        maxBuffer: 1e7,
        env: { ...process.env, GITHUB_ACTIONS: "" },
      },
      (error, stdout, stderr) =>
        done({ code: error?.code ?? 0, stdout, stderr }),
    ),
  );
  return {
    ...out,
    asked,
    verdict: out.stdout.match(/Result for this change: (\w+)/)?.[1],
  };
}

test("a change that no page shows is skipped, and other code opens a page", async (t) => {
  const [readme, job, api, folder] = await Promise.all([
    change(t, { changes: { "README.md": "Hello" } }),
    change(t, { changes: { "lib/server/job.ts": "export const a = 1;" } }),
    change(t, {
      files: {
        "lib/server/db.ts": "export const a = 1;",
        "app/api/orders/route.ts": 'import { a } from "@/lib/server/db";',
        "app/orders/page.tsx": 'fetch("/api/orders"); ' + view,
        "app/other/page.tsx": view,
      },
      changes: { "lib/server/db.ts": "export const a = 2;" },
      pages: { "/orders": html("<h1>Orders</h1><button>Go</button>") },
    }),
    change(t, { changes: { "chaos/note.txt": "x", ".github/a.yml": "x" } }),
  ]);
  expect(readme, readme.stderr).toMatchObject({ code: 0, verdict: "SKIPPED" });
  expect(readme.asked).toEqual([]);
  expect(readme.stdout).toContain("such as README.md");
  expect(job, job.stderr).toMatchObject({ code: 0, verdict: "PASS" });
  expect(job.stdout).toContain("so only / was checked");
  expect(api, api.stderr).toMatchObject({ code: 0, verdict: "PASS" });
  expect(api.asked).toContain("/orders");
  expect(api.asked).not.toContain("/other");
  expect(folder).toMatchObject({ code: 0, verdict: "PASS" });
}, 90000);

test("a page with a variable address is found through a link", async (t) => {
  const files = { "app/orders/page.tsx": view };
  const changes = { "app/orders/[id]/page.tsx": view };
  const order = html("<h1>Order</h1><button>Go</button>");
  const links = (...to) =>
    html(
      "<h1>Orders</h1>" + to.map((a) => `<a href="${a}">${a}</a>`).join("<br>"),
    );
  const [found, none] = await Promise.all([
    change(t, {
      files,
      changes,
      pages: {
        "/orders": links("/orders/new", "/orders/dead", "/orders/42?tab=a#b"),
        "/orders/42": order,
      },
    }),
    change(t, {
      files,
      changes,
      pages: { "/orders": links("/orders/new", "/orders/dead") },
    }),
  ]);
  expect(found, found.stderr).toMatchObject({ code: 0, verdict: "PASS" });
  expect(found.stdout).toContain("/orders/42  Opens without errors");
  expect(none).toMatchObject({ code: 2, verdict: "INCOMPLETE" });
  expect(none.stdout).toContain("no link to one was found on /orders, /");
}, 90000);

test("a changed form counts as tested only when all of its saves were", async (t) => {
  const run = (page, text) =>
    change(t, {
      changes: { "app/new/page.tsx": text },
      pages: { "/new": page },
    });
  const [good, twice, hidden] = await Promise.all([
    run(form(once), source()),
    run(form(""), source()),
    // The second save needs steps that the built-in checks do not know.
    run(
      form(once, '<a href="#x">More</a>'),
      source('const drop = () => fetch("/api/drop", { method: "DELETE" });'),
    ),
  ]);
  expect(good, good.stderr).toMatchObject({ code: 0, verdict: "PASS" });
  expect(good.stdout).toContain("Double click on");
  expect(twice).toMatchObject({ code: 2, verdict: "INCOMPLETE" });
  expect(twice.stdout).toContain("built-in check of its form found a problem");
  expect(hidden).toMatchObject({ code: 2, verdict: "INCOMPLETE" });
  expect(hidden.stdout).toContain("no scenario double-clicks it");
}, 90000);

test("an open event stream reaches the page and blocks no check", async (t) => {
  const live = (read) =>
    html(
      `<h1>Live</h1><button>Go</button><p id="s">Waiting</p><script>${read}</script>`,
    );
  const start = Date.now();
  const run = await change(t, {
    changes: { "app/live/page.tsx": view, "app/feed/page.tsx": view },
    pages: {
      "/live": live(
        'new EventSource("/api/stream").onmessage=e=>{s.textContent=e.data}',
      ),
      "/feed": live(
        'fetch("/api/stream").then(async r=>{await r.body.getReader().read();s.textContent="Connected"})',
      ),
    },
  });
  expect(run, run.stdout).toMatchObject({ code: 0, verdict: "PASS" });
  expect(run.stdout).not.toContain("was blocked");
  expect(Date.now() - start).toBeLessThan(80000);
}, 90000);

test("files, addresses and saves are matched with care", () => {
  for (const f of [
    "README.md",
    "LICENSE",
    ".github/workflows/a.yml",
    "a.test.ts",
  ])
    expect(isInert(f), f).toBe(true);
  for (const f of [
    "content/post.md",
    "package.json",
    "app/test/page.tsx",
    "a.sql",
  ])
    expect(isInert(f), f).toBe(false);

  expect(endpointOf("app/api/orders/[id]/route.ts")).toEqual({
    path: "/api/orders",
    more: true,
  });
  expect(endpointOf("src/routes/api/x/+server.ts")?.path).toBe("/api/x");
  expect(endpointOf("server/api/users.get.ts")?.path).toBe("/api/users");
  expect(endpointOf("app/api/trpc/[trpc]/route.ts")).toBeUndefined();
  expect(endpointOf("pages/api/graphql.ts")).toBeUndefined();
  const orders = { path: "/api/orders", more: false };
  expect(namesEndpoint('fetch("/api/orders?a=1")', orders)).toBe(true);
  expect(namesEndpoint("fetch(`${base}/api/orders`)", orders)).toBe(true);
  expect(namesEndpoint('fetch("/api/orders-old")', orders)).toBe(false);

  expect(
    pickAddresses(
      "/o/[id]",
      ["/o/new", "/o/list", "/o/7", "/x/7"],
      ["/o/list"],
    ),
  ).toEqual(["/o/7"]);
  expect(pickAddresses("/invite/[token]", ["/invite/abc"], [])).toEqual([]);

  // A read before a save does not lend it its address.
  expect(
    writesOf('fetch("/a").then(x)\nfetch("/b", { method: "POST" })'),
  ).toEqual([{ method: "POST", address: "/b" }]);
  expect(writesOf('send(url, { method: "POST" })')).toBeUndefined();
  expect(writesOf("api.post(`${API}/o/${id}/close`)")).toEqual([
    { method: "POST", address: "/o/${id}/close" },
  ]);
  const close = { method: "POST", address: "/o/${id}/close" };
  expect(sentTo(close, "POST /api/o/7/close")).toBe(true);
  expect(sentTo(close, "POST /api/o/7/8/close")).toBe(false);
  expect(sentTo(close, "PUT /api/o/7/close")).toBe(false);

  const passed = {
    page: "/new",
    request: "POST /api/trpc/orders.create",
    label: "Save",
    marks: ["title"],
    failed: { status: "passed" },
  };
  const hook =
    'const m = useMutation(x); <input {...register("title")} /><button>Save</button>';
  const nowhere = () => [];
  expect(testsOf("a.tsx", hook, [passed], nowhere)).toEqual([passed]);
  // The same button in another form is not proof.
  expect(
    testsOf("a.tsx", hook.replace("title", "email"), [passed], nowhere),
  ).toBeUndefined();
  expect(
    testsOf("a.tsx", hook + "useMutation(y)", [passed], nowhere),
  ).toBeUndefined();
  // Two files send to this address, and this one has another button.
  const quick = 'fetch("/api/o", { method: "POST" }); <button>Add</button>';
  const other = { ...passed, request: "POST /api/o" };
  expect(testsOf("a.tsx", quick, [other], () => ["a.tsx"])).toEqual([other]);
  expect(testsOf("a.tsx", quick, [other], () => ["b.tsx"])).toBeUndefined();
});

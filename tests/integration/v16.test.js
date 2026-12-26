import { afterAll, beforeAll, expect, test } from "vitest";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import {
  graphqlName,
  graphqlOperations,
  graphqlReads,
} from "../../dist/packages/network/src/index.js";
import { measureControls } from "../../dist/packages/playwright/src/index.js";
import { execute } from "../../dist/packages/reporter/src/index.js";
import { measureFrames } from "../../dist/packages/reporter/src/probes.js";
import { bugs, document as render } from "../../benchmark/apps.mjs";

let browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser.close());

const cli = resolve("src/cli.js");
async function setup(t, pages, config = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fc-v16-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const writes = [];
  const server = createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (req.method !== "GET") {
      let body = "";
      for await (const chunk of req) body += chunk;
      writes.push({ path, body });
    }
    const page = pages[path];
    res.setHeader("content-type", page ? "text/html" : "application/json");
    if (page)
      return res.end(
        '<!doctype html><html lang="en"><title>t</title><style>button{min-width:120px;min-height:48px}</style><body><main>' +
          page +
          "</main>",
      );
    res.end(
      path === "/graphql"
        ? '{"data":{"orders":[{"name":"Order one"}]}}'
        : '[{"name":"Order one"}]',
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  writeFileSync(
    join(dir, "frontend-chaos.config.ts"),
    "export default " + JSON.stringify({ origin, ...config }),
  );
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
    const result = JSON.parse(out.stdout);
    return {
      ...result,
      code: out.code,
      find: (part) => result.items.find((i) => i.id.includes(part)),
    };
  };
  return { dir, origin, writes, pages, run, verify };
}

test("only a document made of queries counts as a GraphQL read", () => {
  const types = (text) => graphqlOperations(text)?.map((o) => o.type);
  expect(types("{ me { name } }")).toEqual(["query"]);
  expect(
    types(
      'query A($a: In = {b: "}"}) @live { me(x: "mutation {") { ...F } } # mutation B\nfragment F on User { name }',
    ),
  ).toEqual(["query", "fragment"]);
  expect(types('query A { a(text: """ } mutation """) { b } }')).toEqual([
    "query",
  ]);
  expect(types("query A { a } mutation B { b }")).toEqual([
    "query",
    "mutation",
  ]);
  for (const broken of ["query A { a", "a }", "type A { b: C }", "query A"])
    expect(graphqlOperations(broken), broken).toBeUndefined();
  const body = (query, extra) => JSON.stringify({ query, ...extra });
  expect(graphqlReads(body("query A { a }", { variables: { n: 1 } }))).toEqual([
    { name: "A", variables: { n: 1 } },
  ]);
  for (const write of [
    body("mutation A { a }"),
    body("query A { a } mutation B { b }", { operationName: "A" }),
    body("subscription A { a }"),
    "[" + body("{ a }") + "," + body("mutation { a }") + "]",
    // A stored query is only a hash, so nobody can tell what it does.
    JSON.stringify({ operationName: "A", extensions: { persistedQuery: {} } }),
    "query A { a }",
    "[]",
    "",
    null,
  ])
    expect(graphqlReads(write), String(write)).toBeUndefined();
  expect(graphqlName(body("mutation Save($a: Int) { save }"))).toBe("Save");
});

const query = `const ask=()=>fetch("/graphql",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({operationName:"Orders",query:"query Orders { orders { name } }"})}).then(r=>{if(!r.ok)throw Error("x");return r.json()})`;
const orders = (onError) =>
  `<h1>Orders</h1><button>Filter</button><div id="slot"></div><script>${query}
function load(){slot.innerHTML='<p aria-busy="true">Loading</p>';ask().then(d=>{slot.innerHTML='<ul id="orders"><li>'+d.data.orders[0].name+'</li></ul>'}).catch(()=>{${onError}})}load()</script>`;
const shown = `slot.innerHTML='<p role="alert">Could not load orders.</p>'`;

test("verify tests GraphQL queries sent as POST and still blocks mutations", async (t) => {
  const mutation = `<script>fetch("/graphql",{method:"POST",body:JSON.stringify({query:"mutation Seen { seen }"})}).catch(()=>{})</script>`;
  const app = await setup(t, {
    "/good": orders(shown),
    "/bad": orders(""),
    "/writes": orders(shown) + mutation,
  });
  const [good, bad, writes] = await Promise.all(
    ["/good", "/bad", "/writes"].map((path) => app.verify(path)),
  );
  expect(
    good.items.filter((i) => i.status !== "passed").map((i) => i.id),
  ).toEqual(["change#git"]);
  expect(good.items.map((i) => i.title)).toContain("Failed Orders");
  expect(good.code).toBe(0);
  expect(bad.code).toBe(1);
  expect(bad.find("failed-").status).toBe("broke");
  expect(writes.find("#opens").reason).toMatch(/POST \/graphql was blocked/);
  expect(app.writes.length).toBeGreaterThan(0);
  expect(app.writes.filter((w) => /mutation/.test(w.body))).toEqual([]);
}, 90000);

test("a project can name a POST that only reads", async (t) => {
  const page = `<h1>Users</h1><button>Filter</button><div id="slot"></div><script>
fetch("/api/find",{method:"POST",body:'{"q":1}'}).then(r=>{if(!r.ok)throw Error("x");return r.json()}).then(d=>{slot.innerHTML='<p id="users">'+d[0].name+'</p>'}).catch(()=>{slot.innerHTML='<p role="alert">Could not load users.</p>'})</script>`;
  const closed = await setup(t, { "/": page });
  expect((await closed.verify("/")).verdict).toBe("INCOMPLETE");
  expect(closed.writes).toEqual([]);
  const open = await setup(t, { "/": page }, { postReads: ["/api/find"] });
  const result = await open.verify("/");
  expect(result.verdict).toBe("PASS");
  expect(result.items.map((i) => i.title)).toContain("Failed POST /api/find");
}, 60000);

const tabs = (onError) => `<h1>Item</h1><div role="tablist">
<button role="tab" aria-selected="true">Details</button><button role="tab" id="two" aria-selected="false">Reviews</button></div><div id="panel">About</div><script>
two.onclick=()=>{panel.textContent="Loading";fetch("/api/reviews").then(r=>{if(!r.ok)throw Error("x");return r.json()}).then(d=>{panel.textContent=d[0].name}).catch(()=>{${onError}})}</script>`;

test("a failed request after a click advises first and fails with --strict", async (t) => {
  const app = await setup(t, {
    "/bad": tabs(""),
    "/good": tabs(
      `panel.innerHTML='<p role="alert">Could not load reviews.</p>'`,
    ),
    "/logout": `<button aria-expanded="false" onclick="fetch('/api/logout')">Sign out</button><button onclick="fetch('/api/danger')">Refund</button>`,
  });
  const [advice, strict, off, good, quiet] = await Promise.all([
    app.verify("/bad"),
    app.verify("/bad", "--strict"),
    app.verify("/bad", "--no-clicks"),
    app.verify("/good", "--strict"),
    app.verify("/logout", "--strict"),
  ]);
  expect(advice.verdict).toBe("PASS");
  expect(advice.find("click-")).toMatchObject({
    status: "look-at",
    title: "Failed GET /api/reviews after Reviews (button)",
    next: expect.stringContaining("--strict"),
  });
  expect(strict.verdict).toBe("FAIL");
  expect(strict.find("click-").reason).toContain("Repeated 2 of 2");
  expect(off.find("click-")).toBeUndefined();
  expect(good.verdict).toBe("PASS");
  expect(good.find("click-").status).toBe("passed");
  expect(quiet.find("click-")).toBeUndefined();
  // Advice from an earlier run is not a gap when the control is gone.
  app.pages["/bad"] = "<h1>Item</h1><button>Close</button>";
  const [again, strictly] = await Promise.all([
    app.verify(advice.dir.replace(".frontend-chaos/", "")),
    app.verify(strict.dir.replace(".frontend-chaos/", "")),
  ]);
  expect(again.verdict).toBe("PASS");
  expect(strictly.verdict).toBe("INCOMPLETE");
}, 90000);

const form = (submit, fields = '<input name="email" type="email" required>') =>
  `<h1>Join</h1><form id="f">${fields}<button>Send</button></form><p id="note"></p><script>
const b=f.querySelector("button"),post=()=>fetch("/api/join",{method:"POST",body:"{}"}).then(r=>{if(!r.ok)throw Error("x")});
f.onsubmit=async e=>{e.preventDefault();${submit}}</script>`;

test("simple forms are filled and nothing reaches the server", async (t) => {
  const app = await setup(t, {
    "/bad": form(
      `try{await post()}finally{note.textContent="Thanks, we got it"}`,
    ),
    "/good": form(
      `if(b.disabled)return;b.disabled=true;try{await post();note.textContent="Thanks"}catch{note.textContent="It could not be sent. Try again."}b.disabled=false`,
    ),
    "/card": form(`await post()`, '<input name="card-number" required>'),
    "/silent": form(`note.textContent="Use a company address"`),
  });
  const [bad, good, card, silent] = await Promise.all([
    app.verify("/bad", "--strict"),
    app.verify("/good", "--strict"),
    app.verify("/card", "--strict"),
    app.verify("/silent", "--strict"),
  ]);
  expect(bad.find("form-1-failed")).toMatchObject({
    status: "broke",
    reason: expect.stringContaining("success message after the save failed"),
  });
  expect(bad.find("form-1-double")).toMatchObject({
    status: "broke",
    reason: expect.stringContaining("sent 2 requests"),
  });
  expect(good.verdict).toBe("PASS");
  expect(good.find("form-1-failed").status).toBe("passed");
  expect(good.find("form-1-double").status).toBe("passed");
  expect(card.find("form-")).toBeUndefined();
  expect(silent.find("form-1").status).toBe("look-at");
  expect(silent.verdict).toBe("PASS");
  expect(app.writes).toEqual([]);
}, 90000);

const covered = (left) =>
  `<div style="position:relative;height:50px;width:260px"><button style="position:absolute;width:90px;height:40px">Pay</button><i style="position:absolute;left:${left}px;width:90px;height:40px;background:red"></i></div>`;
const component = (left) =>
  `<button>Light</button><x-pay></x-pay><script>document.querySelector("x-pay").attachShadow({mode:"open"}).innerHTML='${covered(left)}'</script>`;

test("controls in web components and iframes are measured", async (t) => {
  const page = await browser.newPage();
  t.onTestFinished(() => page.close());
  const measure = async (html) => {
    await page.setContent(html, { waitUntil: "load" });
    const g = await page.evaluate(measureControls);
    await measureFrames(page, g);
    return g;
  };
  expect((await measure(component(0))).errors).toHaveLength(1);
  const clear = await measure(component(100));
  expect(clear.errors).toEqual([]);
  expect(clear.evaluated).toBe(2);
  // Slotted content belongs to the component that shows it.
  const slotted = await measure(
    `<x-box><button>In a slot</button></x-box><script>document.querySelector("x-box").attachShadow({mode:"open"}).innerHTML='<div style="padding:9px"><slot></slot></div>'</script>`,
  );
  expect(slotted.errors).toEqual([]);
  expect(slotted.evaluated).toBe(1);

  const frame = (left) => `<iframe srcdoc='${covered(left)}'></iframe>`;
  const inside = await measure(frame(0));
  expect(inside.problems).toHaveLength(1);
  // The position is on the page, not inside the frame.
  expect(inside.problems[0].rect.x).toBeGreaterThan(8);
  expect((await measure(frame(100))).errors).toEqual([]);
  const over = await measure(
    `<div style="position:relative">${frame(100)}<b style="position:absolute;left:0;top:0;width:200px;height:100px;background:red"></b></div>`,
  );
  expect(over.problems).toMatchObject([
    { kind: "click-intercepted", confidence: "high" },
  ]);

  const app = await setup(t, { "/": component(0) });
  const [advice, strict] = await Promise.all([
    app.verify("/"),
    app.verify("/", "--strict"),
  ]);
  expect(advice.find("#desktop").status).toBe("look-at");
  expect(advice.verdict).toBe("PASS");
  expect(strict.verdict).toBe("FAIL");
}, 60000);

test("a scenario can fail one GraphQL mutation on a page that also reads", async (t) => {
  const page = (text) =>
    orders(shown) +
    `<button id="save">Save</button><p id="note"></p><script>save.onclick=()=>fetch("/graphql",{method:"POST",body:JSON.stringify({query:"mutation Save { save }"})}).then(r=>{if(!r.ok)throw Error("x");note.textContent="Saved"}).catch(()=>{note.textContent="${text}"})</script>`;
  const app = await setup(t, {
    "/good": page("The order could not be saved."),
    "/bad": page("Saved"),
  });
  const plan = (path) => ({
    name: "failed-save",
    path,
    requests: [
      {
        id: "save",
        method: "POST",
        url: "/graphql",
        graphql: "Save",
        response: { kind: "json", status: 500, body: {} },
      },
    ],
    steps: [
      { op: "wait", selector: "#orders" },
      { op: "click", selector: "#save" },
      { op: "hold", id: "save" },
      { op: "release", id: "save" },
    ],
    expect: { failedSave: "save", success: "text=Order saved" },
  });
  const good = await execute(browser, app.origin, plan("/good"));
  expect(good.status, JSON.stringify(good)).toBe("pass");
  const bad = await execute(browser, app.origin, plan("/bad"));
  expect(bad.status).toBe("fail");
  expect(app.writes.filter((w) => /mutation/.test(w.body))).toEqual([]);
}, 60000);

test("the benchmark has enough bugs and its published result is current", () => {
  expect(bugs.length).toBeGreaterThanOrEqual(20);
  expect(new Set(bugs.map((b) => b.id)).size).toBe(bugs.length);
  for (const bug of bugs)
    expect(render(bug, true), bug.id).not.toBe(render(bug, false));
  const { summary, results } = JSON.parse(
    readFileSync("benchmark/results.json", "utf8"),
  );
  expect(results.map((r) => r.id)).toEqual(bugs.map((b) => b.id));
  expect(summary.caught + summary.missed).toBe(bugs.length);
  const text = readFileSync("benchmark/results.md", "utf8");
  for (const r of results.filter((r) => !r.caught))
    expect(text).toContain(`| ${r.id} | ${r.bug} | **Missed** |`);
});

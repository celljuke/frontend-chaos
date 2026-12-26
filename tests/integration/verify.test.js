import { test, expect } from "vitest";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFile, execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const cli = resolve("src/cli.js");
const listen = (t, handler) =>
  new Promise((done) => {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1", () =>
      done("http://127.0.0.1:" + server.address().port),
    );
    t.onTestFinished(() => server.close());
  });
// A small Next.js shaped repository. Only its file names matter to Git mapping.
async function setup(t, pages, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fc-verify-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const write = (file, text) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(
      join(dir, file),
      typeof text === "string" ? text : JSON.stringify(text),
    );
  };
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args],
      { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  write("package.json", { dependencies: { next: "15" } });
  write(".gitignore", ".frontend-chaos\nnode_modules\n");
  write("app/page.tsx", "export default () => <main>Home</main>");
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "start");
  for (const [file, text] of Object.entries(files)) write(file, text);
  const api = await listen(t, (req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("content-type", "application/json");
    res.end('[{"name":"Far order"}]');
  });
  const origin = await listen(t, (req, res) => {
    const path = req.url.split("?")[0];
    if (path.startsWith("/api/")) {
      res.setHeader("content-type", "application/json");
      return res.end('[{"name":"Order one"}]');
    }
    const body = pages[path];
    if (!body) res.statusCode = 404;
    res.setHeader("content-type", "text/html");
    res.end(
      '<!doctype html><html lang="en"><title>t</title><style>button{min-width:120px;min-height:48px}</style><body><main>' +
        (body ?? "missing").replaceAll("API", api) +
        "</main>",
    );
  });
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
    const out = await run("verify", "--origin=" + origin, "--json", ...args);
    let result;
    try {
      result = JSON.parse(out.stdout);
    } catch {
      throw Error(out.stderr || out.stdout);
    }
    return {
      ...result,
      code: out.code,
      status: (title) => result.items.find((i) => i.title === title)?.status,
      item: (title) => result.items.find((i) => i.title === title),
    };
  };
  return { dir, write, git, run, verify, origin, api, pages };
}
const view = "export default () => <main>Orders</main>";
// Loads a list. The option decides what happens when the request fails.
const list = (onError, url = '"/api/orders"') =>
  `<h1>Orders</h1><button>Filter</button><div id="slot"><p aria-busy="true">Loading</p></div><script>
function load(){slot.innerHTML='<p aria-busy="true">Loading</p>';fetch(${url}).then(r=>{if(!r.ok)throw Error("x");return r.json()}).then(d=>{slot.innerHTML='<ul id="orders"><li>'+d[0].name+'</li></ul>'}).catch(()=>{${onError}})}load()</script>`;
const message = `slot.innerHTML='<div role="alert"><p>Could not load orders.</p><button onclick="load()">Try again</button></div>'`;

test("a change passes when its page handles slow and failed requests", async (t) => {
  const app = await setup(
    t,
    { "/orders": list(message) },
    {
      "app/orders/page.tsx":
        'import { List } from "@/components/list"; ' + view,
      "components/list.tsx": "export const List = () => <ul />",
    },
  );
  const r = await app.verify();
  expect(r.items.filter((i) => i.status !== "passed")).toEqual([]);
  expect(r).toMatchObject({ verdict: "PASS", code: 0, pages: ["/orders"] });
  expect(Object.keys(r.files)).toEqual([
    "app/orders/page.tsx",
    "components/list.tsx",
  ]);
  expect(r.status("Slow GET /api/orders")).toBe("passed");
  expect(r.status("Failed GET /api/orders")).toBe("passed");
  expect(existsSync(join(app.dir, r.dir, "report.html"))).toBe(true);
});
test("endless loading, a blank page and silence are told apart", async (t) => {
  const app = await setup(t, {
    "/orders": list(""),
    "/blank": list(`document.body.innerHTML=""`),
    "/quiet": list(`slot.innerHTML="<p>Orders</p>"`),
    "/none": list(`slot.innerHTML="<p>No failed orders</p>"`),
  });
  const failed = "Failed GET /api/orders";
  const [stuck, blank, quiet, none, optional] = await Promise.all([
    app.verify("/orders"),
    app.verify("/blank"),
    app.verify("/quiet"),
    app.verify("/none"),
    app.verify("/quiet", "--optional-read=/api/orders"),
  ]);
  expect(stuck).toMatchObject({ verdict: "FAIL", code: 1 });
  expect(stuck.item(failed).reason).toContain("kept loading");
  expect(blank).toMatchObject({ verdict: "FAIL", code: 1 });
  expect(blank.item(failed).reason).toContain("blank");
  expect(quiet).toMatchObject({ verdict: "FAIL", code: 1 });
  expect(quiet.item(failed).reason).toContain("no data and no error message");
  expect(none).toMatchObject({ verdict: "FAIL", code: 1 });
  expect(none.item(failed).reason).toContain("no data and no error message");
  expect(optional.status(failed)).toBe("look-at");
  expect(optional.verdict).toBe("PASS");
}, 90000);
test("queries that change per load and a separate local API are tested", async (t) => {
  const app = await setup(t, {
    "/orders": list(message, '"/api/orders?page=1&t="+performance.now()'),
    "/far": list(message, '"API/items?x=1"'),
  });
  app.write(
    "frontend-chaos.config.ts",
    "export default " +
      JSON.stringify({ origin: app.origin, allowOrigins: [app.api] }),
  );
  const r = await app.verify("/orders", "/far");
  expect(r.items.filter((i) => i.status !== "passed")).toEqual([]);
  expect(r.status("Failed GET /api/orders")).toBe("passed");
  expect(r.status("Failed GET " + app.api + "/items")).toBe("passed");
}, 60000);

const save = (guard) =>
  `<h1>New order</h1><button id="save">Save</button><p id="done" hidden>Saved</p><script>
save.onclick=()=>{${guard};fetch("/api/orders",{method:"POST"}).then(()=>{done.hidden=false})}</script>`;
const doubleClick = {
  name: "save-once",
  path: "/new",
  files: ["app/new/page.tsx"],
  requests: [
    {
      id: "save",
      url: "/api/orders",
      method: "POST",
      response: { kind: "json", body: {} },
    },
  ],
  steps: [
    { op: "doubleClick", selector: "#save" },
    { op: "hold", id: "save" },
    { op: "release", id: "save" },
    { op: "wait", selector: "#done" },
  ],
  expect: { url: "/api/orders", method: "POST", count: 1 },
};
// The same page also has to say that the save failed.
const failedSave = {
  ...doubleClick,
  name: "save-fails",
  requests: [
    {
      ...doubleClick.requests[0],
      response: { kind: "json", status: 500, body: {} },
    },
  ],
  steps: [
    { op: "click", selector: "#save" },
    { op: "hold", id: "save" },
    { op: "release", id: "save" },
  ],
  expect: { failedSave: "save", success: "#done" },
};
const honest = save("save.disabled=true").replace(
  "then(()=>{done.hidden=false})",
  `then(r=>{done.hidden=!r.ok;if(!r.ok)save.insertAdjacentHTML("afterend","<p>Could not save</p>")})`,
);
test("a save needs a failed-save test, and a false success is a FAIL", async (t) => {
  const app = await setup(
    t,
    { "/new": save("save.disabled=true") },
    {
      "app/new/page.tsx":
        'const save = () => fetch("/api/orders", { method: "POST" });',
      "chaos/once.json": doubleClick,
    },
  );
  const missing = await app.verify();
  expect(missing).toMatchObject({ verdict: "INCOMPLETE", code: 2 });
  expect(missing.item("Double click on save")).toBeUndefined();
  expect(missing.item("Failed save").reason).toContain(
    "no scenario makes that request fail",
  );

  app.write("chaos/fails.json", failedSave);
  const broken = await app.verify();
  expect(broken).toMatchObject({ verdict: "FAIL", code: 1 });
  expect(broken.item("Failed save")).toBeUndefined();
  expect(broken.item("save-fails").reason).toContain("a success message");
  expect(broken.item("save-fails").next).toContain("only after");

  app.pages["/new"] = honest;
  const fixed = await app.verify(broken.dir.split("/")[1]);
  expect(fixed).toMatchObject({ verdict: "PASS", code: 0, fixed: 1 });
}, 90000);
test("a save needs a double-click test, and the test decides", async (t) => {
  const app = await setup(
    t,
    { "/new": save("") },
    {
      "app/new/page.tsx":
        'const save = () => fetch("/api/orders", { method: "POST" });',
    },
  );
  const missing = await app.verify();
  expect(missing).toMatchObject({ verdict: "INCOMPLETE", code: 2 });
  expect(missing.item("Double click on save").reason).toContain(
    "no scenario double-clicks it",
  );

  app.write("chaos/save.json", doubleClick);
  app.write("chaos/fails.json", failedSave);
  const broken = await app.verify();
  expect(broken).toMatchObject({ verdict: "FAIL", code: 1 });
  expect(broken.item(doubleClick.name).reason).toContain(
    "Expected 1 POST /api/orders, got 2",
  );
  expect(broken.item("Double click on save")).toBeUndefined();

  app.pages["/new"] = honest;
  const fixed = await app.verify(broken.dir.split("/")[1]);
  expect(fixed).toMatchObject({ verdict: "PASS", code: 0, fixed: 2 });
  expect(fixed.item(doubleClick.name).before).toBe("broke");

  // Editing the failed test, or removing it, is not a fix. The other test is.
  app.write("chaos/save.json", { ...doubleClick, seed: 2 });
  const edited = await app.verify(broken.dir.split("/")[1]);
  expect(edited).toMatchObject({ fixed: 1 });
  expect(edited.status(doubleClick.name)).toBe("look-at");
  rmSync(join(app.dir, "chaos/save.json"));
  const dropped = await app.verify(broken.dir.split("/")[1]);
  expect(dropped.verdict).toBe("INCOMPLETE");
  expect(dropped.item(doubleClick.name).reason).toContain("not now");
}, 90000);
test("files without a page and pages without an address stay open", async (t) => {
  const app = await setup(
    t,
    { "/orders/42": "<h1>Order</h1><button>Go</button>" },
    {
      "app/orders/[id]/page.tsx": view,
      "components/orphan.tsx": view,
    },
  );
  const none = await app.verify();
  expect(none).toMatchObject({ verdict: "INCOMPLETE", code: 2, pages: [] });
  expect(none.item("components/orphan.tsx").status).toBe("not-checked");
  expect(none.item("Opens without errors").page).toBe("/orders/[id]");
  app.git("add", ".");
  app.git("checkout", "-qb", "feature");
  app.git("commit", "-qm", "work");
  const named = await app.verify("/orders/42");
  expect(named).toMatchObject({ verdict: "PASS", pages: ["/orders/42"] });
  expect(named.item("components/orphan.tsx").status).toBe("look-at");
  const missing = await app.verify("/nothing");
  expect(missing.verdict).toBe("INCOMPLETE");
  const other = await app.run("verify", "orders");
  expect(other.code).toBe(2);
}, 60000);
test("a request checklist blocks a pass until it is approved and tested", async (t) => {
  const { approveChecklist, checklistDigest, proposeChecklist, readChecklist } =
    await import("../../dist/packages/reporter/src/index.js");
  const app = await setup(
    t,
    { "/": "<h1>Orders</h1><button>Go</button>" },
    {
      "app/page.tsx": view,
    },
  );
  const titled = {
    name: "title",
    path: "/",
    steps: [],
    expect: { selector: "h1", text: "Orders" },
  };
  app.write("chaos/title.json", titled);
  const file = "chaos/request/checklist.json";
  const items = [{ id: "title", text: "The page is called Orders" }];
  const cwd = process.cwd();
  const inside = (work) => {
    process.chdir(app.dir);
    try {
      return work();
    } finally {
      process.chdir(cwd);
    }
  };
  const approve = () =>
    inside(() => approveChecklist(checklistDigest(readChecklist())));
  inside(() => proposeChecklist({ request: "Add an orders page", items }));
  const open = await app.verify();
  expect(open).toMatchObject({
    verdict: "INCOMPLETE",
    checklist: "not-approved",
  });
  expect(open.item(items[0].text).reason).toContain("No scenario");
  expect((await app.run("checklist", "approve")).code).toBe(2);

  approve();
  items[0].scenarios = ["chaos/title.json"];
  inside(() => proposeChecklist({ request: "Add an orders page", items }));
  const passed = await app.verify();
  expect(passed).toMatchObject({ verdict: "PASS", checklist: "approved" });

  app.write("chaos/title.json", {
    ...titled,
    expect: { selector: "h1", text: "All orders" },
  });
  const failed = await app.verify();
  expect(failed.verdict).toBe("FAIL");
  expect(failed.status(items[0].text)).toBe("broke");

  const list = JSON.parse(readFileSync(join(app.dir, file), "utf8"));
  list.items[0].text = "The page exists";
  app.write(file, list);
  const reworded = await app.verify();
  expect(reworded.checklist).toBe("not-approved");
}, 90000);

const hookFile = resolve("dist/packages/cli/src/stop-hook.js");
test("the stop hook asks for a pass on new UI changes, then gives up", async (t) => {
  const app = await setup(
    t,
    { "/": "<h1>Orders</h1><button>Go</button>" },
    {
      "components/old.tsx": view,
    },
  );
  const hook = (hook_event_name, extra = {}) => {
    const out = execFileSync(process.execPath, [hookFile], {
      cwd: app.dir,
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: "" },
      input: JSON.stringify({
        session_id: "../one",
        hook_event_name,
        ...extra,
      }),
    });
    return out ? JSON.parse(out) : undefined;
  };
  // Changes made before the turn are not this agent's to verify.
  expect(hook("Stop")).toBeUndefined();
  hook("UserPromptSubmit");
  expect(hook("Stop")).toBeUndefined();
  app.write("README.md", "Text");
  expect(hook("Stop")).toBeUndefined();

  app.write("app/page.tsx", view);
  expect(hook("Stop")).toMatchObject({ decision: "block" });
  // A commit does not hide the change.
  app.git("add", "app");
  app.git("commit", "-qm", "work");
  const blocked = hook("Stop");
  expect(blocked.reason).toContain("chaos_verify_change");
  const base = blocked.reason.match(/--base=(\w+)/)[1];
  rmSync(join(app.dir, "components/old.tsx"));
  const result = await app.verify("--base=" + base);
  expect(result.verdict).toBe("PASS");
  expect(hook("Stop")).toBeUndefined();

  app.write("app/page.tsx", view + "\n");
  expect(hook("Stop", { stop_hook_active: true }).decision).toBe("block");
  expect(hook("Stop", { stop_hook_active: true })).toEqual({
    systemMessage: expect.stringContaining("without a PASS"),
  });
  hook("UserPromptSubmit");
  expect(hook("Stop")).toBeUndefined();
  expect(
    execFileSync(process.execPath, [hookFile], {
      cwd: app.dir,
      input: "not json",
      encoding: "utf8",
    }),
  ).toBe("");
}, 60000);
test("setup adds and removes the stop hook without touching other hooks", async (t) => {
  const { stopHookSetup } =
    await import("../../dist/packages/cli/src/stop-setup.js");
  const app = await setup(t, {});
  const cwd = process.cwd();
  process.chdir(app.dir);
  t.onTestFinished(() => process.chdir(cwd));
  const own =
    '{\n  // mine\n  "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "mine" }] }] }\n}\n';
  app.write(".claude/settings.json", own);
  const [on] = stopHookSetup("claude", "on");
  expect(on.after).toContain("// mine");
  expect(on.after.match(/stop-hook\.js/g)).toHaveLength(2);
  app.write(on.file, on.after);
  expect(stopHookSetup("claude", "on")).toEqual([]);
  const [off] = stopHookSetup("claude", "off");
  expect(off.after).toContain('"command": "mine"');
  expect(off.after).not.toContain("stop-hook.js");
  const [codex] = stopHookSetup("codex", "on");
  expect(codex.file).toBe(".codex/hooks.json");
  expect(JSON.parse(codex.after).hooks.Stop).toHaveLength(1);
  expect(stopHookSetup("codex", "off")).toEqual([]);
});
test("agents verify through MCP and only the person approves", async (t) => {
  const wide = `<h1>Orders</h1><div style="width:300px;overflow:hidden"><button style="width:900px">A very wide button</button></div>`;
  const app = await setup(t, { "/": wide }, { "app/page.tsx": view });
  const connect = async (capabilities, answer) => {
    const client = new Client({ name: "test", version: "1" }, { capabilities });
    if (answer)
      client.setRequestHandler(ElicitRequestSchema, async (request) => {
        expect(request.params.message).toContain("The page lists orders");
        return answer;
      });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cli, "mcp"],
        cwd: app.dir,
        env: { ...process.env, CHAOS_ORIGIN: app.origin },
      }),
    );
    t.onTestFinished(() => client.close());
    return async (name, args = {}) => {
      const r = await client.callTool({
        name: "chaos_" + name,
        arguments: args,
      });
      if (r.isError) throw Error(r.content[0].text);
      const json = r.content.find((c) => c.text?.startsWith("{"));
      return {
        ...JSON.parse(json.text),
        images: r.content.filter((c) => c.type === "image").length,
      };
    };
  };
  const call = await connect({});
  expect(await call("verify_change", { plan: true })).toMatchObject({
    pages: [{ path: "/", files: ["app/page.tsx"] }],
  });
  const broken = await call("verify_change");
  expect(broken.verdict).toBe("FAIL");
  expect(broken.images).toBeGreaterThan(0);
  expect(broken.open[0].status).toBe("broke");
  app.pages["/"] = "<h1>Orders</h1><button>Small</button>";
  const fixed = await call("verify_change", { rerun: broken.dir });
  expect(fixed.verdict).toBe("PASS");
  expect(fixed.fixed).toBeGreaterThan(0);

  const list = {
    action: "propose",
    request: "Show orders",
    items: [{ id: "list", text: "The page lists orders" }],
  };
  const asked = await call("checklist", list);
  expect(asked.approved).toBe(false);
  expect(asked.next).toContain("checklist approve");
  await expect(
    call("checklist", { ...list, approval: { digest: "x", at: "now" } }),
  ).resolves.toMatchObject({ approved: false });
  const refusing = await connect({ elicitation: {} }, { action: "decline" });
  expect((await refusing("checklist", list)).approved).toBe(false);
  const willing = await connect(
    { elicitation: {} },
    { action: "accept", content: { approve: true } },
  );
  expect((await willing("checklist", list)).approved).toBe(true);
  expect((await call("verify_change")).checklist).toBe("approved");
}, 90000);

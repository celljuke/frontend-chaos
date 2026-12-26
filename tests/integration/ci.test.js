import { expect, test } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  annotations,
  compareVerify,
  verifyMarkdown,
} from "../../dist/packages/reporter/src/index.js";

const freePort = () =>
  new Promise((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
// A tiny app in its own Git repository. Its pages are read when it starts.
async function project(t) {
  const dir = mkdtempSync(join(tmpdir(), "fc-ci-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const origin = "http://127.0.0.1:" + (await freePort());
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const write = (files) => {
    for (const [name, text] of Object.entries(files))
      writeFileSync(join(dir, name), text);
    git("add", "-A");
    git(
      ...["-c", "user.name=t", "-c", "user.email=t@example.com"],
      ...["commit", "-qm", "change"],
    );
  };
  mkdirSync(join(dir, "pages"));
  git("init", "-q", "-b", "main");
  const shared = {
    ".gitignore": ".frontend-chaos\nready.txt\n",
    "frontend-chaos.config.ts":
      "export default " + JSON.stringify({ origin }) + ";\n",
    "server.mjs": `import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
if (!existsSync("ready.txt")) throw Error("Setup did not run here");
createServer((req, res) => {
  const file = "pages" + req.url + ".html";
  res.writeHead(existsSync(file) ? 200 : 404, { "content-type": "text/html" });
  res.end('<!doctype html><html lang="en"><title>t</title><style>button{width:120px;height:48px}</style><main>' + (existsSync(file) ? readFileSync(file, "utf8") : ""));
}).listen(${new URL(origin).port}, "127.0.0.1");`,
  };
  const ci = (args, env = {}) =>
    new Promise((done) =>
      execFile(
        process.execPath,
        [
          resolve("src/cli.js"),
          "ci",
          ...args,
          "--setup=echo yes > ready.txt",
          "--start=node server.mjs",
          "--wait=20",
        ],
        {
          cwd: dir,
          encoding: "utf8",
          maxBuffer: 1e7,
          env: { ...process.env, GITHUB_ACTIONS: "", ...env },
        },
        (error, stdout, stderr) =>
          done({ code: error?.code ?? 0, stdout, stderr }),
      ),
    );
  return { dir, origin, git, write, shared, ci };
}
const covered = (left) =>
  `<div style="position:relative;height:60px;width:300px"><button style="position:absolute">Save</button><i style="position:absolute;left:${left}px;width:120px;height:48px;background:#fd5"></i></div>`;
const crash = "<script>undefined.name</script>";

test("a pull request fails for a new problem and not for an old one", async (t) => {
  const app = await project(t);
  app.write({
    ...app.shared,
    "pages/orders.html": "<h1>Orders</h1><button>Filter</button>" + crash,
  });
  app.write({
    "pages/orders.html": "<h1>All orders</h1><button>Filter</button>" + crash,
  });
  const files = { summary: join(app.dir, "s.md"), output: join(app.dir, "o") };
  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_STEP_SUMMARY: files.summary,
    GITHUB_OUTPUT: files.output,
  };
  const old = await app.ci(["/orders"], env);
  expect(old.code, old.stderr).toBe(0);
  expect(old.stdout).toContain("Result for this change: PASS");
  expect(old.stdout).not.toContain("::error");
  expect(readFileSync(files.output, "utf8")).toContain("verdict=PASS");
  const summary = readFileSync(files.summary, "utf8");
  expect(summary).toContain("## Frontend Chaos · PASS");
  expect(summary).toContain("Already broken before this change (1)");
  // The old version was checked out, tested and removed again.
  expect(app.git("worktree", "list").split("\n")).toHaveLength(1);

  app.write({
    "pages/orders.html":
      "<h1>All orders</h1><button>Filter</button>" + covered(0) + crash,
  });
  const fresh = await app.ci(["/orders"], env);
  expect(fresh.code, fresh.stderr).toBe(1);
  expect(fresh.stdout).toContain("Result for this change: FAIL");
  expect(fresh.stdout).toMatch(/::error title=Frontend Chaos::\/orders/);
  const second = readFileSync(files.summary, "utf8").slice(summary.length);
  expect(second).toContain("### New problems");
  expect(second).toContain("Already broken before this change (1)");
  // Nothing keeps running afterwards.
  await expect(fetch(app.origin)).rejects.toThrow();
}, 180000);

test("ci says why it could not start", async (t) => {
  const app = await project(t);
  app.write({ ...app.shared, "pages/a.html": "<h1>A</h1>" });
  const single = await app.ci(["/a"], { GITHUB_ACTIONS: "true" });
  expect(single.code).not.toBe(0);
  expect(single.stderr).toContain("fetch-depth: 2");
  app.write({ "server.mjs": 'throw Error("No database")' });
  const broken = await app.ci(["/a"]);
  expect(broken.code).not.toBe(0);
  expect(broken.stderr).toContain("The app stopped before it answered");
  expect(broken.stderr).toContain("No database");
  const json = await app.ci(["/a", "--json"]);
  expect(json.stderr).toContain("ci does not take --json");
}, 60000);

const item = (id, status, reason) => ({
  id,
  status,
  reason,
  title: id,
  page: "/a",
  source: "built-in",
  evidence: [],
});
test("old and new problems are told apart by check and reason", () => {
  const result = (...items) => ({ items, pages: ["/a"], files: {} });
  const now = result(
    item("1", "broke", "2 controls are covered"),
    item("2", "broke", "The page went blank"),
    item("3", "broke", "It crashed"),
    item("4", "passed"),
  );
  const before = result(
    item("1", "broke", "3 controls are covered"),
    item("2", "broke", "The page kept loading"),
    item("3", "passed"),
  );
  const found = compareVerify(now, before);
  expect(found.known.map((i) => i.id)).toEqual(["1"]);
  expect(found.fresh.map((i) => i.id)).toEqual(["2", "3"]);
  expect(found.verdict).toBe("FAIL");
  expect(compareVerify(now).fresh).toHaveLength(3);
  const only = result(item("1", "broke", "x"), item("4", "not-checked", "y"));
  expect(compareVerify(only, only).verdict).toBe("INCOMPLETE");
  // Without one finished check there is no pass.
  const nothing = result(item("1", "broke", "x"));
  expect(compareVerify(nothing, nothing).verdict).toBe("INCOMPLETE");
  const unsafe = compareVerify(
    result(item("<img src=x> @team [a](b)", "broke", "50%\n::error::x")),
  );
  const text = verifyMarkdown(now, unsafe, "off");
  expect(text).not.toMatch(/<img|@team|\[a\]\(b\)/);
  expect(annotations(unsafe)[0]).toContain("50%25%0A::error::x");
  expect(annotations(unsafe)[0]).not.toContain("\n");
});

test("the action uploads evidence but never a saved session", () => {
  const action = readFileSync("action.yml", "utf8");
  expect(action).not.toContain(".frontend-chaos/session");
  expect(action).not.toMatch(/\.frontend-chaos\/?\s*$|\.frontend-chaos\/\*/m);
  // Inputs inside a script would be read as code.
  const script = action.slice(
    action.indexOf("run: |"),
    action.indexOf("- if:"),
  );
  expect(script).not.toContain("${{");
  expect(existsSync("action.yml") && readdirSync("docs")).toContain("ci.md");
});

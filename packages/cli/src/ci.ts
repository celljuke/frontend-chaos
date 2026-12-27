import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gitRef } from "@frontend-chaos/core";
import {
  annotations,
  compareVerify,
  exitCode,
  launchBrowser,
  parseBrowser,
  readableVerify,
  readProject,
  verifyMarkdown,
  type VerifyResult,
} from "@frontend-chaos/reporter";
import { guessProject } from "./scan.js";

const own = [
  "start",
  "setup",
  "wait",
  "base",
  "origin",
  "browser",
  "no-baseline",
  "require-complete",
  "install-browser",
];
const git = (...args: string[]) => {
  try {
    return (
      execFileSync("git", args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || undefined
    );
  } catch {
    return;
  }
};
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const answers = (origin: string) =>
  fetch(origin, { redirect: "manual", signal: AbortSignal.timeout(5000) }).then(
    async (r) => {
      await r.body?.cancel();
      return true;
    },
    // A certificate that Node does not know still means that a server is there.
    (e) => /CERT|SELF_SIGNED|ISSUER/.test(String(e?.cause?.code)),
  );

function setUp(command: string, cwd: string) {
  console.error("Setup: " + command);
  // The result goes to standard output, so everything else goes elsewhere.
  execFileSync(command, {
    cwd,
    shell: true,
    stdio: ["ignore", 2, 2],
  } as object);
}
async function startApp(
  command: string,
  cwd: string,
  origin: string,
  seconds: number,
  log: string,
) {
  if (await answers(origin))
    throw Error(
      "Something already answers at " +
        origin +
        ". Stop it, or leave out --start to test it.",
    );
  const out = openSync(log, "w");
  const app = spawn(command, {
    cwd,
    shell: true,
    // Its own group, so that stopping it also stops what it started.
    detached: process.platform !== "win32",
    stdio: ["ignore", out, out],
  });
  closeSync(out);
  let ended = false;
  app.on("exit", () => (ended = true));
  app.on("error", () => (ended = true));
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    if (await answers(origin)) return app;
    if (ended) break;
    await pause(500);
  }
  await stopApp(app, origin);
  throw Error(
    (ended
      ? "The app stopped before it answered at "
      : "The app did not answer within " + seconds + " seconds at ") +
      origin +
      ". The end of its output:\n\n" +
      readFileSync(log, "utf8").slice(-2000),
  );
}
async function stopApp(app: ChildProcess | undefined, origin: string) {
  if (!app?.pid) return;
  const { pid } = app;
  const signal = (name: NodeJS.Signals) => {
    try {
      if (process.platform === "win32")
        execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
          stdio: "ignore",
        });
      else process.kill(-pid, name);
    } catch {
      /* It has already stopped. */
    }
  };
  signal("SIGTERM");
  for (let i = 0; i < 20; i++) {
    if (!(await answers(origin))) return;
    await pause(250);
    if (i === 12) signal("SIGKILL");
  }
}
function verify(cli: string, args: string[]) {
  return new Promise<VerifyResult>((done, fail) => {
    const child = spawn(process.execPath, [cli, "verify", "--json", ...args], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    let text = "";
    child.stdout.setEncoding("utf8").on("data", (part) => (text += part));
    child.on("error", fail);
    child.on("close", () => {
      try {
        done(JSON.parse(text));
      } catch {
        fail(Error("verify did not finish. Its message is above."));
      }
    });
  });
}
// The commit that a pull request or a push is compared with.
function findBase(name?: string) {
  if (name && !gitRef.test(name))
    throw Error("Expected a branch name or commit, got " + name);
  // On GitHub a pull request is checked out merged into its target branch.
  const base = name
    ? git("merge-base", "HEAD", name)
    : process.env.GITHUB_ACTIONS
      ? git("rev-parse", "--verify", "HEAD^1")
      : undefined;
  if (!base && (name || process.env.GITHUB_ACTIONS))
    throw Error(
      "The version before this change is not in the checkout. Set fetch-depth: 2 for actions/checkout" +
        (name ? ", or 0 when you name a base." : "."),
    );
  return base;
}

export async function ci(root: string, args: string[]) {
  const flags = new Map<string, string>();
  const rest: string[] = [];
  for (const arg of args) {
    const [, key, value = ""] = arg.match(/^--([\w-]+)(?:=([^]*))?$/) ?? [];
    if (!key || !own.includes(key)) rest.push(arg);
    else if (flags.has(key)) throw Error("Duplicate option --" + key);
    else flags.set(key, value);
  }
  for (const no of ["json", "plan", "from"])
    if (rest.some((a) => a === "--" + no || a.startsWith("--" + no + "=")))
      throw Error("ci does not take --" + no);
  if (rest.some((a) => /^(?:\.frontend-chaos\/)?verify-/.test(a)))
    throw Error("ci always starts a new check. Name pages, not a result.");
  const seconds = Number(flags.get("wait") || 120);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 1800)
    throw Error("Expected --wait as a number of seconds up to 1800");
  const project = readProject() ?? guessProject(flags.get("origin"));
  const origin = new URL(flags.get("origin") || project.origin).origin;
  const start = flags.get("start"),
    setup = flags.get("setup");
  const engine = parseBrowser(flags.get("browser") || undefined);
  const base = findBase(flags.get("base"));
  if (flags.has("install-browser")) {
    const pw = dirname(
      createRequire(import.meta.url).resolve("playwright/package.json"),
    );
    const install = (...options: string[]) =>
      execFileSync(
        process.execPath,
        [join(pw, "cli.js"), "install", ...options, engine],
        { stdio: ["ignore", 2, 2] },
      );
    install();
    // System packages can take minutes, and most machines have them already.
    if (process.platform === "linux")
      try {
        await (await launchBrowser({}, engine)).close();
      } catch {
        install("--with-deps");
      }
  }
  const cli = join(root, "src/cli.js");
  const shared = [
    ...(base ? ["--base=" + base] : []),
    ...(flags.get("origin") ? ["--origin=" + origin] : []),
  ];
  mkdirSync(".frontend-chaos", { recursive: true, mode: 0o700 });
  if (setup) setUp(setup, process.cwd());
  let app: ChildProcess | undefined;
  const stop = async () => {
    const old = app;
    app = undefined;
    await stopApp(old, origin);
  };
  const interrupted = () => void stop().finally(() => process.exit(130));
  process.once("SIGINT", interrupted).once("SIGTERM", interrupted);
  let now: VerifyResult, before: VerifyResult | undefined;
  let baseline: Parameters<typeof verifyMarkdown>[2] = "same";
  try {
    if (start)
      app = await startApp(
        start,
        process.cwd(),
        origin,
        seconds,
        ".frontend-chaos/app.log",
      );
    // With nothing changed in this folder, the start page shows that the app
    // still works. The change may be in another folder that it uses.
    const unchanged =
      base &&
      !rest.some((a) => a.startsWith("/")) &&
      !git("diff", "--name-only", "--relative", base, "--");
    now = await verify(cli, [
      ...(unchanged ? [project.startPath ?? "/"] : []),
      ...rest,
      ...shared,
      // Nobody waits in front of the screen here, so test more of a busy page.
      ...(rest.some((a) => a.startsWith("--max-reads="))
        ? []
        : ["--max-reads=20"]),
      ...(flags.get("browser") ? ["--browser=" + engine] : []),
    ]);
    await stop();
    // Only a failure needs the old version, so most runs stay short.
    if (now.items.some((i) => i.status === "broke")) {
      if (!start || !base || flags.has("no-baseline")) baseline = "off";
      else
        try {
          console.error("Testing the version before the change");
          const tree = join(mkdtempSync(join(tmpdir(), "fc-base-")), "app");
          execFileSync("git", ["worktree", "add", "--detach", tree, base], {
            stdio: ["ignore", 2, 2],
          });
          try {
            const cwd = join(tree, git("rev-parse", "--show-prefix") ?? "");
            if (setup) setUp(setup, cwd);
            app = await startApp(
              start,
              cwd,
              origin,
              seconds,
              ".frontend-chaos/app-before.log",
            );
            before = await verify(cli, [
              "--from=" + now.dir + "/plan.json",
              ...now.pages.filter((p) => !rest.includes(p)),
              ...shared,
            ]);
            baseline = "compared";
          } finally {
            await stop();
            git("worktree", "remove", "--force", tree);
          }
        } catch (error) {
          baseline = "failed";
          console.error(error instanceof Error ? error.message : error);
        }
    }
  } finally {
    await stop();
    process.off("SIGINT", interrupted).off("SIGTERM", interrupted);
  }
  const found = compareVerify(now, before);
  const summary = verifyMarkdown(now, found, baseline);
  writeFileSync(now.dir + "/summary.md", summary);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      "verdict=" + found.verdict + "\nreport=" + now.dir + "\n",
    );
  console.log(readableVerify(now));
  if (found.known.length)
    console.log(
      "\n" +
        found.known.length +
        " of these broke before this change as well: " +
        found.known.map((i) => i.id).join(", "),
    );
  console.log("\nResult for this change: " + found.verdict);
  if (process.env.GITHUB_ACTIONS)
    for (const text of annotations(found)) console.log(text);
  // By default only something that broke stops a pull request.
  process.exitCode =
    found.verdict === "INCOMPLETE" && !flags.has("require-complete")
      ? 0
      : exitCode[found.verdict];
}

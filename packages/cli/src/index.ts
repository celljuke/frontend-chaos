#!/usr/bin/env node
import { campaign } from "@frontend-chaos/reporter";
import { explore, problemOf } from "@frontend-chaos/core";
import { readFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@frontend-chaos/playground";
import {
  execute,
  launchBrowser,
  readProject,
  verifyProject,
  compare,
  json,
  description,
  catalog,
  affected,
  replayData,
  load,
  save,
  spec,
} from "@frontend-chaos/reporter";
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const args = process.argv.slice(2);
const [command, arg, extra] = args.filter((a) => !a.startsWith("--"));
const usage = `frontend-chaos verify [PATH...] [--base=REF] [--ready=SELECTOR] [--error-marker=SELECTOR] [--loading=SELECTOR] [--auth] [--optional-read=PATH] [--scenario=FILE]
  [--checklist=FILE] [--max-pages=N] [--max-reads=N] [--only] [--strict] [--no-clicks] [--no-accessibility] [--browser=chromium|firefox|webkit] [--from=FILE] [--origin=URL] [--storage-state=FILE] [--plan] [--json] | verify verify-ID
frontend-chaos ci [PATH...] [--start=COMMAND] [--setup=COMMAND] [--wait=SECONDS] [--base=REF] [--no-baseline] [--require-complete] [--install-browser] [any verify option]
frontend-chaos checklist [show|approve] [FILE]
frontend-chaos demo [--json] | serve | init [--cursor-mode=natural|explicit|automatic] [--stop-hook=on|off] [--app=apps/web] [--write-config] [--dry-run] [--yes] [--origin=URL] [--agent=all] [--skip-browser] [--no-mcp] | init [agents|claude|cursor|codex|all] | mcp
frontend-chaos login [PATH] [--replace] [--verify=PROTECTED_PATH --ready=SELECTOR | --manual] | logout
frontend-chaos scan [PATH] [--auth|--storage-state=FILE] [--ready=SELECTOR] [--profiles=desktop,mobile,expand,rtl,zoom] [--widths=auto|320,640,768,820,1024]
  [--trpc=PROCEDURE|--graphql=OPERATION|--api=PATH] [--endpoint=PATH] [--slow=MS] [--expect=SELECTOR --text=VALUE]
  [--screenshot] [--mask=SELECTOR] [--timeout=MS] [--ready-failure-limit=N] [--json] [--plan] [--from=FILE] [--compare=.frontend-chaos/scan-ID] [--origin=URL]
frontend-chaos scan [--changed] [--depth=quick|standard|deep|mobile|tablet|desktop] [--height=PX] [--max-probes=N] [--repeat=N] [--keyboard] [--virtualized] [--window-screenshots] [--max-rows=N] [--controls-only] [--browser=chromium|firefox|webkit] [--fault=503] [--failures=N] [--loading=SELECTOR] [--error-marker=SELECTOR]
frontend-chaos investigate SCAN[:CHECK:NUMBER] | reproduce SCAN | verify SCAN | export SCAN [OUT.spec.mjs] [--standalone] | clean --days=N [--apply]
frontend-chaos explore MATRIX.json [ORIGIN] [--plan] [--baseline=.frontend-chaos/explore-ID]
frontend-chaos doctor [--agent=CLIENT] [--offline] [--json]
frontend-chaos update [--agent=CLIENT] [--dry-run] [--latest] [--refresh-mcp] [--cursor-mode=natural|explicit|automatic] [--stop-hook=on|off]
frontend-chaos check FILE | schema | list DIR | diff DIR [BASE]
frontend-chaos run FILE [ORIGIN] [--trace] [--screenshot] | replay RUN_DIR [ORIGIN] [--screenshot]
frontend-chaos suite DIR [ORIGIN] [--diff=HEAD] [--trace] [--summary]
frontend-chaos compare BEFORE_DIR AFTER_DIR | report RUN_DIR [--summary] | export FILE OUT.spec.mjs [--standalone]`;
async function main() {
  if (!command || ["help", "--help", "-h"].includes(command))
    return console.log(usage);
  if (["scan", "login", "logout"].includes(command)) {
    if (args.includes("--help")) return console.log(usage);
    return (await import("./scan.js")).workflow(command, args.slice(1));
  }
  // "verify scan-ID" repeats an earlier scan. Everything else checks the change.
  if (
    command === "verify" &&
    !/^(?:\.frontend-chaos\/)?scan-[\w-]+(?::|$)/.test(arg ?? "")
  )
    return (await import("./verify.js")).verify(args.slice(1));
  if (command === "ci")
    return (await import("./ci.js")).ci(root, process.argv.slice(3));
  if (command === "checklist")
    return (await import("./verify.js")).checklist(args.slice(1));
  if (
    ["investigate", "reproduce", "verify", "clean"].includes(command) ||
    (["export", "report", "compare"].includes(command) &&
      /^(?:\.frontend-chaos\/)?scan-[\w-]+$/.test(arg))
  )
    return (await import("./review.js")).review(command, args.slice(1));
  if (command === "mcp") return (await import("@frontend-chaos/mcp")).start();
  if (command === "serve") {
    console.log("Playground: " + (await serve(4173)).origin);
    return;
  }
  if (command === "doctor" || command === "update") {
    const { maintain } = await import("./maintenance.js");
    return maintain(root, command, args.slice(1));
  }
  if (command === "init") {
    const { initialize } = await import("./init.js");
    return initialize(root, args.slice(1));
  }
  if (command === "check") return console.log("Valid: " + load(arg).name);
  if (command === "schema") return console.log(json(description()));
  if (command === "list")
    return console.log(
      json(
        catalog(arg).map(({ file, plan }) => ({
          file,
          name: plan.name,
          files: plan.files,
        })),
      ),
    );
  if (command === "diff")
    return console.log(json(affected(catalog(arg), extra)));
  if (command === "compare") {
    if (!arg || !extra) throw Error(usage);
    return console.log(json(compare(arg, extra)));
  }
  if (command === "report")
    return console.log(readFileSync(join(arg, "report.json"), "utf8"));
  if (command === "export") {
    if (!extra?.endsWith(".spec.mjs")) throw Error(usage);
    save(extra, spec(load(arg), args.includes("--standalone")));
    return console.log("Created " + extra);
  }
  if (command === "explore" && args.includes("--plan"))
    return console.log(json(explore(JSON.parse(readFileSync(arg, "utf8")))));
  if (!["explore", "demo", "run", "replay", "suite"].includes(command))
    throw Error(usage);
  const project = command === "demo" ? undefined : readProject();
  const configured = project
    ? (await verifyProject(project)).origin
    : undefined;
  if (configured && extra && extra.replace(/\/$/, "") !== configured)
    throw Error("Origin differs from frontend-chaos.config.ts");
  if (!project && !extra && command !== "demo" && command !== "replay")
    throw Error("Supply an origin or create frontend-chaos.config.ts");
  const browser = await launchBrowser();
  let server;
  try {
    if (command === "explore") {
      const result = await campaign(
        browser,
        configured ?? extra,
        JSON.parse(readFileSync(arg, "utf8")),
        {
          project,
          baseline: args.find((a) => a.startsWith("--baseline="))?.slice(11),
        },
      );
      console.log(json(result));
      process.exitCode =
        result.status === "pass" ? 0 : result.status === "fail" ? 1 : 2;
      return;
    }
    const demo = command === "demo";
    const replay = command === "replay" ? replayData(arg) : null;
    if (demo) server = await serve();
    const origin = server?.origin ?? configured ?? extra ?? replay?.origin;
    let entries = demo
      ? catalog(join(root, "skills/frontend-chaos/scenarios"))
      : command === "suite"
        ? catalog(arg)
        : [{ file: arg, plan: replay?.scenario ?? load(arg) }];
    const diff = args.find((a) => a.startsWith("--diff="));
    let selection: ReturnType<typeof affected> | undefined;
    if (diff) {
      if (command !== "suite") throw Error(usage);
      selection = affected(entries, diff.slice(7));
      entries = entries.filter((e) => selection?.selected.includes(e.file));
    }
    const reports = [];
    for (const { plan } of entries) {
      const result = await execute(browser, origin, plan, {
        project,
        trace: args.includes("--trace"),
        screenshot: args.includes("--screenshot"),
      });
      reports.push(result);
      if (demo && plan.name === "race-broken") {
        if (result.status !== "fail" || result.actual !== "Paris")
          process.exitCode = 2;
      } else
        process.exitCode = Math.max(
          Number(process.exitCode || 0),
          { pass: 0, fail: 1, error: 2 }[result.status],
        );
    }
    if (!reports.length) process.exitCode = 2;
    if (demo && !args.includes("--json"))
      console.log((await import("./demo.js")).readableDemo(reports));
    else
      console.log(
        json(command === "suite" || demo ? { selection, reports } : reports[0]),
      );
    if (args.includes("--summary") && process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        "## Frontend Chaos\n" +
          reports.map((r) => "- " + r.name + " — " + r.status).join("\n") +
          "\nUnmapped files: " +
          (selection?.unmapped.length ?? 0) +
          "\n",
      );
  } finally {
    server?.close();
    await browser.close();
  }
}
main().catch((e) => {
  console.error(problemOf(e));
  process.exitCode = 2;
});

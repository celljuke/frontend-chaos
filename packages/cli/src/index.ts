#!/usr/bin/env node
import {
  readFileSync,
  writeFileSync,
  existsSync,
  cpSync,
  appendFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { serve } from "@frontend-chaos/playground";
import {
  execute,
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
const usage = `frontend-chaos demo | serve | init [agents|claude|cursor|codex|all] | mcp
frontend-chaos check FILE | schema | list DIR | diff DIR [BASE]
frontend-chaos run FILE ORIGIN [--trace] | replay RUN_DIR [ORIGIN]
frontend-chaos suite DIR ORIGIN [--diff=HEAD] [--trace] [--summary]
frontend-chaos report RUN_DIR | export FILE OUT.spec.mjs [--standalone]`;
async function main() {
  if (!command || ["help", "--help", "-h"].includes(command))
    return console.log(usage);
  if (command === "mcp") return (await import("@frontend-chaos/mcp")).start();
  if (command === "serve") {
    console.log("Playground: " + (await serve(4173)).origin);
    return;
  }
  if (command === "init") {
    const agents =
      arg === "all"
        ? ["agents", "claude", "cursor"]
        : [arg === "codex" ? "agents" : (arg ?? "agents")];
    for (const agent of agents) {
      if (!["agents", "claude", "cursor"].includes(agent)) throw Error(usage);
      const target = join("." + agent, "skills", "frontend-chaos");
      if (existsSync(target)) {
        if (arg === "all") {
          console.log("Skipped " + target);
          continue;
        }
        throw Error("Already exists: " + target);
      }
      cpSync(join(root, "skills/frontend-chaos"), target, {
        recursive: true,
        force: false,
        errorOnExist: true,
      });
      if (agent === "claude") {
        const alias = join(".claude", "skills", "chaos");
        if (!existsSync(alias)) {
          cpSync(target, alias, {
            recursive: true,
            force: false,
            errorOnExist: true,
          });
          const path = join(alias, "SKILL.md");
          writeFileSync(
            path,
            readFileSync(path, "utf8").replace(
              "name: frontend-chaos",
              "name: chaos\ndisable-model-invocation: true",
            ),
          );
        }
      }
      console.log("Installed " + target);
    }
    return;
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
  if (command === "report")
    return console.log(readFileSync(join(arg, "report.json"), "utf8"));
  if (command === "export") {
    if (!extra?.endsWith(".spec.mjs")) throw Error(usage);
    save(extra, spec(load(arg), args.includes("--standalone")));
    return console.log("Created " + extra);
  }
  if (!["demo", "run", "replay", "suite"].includes(command)) throw Error(usage);
  const browser = await chromium.launch();
  let server;
  try {
    const demo = command === "demo";
    const replay = command === "replay" ? replayData(arg) : null;
    if (demo) server = await serve();
    const origin = server?.origin ?? extra ?? replay?.origin;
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
        trace: args.includes("--trace"),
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
  console.error(e.message);
  process.exitCode = 2;
});

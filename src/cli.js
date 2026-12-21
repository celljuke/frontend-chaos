#!/usr/bin/env node
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  cpSync,
  existsSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { chromium } from "playwright";
import { parseScenario, localOrigin, runScenario } from "./index.js";
import { serve } from "../demo/server.js";

const [command, arg, extra] = process.argv.slice(2);
const load = (file) => parseScenario(JSON.parse(readFileSync(file, "utf8")));
const json = (data) => JSON.stringify(data, null, 2) + "\n";
const save = (file, data) =>
  writeFileSync(file, data, { flag: "wx", mode: 0o600 });
const root = fileURLToPath(new URL("../", import.meta.url));
const usage = `frontend-chaos demo | serve | init [agents|claude|cursor]
frontend-chaos check scenario.json
frontend-chaos run scenario.json http://localhost:3000
frontend-chaos replay .frontend-chaos/<run> [origin]
frontend-chaos export scenario.json output.spec.mjs`;
async function execute(browser, origin, scenario) {
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    mkdirSync(".frontend-chaos", { recursive: true, mode: 0o700 });
    const dir = mkdtempSync(join(".frontend-chaos", scenario.name + "-"));
    save(join(dir, "scenario.json"), json(scenario));
    const result = await runScenario(page, origin, scenario);
    const report = { ...result, origin, dir, browser: browser.version() };
    if (result.status !== "pass")
      await page
        .screenshot({ path: join(dir, "screen.png"), timeout: 3000 })
        .catch(() => {
          report.screenshotUnavailable = true;
        });
    save(join(dir, "report.json"), json(report));
    console.log(json(report));
    return report;
  } finally {
    await page.close();
  }
}
async function main() {
  if (!command || ["help", "--help", "-h"].includes(command))
    return console.log(usage);
  if (command === "serve") {
    const server = await serve(4173);
    console.log("Playground: " + server.origin);
    return;
  }
  if (command === "init") {
    const agent = arg ?? "agents";
    if (!["agents", "claude", "cursor"].includes(agent)) throw Error(usage);
    const target = join("." + agent, "skills", "frontend-chaos");
    if (existsSync(target)) throw Error("Already exists: " + target);
    cpSync(join(root, "skills/frontend-chaos"), target, {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
    return console.log("Installed " + target);
  }
  if (command === "check") return console.log("Valid: " + load(arg).name);
  if (command === "export") {
    const scenario = load(arg);
    if (!extra?.endsWith(".spec.mjs")) throw Error(usage);
    save(
      extra,
      `import {test,expect} from '@playwright/test'
import {runScenario} from 'frontend-chaos'
test.use({serviceWorkers:'block'})
const scenario = ${json(scenario)}
test(scenario.name,async ({page})=>{
 const report=await runScenario(page,process.env.CHAOS_ORIGIN || 'http://127.0.0.1:4173',scenario)
 expect(report.status,JSON.stringify(report)).toBe('pass')
})
`,
    );
    return console.log("Created " + extra);
  }
  if (!["demo", "run", "replay"].includes(command)) throw Error(usage);
  const browser = await chromium.launch();
  try {
    if (command === "demo") {
      const server = await serve();
      try {
        const dir = join(root, "scenarios");
        for (const file of readdirSync(dir).filter((f) =>
          f.endsWith(".json"),
        )) {
          const result = await execute(
            browser,
            server.origin,
            load(join(dir, file)),
          );
          if (
            result.name === "race-broken"
              ? result.status !== "fail" || result.actual !== "Paris"
              : result.status !== "pass"
          )
            process.exitCode = 1;
        }
        if (!process.exitCode)
          console.log(
            "Demo verified: race-broken reproduced the expected stale Paris result. All controls passed.",
          );
      } finally {
        server.close();
      }
    } else {
      const replay = command === "replay";
      const scenario = load(replay ? join(arg, "scenario.json") : arg);
      const origin = localOrigin(
        extra ??
          (replay
            ? JSON.parse(readFileSync(join(arg, "report.json"), "utf8")).origin
            : ""),
      );
      const result = await execute(browser, origin, scenario);
      process.exitCode = { pass: 0, fail: 1, error: 2 }[result.status];
    }
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 2;
});

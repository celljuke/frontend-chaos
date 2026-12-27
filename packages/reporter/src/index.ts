export * from "./login.js";
export { installBrowser, launchBrowser, parseBrowser } from "./browser.js";
export { checkPath } from "./check-path.js";
import { isRead, observations, observe } from "@frontend-chaos/network";
import { maskedScreenshot } from "./privacy.js";
import {
  createLocalPage,
  navigationHint,
  type ProjectConfig,
} from "./project.js";
export {
  readProject,
  createLoginPage,
  createVerificationPage,
  scopedState,
  detectNext,
  navigationHint,
  verifyProject,
  configFile,
  type ProjectConfig,
} from "./project.js";
import { readable } from "./readable.js";
import { comparison, findings } from "./visual.js";
import { suggest } from "@frontend-chaos/core";
import { lstatSync } from "node:fs";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { parseScenario, schema } from "@frontend-chaos/core";
import {
  runScenario,
  localOrigin,
  type Report,
} from "@frontend-chaos/playwright";
import type { Page, Browser } from "playwright";
import { z } from "zod/v4";
export const json = (x: unknown) => JSON.stringify(x, null, 2) + "\n";
export const load = (file: string) =>
  parseScenario(JSON.parse(readFileSync(file, "utf8")));
export const save = (file: string, data: string | Uint8Array) =>
  writeFileSync(file, data, { flag: "wx", mode: 0o600 });
export const description = () => z.toJSONSchema(schema, { io: "input" });
export const digest = (x: unknown) =>
  createHash("sha256").update(json(x)).digest("hex");
export function newDir(name: string) {
  if (lstatSync(".frontend-chaos", { throwIfNoEntry: false })?.isSymbolicLink())
    throw Error("Refusing linked evidence directory");
  mkdirSync(".frontend-chaos", { recursive: true, mode: 0o700 });
  return mkdtempSync(join(".frontend-chaos", name + "-"));
}
export async function pageFor(
  browser: Browser,
  origin: string,
  project?: ProjectConfig,
) {
  if (project) {
    if (project.origin.replace(/\/$/, "") !== origin.replace(/\/$/, ""))
      throw Error("Project origin mismatch");
    return createLocalPage(browser, project);
  }
  const base = localOrigin(origin);
  const page = await browser.newPage({ serviceWorkers: "block" });
  const ctx = page.context();
  const seen = observe(page, base);
  observations.set(page, seen);
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    if (!req.url().startsWith(base + "/") || !isRead(req)) {
      seen.block(
        req,
        req.url().startsWith(base + "/") ? "write" : "cross-origin",
      );
      return route.abort();
    }
    try {
      const res = await route.fetch({ maxRedirects: 0, timeout: 15000 });
      if (res.status() >= 300 && res.status() < 400 && res.status() !== 304) {
        seen.block(req, "redirect");
        return route.abort();
      }
      await route.fulfill({ response: res });
    } catch {
      if (!page.isClosed()) seen.block(req, "failed");
      await route.abort().catch(() => {});
    }
  });
  await ctx.routeWebSocket("**/*", (ws) => {
    seen.socket(ws.url());
    return ws.close();
  });
  return page;
}
export async function evidence(page: Page, dir: string, mask: string[]) {
  save(
    join(dir, "screen.png"),
    await maskedScreenshot(page, mask, { timeout: 3000 }),
  );
}
type SavedReport = Report & {
  schemaVersion: number;
  code: string;
  origin: string;
  dir: string;
  browser: string;
  fingerprint: string;
  seed: number;
  screenshot?: boolean;
};
export function render(report: SavedReport) {
  const escape = (s: string) =>
    s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return (
    '<!doctype html><meta charset="utf-8"><title>Frontend Chaos</title><style>body{font:18px system-ui;background:#101624;color:#eef4ff;max-width:940px;margin:6vh auto;padding:20px}b{color:#6de3c4}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#1a2335;padding:24px;font-size:15px}img{max-width:100%}</style><b>FRONTEND CHAOS</b><h1>' +
    escape(report.name + " / " + report.status) +
    "</h1>" +
    (report.screenshot ? '<img src="screen.png" alt="Browser evidence">' : "") +
    findings(report) +
    "<pre>" +
    escape(json(report)) +
    "</pre>"
  );
}
export async function execute(
  browser: Browser,
  origin: string,
  input: unknown,
  {
    trace = false,
    screenshot = false,
    project,
    captureOnFailure = true,
  }: {
    captureOnFailure?: boolean;
    trace?: boolean;
    screenshot?: boolean;
    project?: ProjectConfig;
  } = {},
) {
  const plan = parseScenario(input);
  if (project?.storageState && trace)
    throw Error("Tracing is disabled with storageState");
  const setting = project?.screenshots ?? "failures";
  const page = await pageFor(browser, origin, project);
  try {
    if (trace && plan.mask.length)
      throw Error("Tracing is incompatible with screenshot masking");
    const dir = newDir(plan.name);
    save(join(dir, "scenario.json"), json(plan));
    if (trace)
      await page
        .context()
        .tracing.start({ screenshots: setting !== "off", snapshots: true });
    const result = await runScenario(page, origin, plan);
    if (result.status === "error" && navigationHint(page))
      result.error = navigationHint(page)!;
    const report: SavedReport = {
      schemaVersion: 1,
      ...result,
      code: { pass: "OK", fail: "MISMATCH", error: "INCOMPLETE" }[
        result.status
      ],
      origin,
      dir,
      browser: browser.version(),
      fingerprint: digest(plan),
      seed: plan.seed,
    };
    if (
      setting !== "off" &&
      (screenshot ||
        setting === "all" ||
        (captureOnFailure && result.status !== "pass"))
    )
      await evidence(page, dir, plan.mask).then(
        () => (report.screenshot = true),
        () => (report.screenshot = false),
      );
    if (trace)
      await page.context().tracing.stop({ path: join(dir, "trace.zip") });
    save(join(dir, "report.json"), json(report));
    save(join(dir, "report.html"), render(report));
    return report;
  } finally {
    await page.close();
  }
}
export function replayData(dir: string) {
  const scenario = load(join(dir, "scenario.json"));
  const report = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
  if (report.fingerprint && digest(scenario) !== report.fingerprint)
    throw Error("Saved scenario changed. Use run instead.");
  return { scenario, origin: report.origin };
}
export function compare(before: string, after: string) {
  const a = replayData(before).scenario,
    b = replayData(after).scenario;
  const fingerprint = digest(a);
  if (fingerprint !== digest(b))
    throw Error(
      "Comparison requires identical scenarios, including assertions and masks.",
    );
  const { html, ...statuses } = comparison(before, after, a.name, fingerprint);
  const file = join(newDir("comparison"), "comparison.html");
  save(file, html);
  return { file, fingerprint, ...statuses };
}
export function spec(
  input: unknown,
  standalone = false,
  authenticated = false,
) {
  const plan = parseScenario(input);
  const direct = standalone && !authenticated ? readable(plan) : undefined;
  if (direct) return direct;
  const sources = standalone
    ? readFileSync(new URL("../../../standalone.mjs", import.meta.url), "utf8")
    : "";
  return `import {test,expect} from '@playwright/test'
${standalone ? sources : "import {runScenario as executePlan} from 'frontend-chaos'"}
${authenticated ? "if(!process.env.CHAOS_STORAGE_STATE) throw Error('Set CHAOS_STORAGE_STATE for this authenticated test')" : ""}
test.use({serviceWorkers:'block'${authenticated ? ",storageState:process.env.CHAOS_STORAGE_STATE" : ""}})
const scenario=JSON.parse(String.raw\`${json(plan)
    .replaceAll("\`", "\\u0060")
    .replaceAll("$" + "{", "\\u0024{")}\`)
test(scenario.name,async ({page,baseURL})=>{
 const report=await executePlan(page,process.env.CHAOS_ORIGIN || process.env.BASE_URL || baseURL || 'http://127.0.0.1:4173',scenario)
 expect(report.status,JSON.stringify(report)).toBe('pass')
})
`;
}
export function catalog(dir: string) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".json"))
    .map((e) => ({ file: join(dir, e.name), plan: load(join(dir, e.name)) }));
}
export function affected(entries: ReturnType<typeof catalog>, ref = "HEAD") {
  if (!/^[\w][\w./-]*$/.test(ref))
    throw Error("Expected a branch name or commit");
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" }).split("\0").filter(Boolean);
  const base = ref === "HEAD" ? ref : git("merge-base", "HEAD", ref)[0].trim();
  const files = [
    ...new Set([
      ...git("diff", "--name-only", "--relative", "-z", base, "--"),
      ...git("ls-files", "--others", "--exclude-standard", "-z"),
    ]),
  ].filter((f) => !f.startsWith(".frontend-chaos/"));
  const suggestions = [];
  for (const file of files) {
    if (!/\.(?:[cm]?[jt]sx?|vue|svelte|css|scss)$/i.test(file)) continue;
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info?.isFile() || info.size > 512000) continue;
    const checks = suggest(readFileSync(file, "utf8"));
    if (checks.length) suggestions.push({ file, checks });
  }
  const matches = (e: ReturnType<typeof catalog>[number], f: string) =>
    e.plan.files.some((x) => (x.endsWith("/") ? f.startsWith(x) : x === f)) ||
    e.file.replace(/^\.\//, "") === f;
  return {
    files,
    suggestions,
    selected: entries
      .filter((e) => files.some((f) => matches(e, f)))
      .map((e) => e.file),
    unmapped: files.filter((f) => !entries.some((e) => matches(e, f))),
  };
}
export {
  closeups,
  imageLine,
  scanImages,
  type ShownImage,
  scan,
  scanProject,
  type ProgressHandler,
} from "./scan.js";
export { hidePrivate } from "./privacy.js";
export { readableScan } from "./scan-report.js";
export { compareRow } from "./diagnosis.js";

export { explainScroll } from "./triage.js";

export { campaign } from "./campaign.js";

export {
  verifyChange,
  planVerify,
  shortFiles,
  readResult,
  judge,
  exitCode,
  type VerifyResult,
  type VerifyItem,
} from "./verify.js";
export { readableVerify } from "./verify-report.js";
export { annotations, compareVerify, verifyMarkdown } from "./ci-report.js";
export {
  approveChecklist,
  checklistDigest,
  checklistFile,
  checklistText,
  isApproved,
  proposeChecklist,
  readChecklist,
} from "./checklist.js";

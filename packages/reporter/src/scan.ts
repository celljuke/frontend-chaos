import type { Browser, Page } from "playwright";
import { planScan, type ScanInput } from "@frontend-chaos/core";
import { inspect, stress, summarize } from "@frontend-chaos/playwright";
import { join } from "node:path";
import {
  createLocalPage,
  navigationHint,
  verifyProject,
  type ProjectConfig,
} from "./project.js";
import { watchRead } from "./recovery.js";
import { newDir, save, json } from "./index.js";
import { renderScan } from "./scan-report.js";

type Check = ReturnType<typeof planScan>["checks"][number];
type Status = "pass" | "review" | "confirmed" | "incomplete";
export type Row = {
  name: string;
  width: number;
  status: Status;
  detail: string;
  image?: string;
  before?: string;
  injected?: boolean;
  counts?: Record<string, number>;
  groups?: number;
  viewport?: ReturnType<typeof summarize>["viewport"];
  newClips?: number;
  examples?: { kind: string; selector: string; count: number }[];
  repeatImage?: string;
};
export type ScanReport = { dir: string; rows: Row[]; status: Status };
const settle = async (page: Page) =>
  page.evaluate(async () => {
    await Promise.race([
      document.fonts.ready,
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]);
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
    );
  });
async function picture(
  page: Page,
  dir: string,
  name: string,
  input: ScanInput,
) {
  if (!input.screenshot) return;
  const file = name + ".png";
  const mask = (input.mask ?? []).map((s) => page.locator(s));
  for (const locator of mask) if (!(await locator.count())) throw Error("mask");
  await page.screenshot({ path: join(dir, file), mask, timeout: 5000 });
  return file;
}
async function attempt(
  browser: Browser,
  project: ProjectConfig,
  dir: string,
  input: ScanInput,
  check: Check,
  repeat = false,
) {
  const fault = check.name === "retry-503";
  const slow = check.name === "slow" ? input.slowMs : undefined;
  const row: Row = {
    name: check.name,
    width: check.width,
    status: "incomplete",
    detail: "Could not open a fresh browser context.",
  };
  const page = await createLocalPage(browser, project);
  const timeout = input.timeoutMs ?? 15000;
  page.setDefaultTimeout(timeout);
  const url = new URL(input.path, project.origin);
  try {
    await page.setViewportSize({ width: check.width, height: 800 });
    const read =
      input.trpc || input.graphql || input.api
        ? await watchRead(page, url.origin, input, fault, slow)
        : undefined;
    row.detail =
      "Navigation failed. Start the local app and use a direct path.";
    const response = await page.goto(url.href, {
      waitUntil: "domcontentloaded",
      timeout,
    });
    if (!response?.ok()) {
      row.detail =
        "Page returned HTTP " + (response?.status() ?? "unknown") + ".";
      return { row };
    }
    row.detail =
      "Ready marker missing. Check hydration, the selector and the session.";
    if (read) {
      const ok = await read.success;
      if (fault) row.injected = read.injected();
      if (!ok) {
        row.detail =
          fault && row.injected
            ? "503 sent. No matching successful retry observed within the time limit."
            : "No matching successful GET observed. Check the operation, endpoint and request method.";
        return { row };
      }
    }
    await page
      .locator(input.ready ?? "body")
      .first()
      .waitFor({ state: "visible" });
    if (
      !input.ready &&
      !(await page.evaluate(
        () =>
          !!document.body.innerText.trim() ||
          !!document.querySelector("button,input,canvas,img,svg,video"),
      ))
    ) {
      row.detail = "Empty page. Supply a ready selector after hydration.";
      return { row };
    }
    await settle(page);
    const current = new URL(page.url());
    if (current.origin !== url.origin || current.pathname !== url.pathname) {
      row.detail = "Page changed routes. Check sign-in and the requested path.";
      return { row };
    }
    if (input.ready && !(await page.locator(input.ready).first().isVisible()))
      return { row };
    if (input.expect && !check.stress) {
      row.detail = "Expected element missing after the ready marker.";
      const target = page.locator(input.expect);
      await target.waitFor({ state: "visible" });
      const actual = (await target.innerText()).trim();
      if (actual !== input.text) {
        row.detail = "Text assertion mismatch. Reproduction required.";
        row.image = await picture(
          page,
          dir,
          check.name + (repeat ? "-repeat" : ""),
          input,
        );
        row.status = "review";
        return { row, mismatch: actual };
      }
    }
    if (fault || slow) {
      row.detail = "Could not capture recovery evidence.";
      row.image = await picture(page, dir, check.name, input);
      row.status = "pass";
      row.detail = slow
        ? "The matched GET succeeded after a " +
          slow +
          " ms delay and the ready marker was visible."
        : "Injected one HTTP 503. A matching GET succeeded and the ready marker was visible.";
      return { row };
    }
    const root = page.locator("body");
    row.detail =
      "Could not inspect the page or capture evidence. Check screenshot masks.";
    if (check.stress) {
      row.before = await picture(page, dir, check.name + "-before", input);
      await page.evaluate(markClips, "before");
      await root.evaluate(stress, check.stress);
      await settle(page);
      row.newClips = await page.evaluate(markClips, "after");
    }
    const issues = await root.evaluate(inspect);
    const summary = summarize(issues);
    row.groups = summary.groups.length;
    const byGroup = new Map(issues.map((i) => [i.group, i]));
    row.examples = [...summary.groups]
      .sort(
        (a, b) =>
          Number(b.severity === "error") - Number(a.severity === "error") ||
          b.count - a.count,
      )
      .slice(0, 5)
      .map((g) => {
        const issue =
          issues.find(
            (i) =>
              i.group === g.id && i.target === g.target && i.kind === g.kind,
          ) ?? byGroup.get(g.id)!;
        return {
          kind: g.kind,
          selector: (issue.location ?? ":scope").replace(":scope", "body"),
          count: g.count,
        };
      });
    row.viewport = summary.viewport;
    row.counts = {};
    for (const issue of issues)
      row.counts[issue.kind] = (row.counts[issue.kind] ?? 0) + 1;
    row.image = await picture(page, dir, check.name, input);
    row.status = issues.length ? "review" : "pass";
    row.detail = issues.length
      ? issues.length +
        " measurements in " +
        row.groups +
        " groups. Review affected containers."
      : "No layout findings.";
    return { row };
  } catch {
    if (navigationHint(page)) row.detail = navigationHint(page)!;
    if (row.injected)
      row.detail = "503 sent and matching GET succeeded. " + row.detail;
    return { row };
  } finally {
    await page.close().catch(() => {});
  }
}

// Compare the same DOM nodes instead of unrelated runs or CSS label strings.
function markClips(phase: string) {
  const key = Symbol.for("frontend-chaos.clip-snapshot");
  const state = window as unknown as Record<symbol, Map<Element, number>>;
  if (phase === "before") state[key] = new Map();
  const previous = state[key];
  if (!previous) throw Error("Page replaced during layout check");
  let added = 0;
  for (const el of [document.body, ...document.body.querySelectorAll("*")]) {
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    const css = getComputedStyle(el);
    const single =
      el instanceof HTMLInputElement &&
      ["text", "search", "url", "email", "password", "tel", "number"].includes(
        el.type,
      );
    const x =
      !single &&
      el.clientWidth &&
      ["clip", "hidden"].includes(css.overflowX) &&
      el.scrollWidth > el.clientWidth + 1;
    const y =
      el.clientHeight &&
      ["clip", "hidden"].includes(css.overflowY) &&
      el.scrollHeight > el.clientHeight + 1;
    const bits = (x ? 1 : 0) | (y ? 2 : 0);
    if (phase === "before") previous.set(el, bits);
    else if (previous.has(el) && bits & ~previous.get(el)!) added++;
  }
  if (phase === "after") delete state[key];
  return added;
}
export async function scanProject(config: ProjectConfig, input: ScanInput) {
  const project = input.auth
    ? { ...config, storageState: ".frontend-chaos/session/state.json" }
    : config;
  if (project.storageState && !input.ready)
    throw Error("Use a visible signed-in ready selector with saved state.");
  try {
    await verifyProject(project);
  } catch (error) {
    if (
      input.auth &&
      error instanceof Error &&
      /storageState|session/.test(error.message)
    )
      throw Error(
        "No usable session for this origin. Run frontend-chaos login with a disposable account. Use --replace to refresh an existing session.",
      );
    throw error;
  }
  return project;
}
export async function scan(
  browser: Browser,
  config: ProjectConfig,
  raw: unknown,
) {
  const { input, checks } = planScan(raw);
  const project = await scanProject(config, input);
  const dir = newDir("scan");
  const rows: Row[] = [];
  for (const check of checks) {
    const result = await attempt(browser, project, dir, input, check);
    const row = result.row;
    if (result.mismatch !== undefined) {
      const again = await attempt(browser, project, dir, input, check, true);
      row.repeatImage = again.row.image;
      if (again.mismatch === result.mismatch) {
        row.status = "confirmed";
        row.detail =
          "The declared text assertion failed identically in two fresh contexts.";
      } else
        row.detail =
          "The text mismatch did not repeat identically. Investigate timing.";
    }
    rows.push(row);
  }
  const status = rows.some((r) => r.status === "incomplete")
    ? "incomplete"
    : rows.some((r) => r.status === "confirmed")
      ? "confirmed"
      : rows.some((r) => r.status === "review")
        ? "review"
        : "pass";
  const report: ScanReport = { dir, rows, status };
  save(join(dir, "report.json"), json(report));
  save(join(dir, "report.html"), renderScan(report));
  return report;
}

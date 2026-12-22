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
import { diagnose, readBaseline, compareRow } from "./diagnosis.js";
import { newDir, save, json, digest } from "./index.js";
import {
  mediaWidths,
  boundaries,
  measureControls,
  geometrySpec,
} from "./responsive.js";
import { renderScan } from "./scan-report.js";

import { annotate, controlMap } from "./annotations.js";
import { focusAudit, virtualAudit, readyAssets } from "./probes.js";
type Check = ReturnType<typeof planScan>["checks"][number];
type Status = "pass" | "review" | "confirmed" | "incomplete";
export type Row = {
  height?: number;
  annotated?: string;
  pair?: string;
  crops?: string[];
  pairedCrops?: string[];
  assets?: Awaited<ReturnType<typeof readyAssets>>;
  keyboard?: Awaited<ReturnType<typeof focusAudit>>;
  list?: Awaited<ReturnType<typeof virtualAudit>>;
  network?: ReturnType<Awaited<ReturnType<typeof watchRead>>["timeline"]>;
  reproduction?: { attempts: number; matches: number; result: string };
  causes?: { cause: string; fix: string; count: number }[];
  changes?: {
    added: string[];
    retained: string[];
    cleared: string[];
    missing: string[];
  };
  mode?: string;
  geometry?: ReturnType<typeof measureControls>;
  name: string;
  width: number;
  status: Status;
  detail: string;
  image?: string;
  priorImage?: string;
  priorMarkers?: { rect?: { x: number; y: number; w: number; h: number } }[];
  before?: string;
  injected?: boolean;
  counts?: Record<string, number>;
  groups?: number;
  viewport?: ReturnType<typeof summarize>["viewport"];
  newClips?: number;
  findings?: (ReturnType<typeof diagnose>[number] & { change?: string })[];
  comparison?: string;
  missing?: string[];
  examples?: { kind: string; selector: string; count: number }[];
  repeatImage?: string;
};
export type ScanReport = {
  regression?: string;
  standalone?: string;
  transitions?: string[];
  breakpoints?: number[];
  fingerprint?: string;
  baseline?: string;
  dir: string;
  rows: Row[];
  status: Status;
};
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
  mask.push(
    page.locator("input,textarea,[contenteditable=true],[data-chaos-private]"),
  );
  const bytes = input.controlsOnly
    ? await page
        .evaluate(() => ({
          width: innerWidth,
          height: innerHeight,
          rects: [
            ...document.querySelectorAll(
              "button,a[href],input,select,textarea,[role=button]",
            ),
          ]
            .filter((e) =>
              e.checkVisibility({
                checkOpacity: true,
                checkVisibilityCSS: true,
              }),
            )
            .map((e) => {
              const r = e.getBoundingClientRect();
              return { x: r.x, y: r.y, w: r.width, h: r.height };
            }),
        }))
        .then((v) => controlMap(v.width, v.height, v.rects))
    : await page.screenshot({
        mask,
        animations: "disabled",
        caret: "hide",
        timeout: 5000,
      });
  for (const locator of mask.slice(0, -1))
    if (!(await locator.count())) throw Error("mask disappeared");
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(dir, file), bytes, { flag: "wx", mode: 0o600 });
  return file;
}
async function attempt(
  browser: Browser,
  project: ProjectConfig,
  dir: string,
  input: ScanInput,
  check: Check,
  repeat = 0,
  discover = false,
) {
  const fault = check.name.startsWith("retry-");
  const slow = check.name === "slow" ? input.slowMs : undefined;
  const height =
    input.height ??
    (check.stress === "short" ||
    (input.depth === "mobile" && check.width >= 640)
      ? 375
      : 800);
  const captureName = check.name + (repeat ? "-repeat-" + repeat : "");
  const row: Row = {
    height,
    name: check.name,
    mode: check.stress,
    width: check.width,
    status: "incomplete",
    detail: "Could not open a fresh browser context.",
  };
  const page = await createLocalPage(browser, project);
  const timeout = input.timeoutMs ?? 15000;
  page.setDefaultTimeout(timeout);
  const url = new URL(input.path, project.origin);
  try {
    await page.setViewportSize({ width: check.width, height });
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
      await read.record(ok ? "response" : "timeout", ok?.status());
      row.network = read.timeline();
      if (fault) row.injected = read.injected();
      if (!ok) {
        row.detail =
          fault && row.injected
            ? "Fault sent. No matching successful retry observed within the time limit."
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
    row.assets = await page.evaluate(readyAssets, 2000);
    if (read) {
      await read.record("settled");
      row.network = read.timeline();
    }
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
        row.image = await picture(page, dir, captureName, input);
        row.status = "review";
        return { row, mismatch: actual };
      }
    }
    if (fault || slow) {
      row.detail = "Could not capture recovery evidence.";
      row.image = await picture(page, dir, captureName, input);
      row.status = "pass";
      row.detail = slow
        ? "The matched GET succeeded after a " +
          slow +
          " ms delay and the ready marker was visible."
        : input.fault || input.failures
          ? "Injected " +
            (input.fault ?? 503) +
            " × " +
            (input.failures ?? 1) +
            ". Matching retry succeeded and page ready."
          : "Injected one HTTP 503. A matching GET succeeded and the ready marker was visible.";
      return { row };
    }
    const points = discover ? await page.evaluate(mediaWidths) : undefined;
    const root = page.locator("body");
    row.detail =
      "Could not inspect the page or capture evidence. Check screenshot masks.";
    if (check.stress) {
      row.before = await picture(page, dir, captureName + "-before", input);
      await page.evaluate(markClips);
      await root.evaluate(stress, check.stress);
      await settle(page);
      row.assets = await page.evaluate(readyAssets, 2000);
    }
    const issues = await root.evaluate(
      inspect,
      check.stress ? ("stress" as const) : true,
    );
    const intentional = new Set(
      issues
        .filter((issue) => issue.evidence?.intentional)
        .map((issue) => (issue.location ?? ":scope").replace(":scope", "body")),
    );
    row.findings = diagnose(issues).sort(
      (a, b) =>
        Number(intentional.has(a.selector)) -
        Number(intentional.has(b.selector)),
    );
    if (check.stress)
      row.newClips = new Set(
        issues.filter((i) => i.evidence?.fresh).map((i) => i.location),
      ).size;
    const summary = summarize(issues);
    row.groups = summary.groups.length;
    row.examples = row.findings
      .slice(0, 5)
      .map(({ kind, selector, count }) => ({ kind, selector, count }));
    row.viewport = summary.viewport;
    row.counts = {};
    for (const issue of issues)
      row.counts[issue.kind] = (row.counts[issue.kind] ?? 0) + 1;
    row.image = await picture(page, dir, captureName, input);
    row.geometry = await page.evaluate(measureControls);
    if (input.virtualized)
      row.list = await virtualAudit(page, input.maxRows ?? 50);
    if (input.keyboard) row.keyboard = await focusAudit(page, input.activation);
    const groups = new Map<
      string,
      { cause: string; fix: string; count: number }
    >();
    for (const { cause, fix } of row.geometry.problems) {
      const group = groups.get(cause) ?? { cause, fix, count: 0 };
      group.count++;
      groups.set(cause, group);
    }
    row.causes = [...groups.values()].sort((a, b) => b.count - a.count);
    const advisory = issues.filter((i) => i.evidence?.intentional);
    for (const item of advisory) {
      const reason = item.evidence!.intentional!;
      row.geometry.suppressed[reason] =
        (row.geometry.suppressed[reason] ?? 0) + 1;
    }
    row.status =
      issues.length > advisory.length ||
      row.keyboard?.issues.length ||
      row.list?.issues.length ||
      row.assets.failed ||
      row.assets.pending ||
      !row.assets.stable ||
      row.geometry.errors.length
        ? "review"
        : "pass";
    row.detail = issues.length
      ? issues.length +
        " measurements in " +
        row.groups +
        " groups. Review affected containers."
      : row.geometry.errors.length
        ? "Review control geometry."
        : "No layout findings.";
    if (
      row.status === "review" &&
      !issues.length &&
      !row.geometry.errors.length
    )
      row.detail = "Review readiness, focus or list evidence.";
    return { row, points };
  } catch {
    if (navigationHint(page)) row.detail = navigationHint(page)!;
    if (row.injected) row.detail = "Fault injected. " + row.detail;
    return { row };
  } finally {
    await page.close().catch(() => {});
  }
}

// Compare the same DOM nodes instead of unrelated runs or CSS label strings.
function markClips() {
  const key = Symbol.for("frontend-chaos.clip-snapshot");
  const state = window as unknown as Record<symbol, Map<Element, number>>;
  state[key] = new Map();
  const previous = state[key];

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
    previous.set(el, bits);
  }
}
export async function scanProject(config: ProjectConfig, input: ScanInput) {
  const project = input.auth
    ? { ...config, storageState: ".frontend-chaos/session/state.json" }
    : config;
  if (project.storageState && input.activation)
    throw Error("Use an anonymous synthetic fixture for dialog activation.");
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
  baseline?: string,
) {
  const { input, checks, automatic } = planScan(raw);
  let breakpoints: number[] | undefined;
  const project = await scanProject(config, input);
  const fingerprint = digest({
    layoutVersion: 3,
    origin: project.origin,
    session: project.storageState,
    input,
  });
  const prior = baseline ? readBaseline(baseline, fingerprint) : undefined;
  const dir = newDir("scan");
  const rows: Row[] = [];
  let budget = input.maxProbes ?? (input.depth === "deep" ? 10 : 0);
  const transitions = new Set<string>();
  if (prior && !automatic) {
    for (const previous of prior
      .filter(
        (r) =>
          /^normal-[0-9]+$/.test(r.name) && r.width >= 240 && r.width <= 3840,
      )
      .slice(0, 40)) {
      if (
        !checks.some((c) => c.name === previous.name) &&
        previous.name === "normal-" + previous.width
      )
        checks.push({
          name: previous.name,
          width: previous.width,
          stress: undefined,
        });
    }
  }
  for (const check of checks) {
    const result = await attempt(
      browser,
      project,
      dir,
      input,
      check,
      0,
      automatic && breakpoints === undefined,
    );
    if (result.points) {
      breakpoints = result.points;
      const widths = boundaries(breakpoints);
      const modes = input.profiles ?? ["desktop"];
      // Revisit prior responsive widths even if a repair removed a media rule.
      for (const previous of prior ?? [])
        if (
          /^(normal|zoom|rtl|expand)-[0-9]+$/.test(previous.name) &&
          previous.width >= 240 &&
          previous.width <= 1921 &&
          !widths.includes(previous.width) &&
          widths.length < 36
        )
          widths.push(previous.width);
      for (const width of widths)
        for (const profile of modes) {
          const stress =
            profile === "desktop" || profile === "mobile" ? undefined : profile;
          if (!checks.some((c) => c.width === width && c.stress === stress))
            checks.push({
              name: (stress ?? "normal") + "-" + width,
              width,
              stress,
            });
        }
    }
    const row = result.row;
    if (result.mismatch !== undefined) {
      const again = await attempt(browser, project, dir, input, check, 1);
      row.repeatImage = again.row.image;
      if (again.mismatch === result.mismatch) {
        row.status = "confirmed";
        row.detail =
          "The declared text assertion failed identically in two fresh contexts.";
      } else
        row.detail =
          "The text mismatch did not repeat identically. Investigate timing.";
    }
    if (row.geometry) {
      const signature = (r: Row) =>
        JSON.stringify([
          r.geometry?.problems.map((p) => [
            p.id,
            p.kind,
            p.receiver,
            p.centerIntercepted,
          ]),
          r.findings?.map((f) => [f.kind, f.selector]),
          r.status,
        ]);
      const repeat =
        input.repeat ??
        (row.geometry.problems.some((p) => p.confidence === "high") ? 2 : 1);
      if (repeat > 1) {
        let matches = 1,
          failed = false;
        for (let i = 1; i < repeat; i++) {
          const next = await attempt(browser, project, dir, input, check, i);
          row.repeatImage ??= next.row.image;
          if (next.row.status === "incomplete") failed = true;
          else if (signature(row) === signature(next.row)) matches++;
        }
        row.reproduction = {
          attempts: repeat,
          matches,
          result: failed
            ? "incomplete"
            : matches !== repeat
              ? "intermittent"
              : row.status === "pass"
                ? "passed"
                : "reproduced",
        };
        if (failed) row.status = "incomplete";
        else if (matches !== repeat) row.status = "review";
        else if (row.geometry.problems.some((p) => p.confidence === "high"))
          row.status = "confirmed";
      }
    }
    const old = prior?.find((r) => r.name === row.name);
    if (prior && baseline) {
      row.comparison = compareRow(row, old);
      if (
        old?.image === check.name + ".png" &&
        row.image &&
        old.width === row.width
      ) {
        row.priorImage = "../" + baseline.split("/")[1] + "/" + old.image;
        row.priorMarkers = old.findings
          ?.slice(0, 5)
          .map(({ rect }) => ({ rect }));
      }
    }
    if (
      row.network &&
      row.status === "pass" &&
      row.network.events.some(
        (e) => e.stage === "settled" && (e.loading || e.error),
      )
    ) {
      row.status = "review";
      row.detail +=
        " Loading or error marker still visible at the settled sample.";
    }
    if (row.image && row.geometry) annotate(dir, row, old?.geometry?.problems);
    rows.push(row);
    if (
      check === checks.at(-1) &&
      (input.depth === "deep" || input.maxProbes)
    ) {
      const ordered = rows
        .filter((r) => r.geometry && !r.mode && r.status !== "incomplete")
        .sort((a, b) => a.width - b.width);
      for (let i = 1; i < ordered.length; i++) {
        const a = ordered[i - 1],
          b = ordered[i];
        if (
          (a.status === "pass") === (b.status === "pass") ||
          a.height !== b.height
        )
          continue;
        const w = Math.floor((a.width + b.width) / 2);
        if (b.width - a.width === 1)
          transitions.add(a.width + " → " + b.width + "px");
        else if (
          budget > 0 &&
          !checks.some((c) => c.width === w && !c.stress)
        ) {
          budget--;
          checks.push({ name: "normal-" + w, width: w, stress: undefined });
        }
      }
    }
  }
  const status = rows.some((r) => r.status === "incomplete")
    ? "incomplete"
    : rows.some((r) => r.status === "confirmed")
      ? "confirmed"
      : rows.some((r) => r.status === "review")
        ? "review"
        : "pass";
  const report: ScanReport = {
    transitions: [...transitions],
    dir,
    rows,
    status,
    fingerprint,
    baseline,
    breakpoints,
  };
  const source = geometrySpec(
    rows,
    input,
    project.origin,
    !!project.storageState,
  );
  if (source) {
    report.regression = "geometry.spec.mjs.txt";
    save(join(dir, report.regression), source);
    for (const standalone of [true, false])
      save(
        join(dir, (standalone ? "standalone" : "geometry") + ".spec.ts.txt"),
        geometrySpec(
          rows,
          input,
          project.origin,
          !!project.storageState,
          standalone,
          true,
        )!,
      );
    report.standalone = "standalone.spec.mjs.txt";
    save(
      join(dir, report.standalone),
      geometrySpec(rows, input, project.origin, !!project.storageState, true)!,
    );
  }
  if (!input.path.includes("?") && !input.api?.includes("?") && !input.text)
    save(join(dir, "plan.json"), json(input));
  save(join(dir, "report.json"), json(report));
  save(join(dir, "report.html"), renderScan(report));
  return report;
}

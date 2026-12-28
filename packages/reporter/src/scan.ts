import {
  isRead,
  observations,
  procedures,
  type Observed,
} from "@frontend-chaos/network";
import { applyCoverage, mergeRuntime } from "./coverage.js";
import { hidePrivate, maskedScreenshot } from "./privacy.js";
import type { Browser, Page } from "playwright";
import { planScan, type ScanInput } from "@frontend-chaos/core";
import { inspect, stress, summarize } from "@frontend-chaos/playwright";
import { renameSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createLocalPage,
  navigationHint,
  verifyProject,
  type ProjectConfig,
} from "./project.js";
import {
  compareLoads,
  commonText,
  failTogether,
  busySelector,
  pageText,
  watchRead,
  type FailureUi,
  type PageText,
} from "./recovery.js";
import { diagnose, readBaseline, compareRow } from "./diagnosis.js";
import { newDir, save, json, digest } from "./index.js";
import {
  mediaWidths,
  boundaries,
  measureControls,
  geometrySpec,
} from "./responsive.js";
import { renderScan } from "./scan-report.js";

import {
  annotationFont,
  annotate,
  controlMap,
  windowMap,
} from "./annotations.js";
import {
  focusAudit,
  focusKey,
  virtualAudit,
  readyAssets,
  measureFrames,
  unmeasuredAreas,
} from "./probes.js";
type Check = ReturnType<typeof planScan>["checks"][number];
type Status = "pass" | "review" | "confirmed" | "incomplete";
export type ScanProgress = {
  dir: string;
  completed: number;
  total: number;
  check: string;
  attempt: number;
};
export type ProgressHandler = (event: ScanProgress) => void | Promise<void>;
export type Row = {
  // Blocked requests, exceptions and errors observed while the page loaded.
  runtime?: Observed;
  confirmedErrors?: string[];
  unmeasured?: ReturnType<typeof unmeasuredAreas>;
  controlsStatus?: Status;
  windowFiles?: {
    file: string;
    offset: number;
    index: number;
    attempt: number;
    map?: string;
    image?: string;
  }[];
  // The page also reads with POST, so an exported test must let that through.
  postReads?: boolean;
  trpcReads?: string[];
  recovery?: string;
  // Set when an injected failure was never retried.
  failure?: FailureUi;
  readiness?: {
    reason:
      "missing" | "hidden" | "disappeared" | "redirect" | "invalid" | "timeout";
    matches: number;
    timeoutMs: number;
  };
  height?: number;
  annotated?: string;
  pair?: string;
  crops?: string[];
  pairedCrops?: string[];
  assets?: Awaited<ReturnType<typeof readyAssets>>;
  keyboard?: Awaited<ReturnType<typeof focusAudit>>;
  list?: Awaited<ReturnType<typeof virtualAudit>>;
  network?: ReturnType<Awaited<ReturnType<typeof watchRead>>["timeline"]>;
  reproduction?: {
    controlMatches?: number[];
    differences?: string[];
    explanation?: string;
    layoutChanges?: string[];
    attempts: number;
    matches: number;
    result: string;
  };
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
import { triage } from "./triage.js";
export type ScanReport = {
  summary?: ReturnType<typeof triage>["summary"];
  defects?: ReturnType<typeof triage>["defects"];
  controlGroups?: ReturnType<typeof groupControls>;
  stopped?: { reason: string; skipped: number };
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
  const bytes = input.controlsOnly
    ? await controlOutline(page)
    : await render(page, input);
  save(join(dir, file), bytes);
  return file;
}
const render = (page: Page, input: ScanInput) =>
  maskedScreenshot(page, input.mask ?? [], {
    animations: "disabled",
    caret: "hide",
    timeout: 5000,
  });
const controlOutline = (page: Page) =>
  page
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
    .then((v) => controlMap(v.width, v.height, v.rects));
// When a page reads through tRPC GETs, its POSTs are mutations such as presence
// or mark as seen. The page did not wait for one to get its data, so list it for
// review. Without such GETs a POST may be a read, and stays incomplete.
const backgroundWrite = (
  b: NonNullable<Observed["blocked"]>[number],
  origin: string,
  input: ScanInput,
) =>
  b.reason === "write" &&
  b.method === "POST" &&
  b.target.startsWith("/") &&
  procedures(new URL(b.target, origin), input.trpc ? input.endpoint : undefined)
    .length > 0;
async function attempt(
  browser: Browser,
  project: ProjectConfig,
  dir: string,
  input: ScanInput,
  check: Check,
  repeat = 0,
  discover = false,
  // Hold an image in memory until the check is confirmed or a repair is shown.
  hold?: "failures" | "always",
  reference?: PageText,
) {
  const persistent = check.name.startsWith("fails-");
  const fault = persistent || check.name.startsWith("retry-");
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
  const observedReads = new Set<string>();
  let held: Buffer | undefined;
  const keep = async () => {
    // A missing image must not change the verdict of an automatic capture.
    held = await render(page, input).catch(() => undefined);
  };
  page.on("request", (req) => {
    if (req.method() === "POST" && isRead(req, project.postReads))
      row.postReads = true;
    if (req.method() !== "GET") return;
    const target = new URL(req.url());
    if (target.origin !== url.origin) return;
    for (const name of procedures(
      target,
      input.trpc ? input.endpoint : undefined,
    ))
      if (observedReads.size < 64) observedReads.add(name);
  });
  try {
    await page.setViewportSize({ width: check.width, height });
    const read =
      input.trpc || input.graphql || input.api
        ? await watchRead(
            page,
            url.origin,
            input,
            fault,
            slow,
            persistent,
            reference,
          )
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
      if (response?.status() === 401)
        row.detail +=
          " Sign in or refresh the session with frontend-chaos login --replace.";
      if (response?.status() === 403)
        row.detail += " Check the account permissions for this route.";
      return { row };
    }
    row.detail =
      "Ready marker missing. Check hydration, the selector and the session.";
    if (read && persistent) {
      const failure = await read.afterRetries();
      await read.record("retries-ended");
      row.network = read.timeline();
      row.injected = read.injected();
      if (!failure) {
        row.detail =
          "No matching request was sent. Check the operation, endpoint and request method.";
        return { row };
      }
      row.failure = failure;
      const current = new URL(page.url());
      if (current.origin !== url.origin || current.pathname !== url.pathname) {
        row.status = "review";
        row.detail =
          "The page moved to another route after the request kept failing.";
        return { row };
      }
      if (reference)
        Object.assign(
          failure,
          compareLoads(
            reference,
            await read.text(),
            !!input.ready &&
              !(await page
                .locator(input.ready)
                .filter({ visible: true })
                .count()),
            !!input.errorMarker,
          ),
        );
      else failure.data = "unknown";
      if (failure.lines?.length)
        // Not enumerable, so that it never gets into a saved report.
        Object.defineProperty(failure, "message", {
          value: hidePrivate(failure.lines[0]).slice(0, 120),
        });
      if (read.together()) failure.together = read.together();
      // Page text is only needed for the comparison. Keep it out of the report.
      delete failure.lines;
      Object.assign(row, judgeFailure(failure, row.network.retries));
      row.image = await picture(page, dir, captureName, input);
      if (hold && failure.defect) await keep();
      return { row, held };
    }
    if (read) {
      const { ok, failure } = await read.outcome();
      await read.record(ok ? "response" : "timeout", ok?.status());
      row.network = read.timeline();
      if (fault) row.injected = read.injected();
      if (failure) row.failure = failure;
      if (failure?.kind === "error-shown") {
        row.image = await picture(page, dir, captureName, input);
        row.status = "pass";
        row.recovery = "error-shown";
        row.detail =
          "The failed request was not retried and the page showed an error message" +
          (failure.lines?.length ? " · " + failure.lines[0] : "") +
          ".";
        return { row };
      }
      if (!ok && failure && row.injected && !/empty|partial/.test(check.name)) {
        row.status = "pass";
        row.recovery = "not-retried";
        row.detail =
          "The page stopped after " +
          row.network.attempts +
          (row.network.attempts === 1 ? " attempt" : " attempts") +
          ", so there was no recovery to check. The check " +
          check.name.replace("retry-", "fails-") +
          " covers what it shows then.";
        return { row };
      }
      if (!ok) {
        row.detail =
          fault && row.injected
            ? "Fault sent. No matching successful retry observed within the time limit."
            : "No matching successful request observed. Check the operation, endpoint and request method.";
        return { row };
      }
    }
    const markers = page.locator(input.ready ?? "body");
    const ready = markers.filter({ visible: true }).first();
    async function unavailable(disappeared = false) {
      const matches = await markers.count().catch(() => -1);
      const current = new URL(page.url());
      const reason =
        current.origin !== url.origin || current.pathname !== url.pathname
          ? "redirect"
          : matches < 0
            ? "invalid"
            : disappeared
              ? "disappeared"
              : !matches
                ? "missing"
                : (await ready.isVisible().catch(() => false))
                  ? "timeout"
                  : "hidden";
      row.readiness = {
        reason,
        matches: Math.max(0, matches),
        timeoutMs: timeout,
      };
      row.detail = {
        redirect: "Page changed routes. Check the session and protected path.",
        invalid:
          "Ready selector could not be evaluated. Check selector syntax and page availability.",
        disappeared:
          "Ready marker disappeared during settling. Choose a persistent marker.",
        missing:
          "No ready matches within " +
          timeout +
          " ms. Check hydration and empty states.",
        hidden:
          matches +
          " ready matches, all hidden after " +
          timeout +
          " ms. Choose a marker visible at " +
          check.width +
          "px.",
        timeout: "Ready marker changed while waiting. Check hydration timing.",
      }[reason];
      return { row };
    }
    try {
      await ready.waitFor({ state: "visible" });
    } catch {
      return await unavailable();
    }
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
      row.recovery = await read.settleRecovery();
      row.network = read.timeline();
    }
    const current = new URL(page.url());
    if (current.origin !== url.origin || current.pathname !== url.pathname) {
      row.detail = "Page changed routes. Check sign-in and the requested path.";
      return { row };
    }
    if (input.ready && !(await ready.isVisible()))
      return await unavailable(true);
    if (input.expect && !check.stress) {
      row.detail = "Expected element missing after the ready marker.";
      const target = page.locator(input.expect);
      await target.waitFor({ state: "visible" });
      const actual = (await target.innerText()).trim();
      if (actual !== input.text) {
        row.detail = "Text assertion mismatch. Reproduction required.";
        row.image = await picture(page, dir, captureName, input);
        if (hold) await keep();
        row.status = "review";
        return { row, mismatch: actual, held };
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
      observations.get(page)?.pause();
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
    await measureFrames(page, row.geometry);
    // Measurement restores scroll positions, so the image matches the geometry.
    if (
      hold === "always" ||
      (hold &&
        (row.geometry.problems.some((p) => p.confidence === "high") ||
          observations.get(page)?.summary().pageErrors))
    )
      await keep();
    row.unmeasured = await page.evaluate(unmeasuredAreas);
    if (input.virtualized) {
      const g = row.geometry;
      const ids = new Set(g.ids);
      const key = (p: (typeof g.problems)[number]) =>
        JSON.stringify([
          p.id,
          p.kind,
          p.receiverPath,
          p.cause,
          p.centerIntercepted,
        ]);
      const seen = new Set(g.problems.map(key));
      const files: NonNullable<Row["windowFiles"]> = [];
      row.windowFiles = files;
      const font = row.image ? await annotationFont(browser) : undefined;
      row.list = await virtualAudit(
        page,
        input.maxRows ?? 50,
        async (index, frame, geometry) => {
          const stem = captureName + "-window-" + index;
          const file = stem + ".json";
          save(join(dir, file), JSON.stringify({ frame, geometry }));
          const map =
            row.image && geometry.problems.length ? stem + ".png" : undefined;
          if (map)
            save(
              join(dir, map),
              windowMap(row.width, row.height ?? 800, geometry, font!),
            );
          const image = input.windowScreenshots
            ? await picture(page, dir, stem + "-capture", input).catch(() => {
                row.detail =
                  "Window capture failed. Check that masks match every mounted window.";
                throw Error("capture");
              })
            : undefined;
          files.push({
            file,
            image,
            map,
            offset: frame.offset,
            index,
            attempt: repeat + 1,
          });
          if (index > 0)
            for (const [reason, count] of Object.entries(geometry.suppressed))
              g.suppressed[reason] = (g.suppressed[reason] ?? 0) + count;
          for (const id of geometry.ids) ids.add(id);
          geometry.problems.forEach((p, i) => {
            if (seen.has(key(p))) return;
            seen.add(key(p));
            g.problems.push({
              ...p,
              windowIndex: index,
              rect: undefined,
              blocker: undefined,
              intersection: undefined,
              constraint: undefined,
            });
            g.errors.push("Window " + index + " · " + geometry.errors[i]);
          });
        },
      );
      g.ids = [...ids];
    }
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
      row.detail = row.keyboard?.issues.length
        ? "Review keyboard focus · " + row.keyboard.issues[0] + "."
        : "Review readiness, focus or list evidence.";
    // Keep the verdict consistent across attempts before exceptions are confirmed.
    if (row.status === "pass" && observations.get(page)?.summary().pageErrors)
      row.status = "review";
    return { row, points, held };
  } catch {
    if (navigationHint(page)) {
      row.detail = navigationHint(page)!;
      if (row.detail.startsWith("Redirect blocked"))
        row.readiness = { reason: "redirect", matches: 0, timeoutMs: timeout };
    }
    if (row.injected) row.detail = "Fault injected. " + row.detail;
    return { row };
  } finally {
    const seen = observations.get(page)?.summary();
    if (seen && Object.keys(seen).length)
      row.runtime = observedReads.size
        ? {
            ...seen,
            blocked: seen.blocked?.map((b) =>
              backgroundWrite(b, url.origin, input)
                ? { ...b, impact: "review" }
                : b,
            ),
          }
        : seen;
    if (observedReads.size) row.trpcReads = [...observedReads].sort();
    await page.close().catch(() => {});
  }
}

// A page that loses its data and says nothing leaves people guessing. Anything
// less certain asks for a review.
export function judgeFailure(
  failure: FailureUi,
  retries: number,
): Pick<Row, "status" | "detail" | "recovery"> {
  const after = retries
    ? " after " + retries + (retries === 1 ? " retry" : " retries")
    : ". It was not retried";
  if (failure.kind === "error-shown")
    return {
      status: "pass",
      recovery: "error-shown",
      detail: "The request kept failing and the page showed an error message.",
    };
  if (failure.data === "unknown")
    return {
      status: "incomplete",
      detail:
        "The page could not be compared with a normal load. Check the ready marker and the operation.",
    };
  if (failure.retrying)
    return {
      status: "review",
      detail:
        "The page was still sending the failing request after " +
        retries +
        " retries, without an error message.",
    };
  if (failure.kind === "blank" || failure.kind === "stuck-loading") {
    failure.defect = failure.data !== "kept";
    return {
      status: "review",
      detail:
        failure.kind === "blank"
          ? "The page went blank when the request kept failing" + after + "."
          : "The page kept loading when the request kept failing" + after + ".",
    };
  }
  if (failure.data === "kept")
    return failure.empty
      ? {
          status: "review",
          detail:
            "The failed page looks the same as a normal load without data, so a person cannot tell them apart. Test with data to be sure.",
        }
      : {
          status: "pass",
          recovery: "content-kept",
          detail:
            "The request kept failing and the page kept its content without an error message.",
        };
  if (failure.data === "partly")
    return {
      status: "review",
      detail: failure.zero
        ? "The page showed 0 where a normal load shows another number after the request kept failing, and no error message was found."
        : "Some content is missing after the request kept failing, and no error message was found.",
    };
  if (failure.unclear)
    return {
      status: "review",
      detail:
        "The data is missing after the request kept failing. The page shows new text that was not recognized as an error. If it is the error message, pass its selector as errorMarker.",
    };
  failure.defect = true;
  return {
    status: "review",
    detail:
      "The request failed" +
      after +
      (failure.saysEmpty
        ? ". The page then said that there is nothing to show, not that something failed."
        : ". The page then showed no data and no error message."),
  };
}
// Two normal loads, to see what a failing page is missing. Two of them show
// which text changes from load to load by itself.
async function normalLoads(
  browser: Browser,
  project: ProjectConfig,
  input: ScanInput,
) {
  const [a, b] = await Promise.all([
    normalLoad(browser, project, input),
    normalLoad(browser, project, input),
  ]);
  return a ? commonText(a, b) : b;
}
// The same without following one request, for checks that share the result.
export async function normalPage(
  browser: Browser,
  project: ProjectConfig,
  input: ScanInput,
) {
  const load = async () => {
    const page = await createLocalPage(browser, project);
    try {
      page.setDefaultTimeout(input.timeoutMs ?? 15000);
      await page.setViewportSize({ width: 1280, height: 800 });
      const url = new URL(input.path, project.origin);
      const response = await page.goto(url.href, { waitUntil: "load" });
      if (!response?.ok()) return;
      if (input.ready)
        await page
          .locator(input.ready)
          .filter({ visible: true })
          .first()
          .waitFor();
      await page
        .waitForLoadState("networkidle", { timeout: 5000 })
        .catch(() => {});
      const busy = input.loading ?? busySelector;
      await page
        .locator(busy)
        .filter({ visible: true })
        .first()
        .waitFor({ state: "hidden", timeout: 5000 })
        .catch(() => {});
      await settle(page);
      await page.waitForTimeout(500);
      return await page.evaluate(pageText, busy);
    } catch {
      return;
    } finally {
      await page.close().catch(() => {});
    }
  };
  const [a, b] = await Promise.all([load(), load()]);
  return a ? commonText(a, b) : b;
}
// The error messages that show when all of these reads fail.
export async function messagesOf(
  browser: Browser,
  project: ProjectConfig,
  input: ScanInput,
  reads: Partial<ScanInput>[],
  usual?: PageText,
) {
  if (!usual) return [];
  const page = await createLocalPage(browser, project);
  try {
    page.setDefaultTimeout(input.timeoutMs ?? 15000);
    await page.setViewportSize({ width: 1280, height: 800 });
    const url = new URL(input.path, project.origin);
    const found = await failTogether(
      page,
      url.origin,
      reads.map((r) => ({ path: input.path, ...r })),
      async () => !!(await page.goto(url.href, { waitUntil: "load" }))?.ok(),
      usual,
    );
    return found.map((f) => ({
      ...f,
      line: hidePrivate(f.line).slice(0, 120),
    }));
  } finally {
    await page.close().catch(() => {});
  }
}
// One normal load at the same size.
async function normalLoad(
  browser: Browser,
  project: ProjectConfig,
  input: ScanInput,
) {
  const page = await createLocalPage(browser, project);
  try {
    page.setDefaultTimeout(input.timeoutMs ?? 15000);
    await page.setViewportSize({ width: 1280, height: input.height ?? 800 });
    const url = new URL(input.path, project.origin);
    const read = await watchRead(page, url.origin, input, false);
    const response = await page.goto(url.href, {
      waitUntil: "domcontentloaded",
    });
    if (!response?.ok() || !(await read.outcome()).ok) return;
    if (input.ready)
      await page
        .locator(input.ready)
        .filter({ visible: true })
        .first()
        .waitFor({ state: "visible" });
    await settle(page);
    await page.waitForTimeout(500);
    return await read.text();
  } catch {
    return;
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
// Pick one close-up for each distinct confirmed defect, most important first.
function confirmedImages(report: ScanReport, limit: number) {
  const files: (ShownImage & { row: Row })[] = [];
  for (const defect of report.defects ?? []) {
    if (files.length >= limit) break;
    if (!defect.confirmed) continue;
    const page = report.rows.find((r) => r.name === defect.examples[0]);
    if (page?.failure?.defect) {
      if (page.image)
        files.push({
          file: join(report.dir, page.image),
          label: defect.title,
          row: page,
        });
      continue;
    }
    const [name, number] = defect.examples[0].split(/:(?=\d+$)/);
    const row = report.rows.find((r) => r.name === name);
    const problem = row?.geometry?.problems[Number(number) - 1];
    if (!row?.crops || !problem) continue;
    // Only problems with a position have a close-up.
    const file =
      row.crops[row.geometry!.problems.filter((p) => p.rect).indexOf(problem)];
    if (file)
      files.push({
        file: join(report.dir, file),
        label: defect.title + " at " + row.width + "px",
        row,
      });
  }
  return files;
}
export const closeups = (report: ScanReport, limit = 3) =>
  confirmedImages(report, limit).map(({ file }) => file);
export type ShownImage = { file: string; label: string };
// What a person needs to see: the page with the most important defect, then
// each defect up close. Without defects, only images that were asked for.
export function scanImages(report: ScanReport, requested = false) {
  const found = confirmedImages(report, 3);
  const images: ShownImage[] = found.map(({ file, label }) => ({
    file,
    label,
  }));
  const page = found.find((f) => f.row.annotated)?.row;
  if (page?.annotated)
    images.unshift({
      file: join(report.dir, page.annotated),
      label: "Page at " + page.width + "px with numbered findings",
    });
  if (images.length) return images;
  return report.rows
    .filter((r) => r.image && (requested || r.status === "confirmed"))
    .slice(0, 4)
    .map((r) => ({
      file: join(report.dir, (r.annotated ?? r.image)!),
      label: r.name + " at " + r.width + "px",
    }));
}
// Chat clients draw a local image only from an absolute path in the answer.
export function imageLine({ file, label }: ShownImage) {
  const path = resolve(file)
    .replaceAll("\\", "/")
    .replace(/^(?=[a-z]:)/i, "/");
  return (
    "![" +
    hidePrivate(label).replace(/[\[\]\\\r\n`<>!]/g, " ") +
    "](" +
    (/[\s()]/.test(path) ? "<" + path + ">" : path) +
    ")"
  );
}
// Aggregate by structural slot while retaining individual row evidence.
export function groupControls(rows: Row[]) {
  const groups = new Map<
    string,
    {
      name: string;
      kind: string;
      cause: string;
      receiver?: string;
      checks: string[];
      widths: number[];
      component: string;
      observations: number;
      intermittent: number;
      reproduced: number;
      example: string;
    }
  >();
  for (const row of rows) {
    for (const [index, p] of (row.geometry?.problems ?? []).entries()) {
      const key = JSON.stringify([
        p.component ?? p.id,
        p.kind,
        p.cause,
        p.receiverPath ?? p.receiver,
      ]);
      const g = groups.get(key) ?? {
        component: p.component ?? p.id,
        observations: 0,
        name: p.name,
        kind: p.kind,
        cause: p.cause,
        receiver: p.receiver,
        checks: [] as string[],
        widths: [] as number[],
        intermittent: 0,
        reproduced: 0,
        example: row.name + ":" + (index + 1),
      };
      g.observations++;
      if (!g.checks.includes(row.name)) g.checks.push(row.name);
      if (!g.widths.includes(row.width)) g.widths.push(row.width);
      const rep = row.reproduction;
      const matched = rep?.controlMatches?.[index];
      if (rep && rep.result !== "incomplete" && matched !== undefined) {
        if (matched === rep.attempts) g.reproduced++;
        else g.intermittent++;
      }
      groups.set(key, g);
    }
  }
  return [...groups.values()].sort((a, b) => b.checks.length - a.checks.length);
}
export async function scan(
  browser: Browser,
  config: ProjectConfig,
  raw: unknown,
  baseline?: string,
  progress?: ProgressHandler,
  normal?: () => Promise<PageText | undefined>,
) {
  const { input: planned, checks, automatic } = planScan(raw);
  let breakpoints: number[] | undefined;
  const project = await scanProject(config, planned);
  if (
    planned.apiOrigin &&
    !project.allowOrigins?.some(
      (value) => new URL(value).origin === planned.apiOrigin,
    )
  )
    throw Error("apiOrigin must be listed in allowOrigins.");
  const setting = project.screenshots ?? "failures";
  const input: ScanInput = {
    ...planned,
    screenshot:
      setting !== "off" && (planned.screenshot ?? setting === "all")
        ? true
        : undefined,
    ...(setting === "off" ? { windowScreenshots: undefined } : {}),
  };
  const automaticImages =
    setting === "failures" && planned.screenshot === undefined;
  const fingerprint = digest({
    layoutVersion: 7,
    origin: project.origin,
    session: project.storageState,
    allowOrigins: project.allowOrigins,
    input,
  });
  // Before 1.3.0 the CLI recorded an unused screenshot option as false.
  const legacy = digest({
    layoutVersion: 7,
    origin: project.origin,
    session: project.storageState,
    allowOrigins: project.allowOrigins,
    input: { ...planned, screenshot: false },
  });
  const prior = baseline
    ? readBaseline(
        baseline,
        input.screenshot ? [fingerprint] : [fingerprint, legacy],
      )
    : undefined;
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
  const limit = input.readyFailureLimit ?? 3;
  let failures = 0;
  let reference: PageText | undefined;
  let stopped: ScanReport["stopped"];
  const partial = join(dir, "partial.json");
  if (!input.path.includes("?") && !input.api?.includes("?") && !input.text)
    save(join(dir, "plan.json"), json(planned));
  const notify = async (check: string, attempt: number) => {
    const event = {
      dir,
      completed: rows.length,
      total: checks.length,
      check,
      attempt,
    };
    const summary = rows.map(
      ({ name, width, status, detail, readiness, reproduction, image }) => ({
        name,
        width,
        status,
        detail,
        readiness,
        reproduction,
        image,
      }),
    );
    save(
      partial + ".tmp",
      JSON.stringify({ ...event, status: "incomplete", rows: summary }),
    );
    renameSync(partial + ".tmp", partial);
    await progress?.(event);
  };
  for (const check of checks) {
    await notify(check.name, 1);
    const persistent = check.name.startsWith("fails-");
    if (persistent)
      reference =
        (await normal?.()) ?? (await normalLoads(browser, project, input));
    const old = prior?.find((r) => r.name === check.name);
    const result = await attempt(
      browser,
      project,
      dir,
      input,
      check,
      0,
      automatic && breakpoints === undefined,
      automaticImages
        ? old?.status === "confirmed"
          ? "always"
          : "failures"
        : undefined,
      persistent ? reference : undefined,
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
      await notify(check.name, 2);
      const again = await attempt(browser, project, dir, input, check, 1);
      row.repeatImage = again.row.image;
      if (again.row.status === "incomplete") {
        row.status = "incomplete";
        row.readiness = again.row.readiness;
        row.detail = "Repeat incomplete. " + again.row.detail;
      } else if (again.mismatch === result.mismatch) {
        row.status = "confirmed";
        row.detail =
          "The declared text assertion failed identically in two fresh contexts.";
      } else
        row.detail =
          "The text mismatch did not repeat identically. Investigate timing.";
    }
    if (row.failure?.defect) {
      await notify(check.name, 2);
      const retry = async (n: number) =>
        (
          await attempt(
            browser,
            project,
            dir,
            input,
            check,
            n,
            false,
            undefined,
            reference,
          )
        ).row;
      const { kind } = row.failure;
      const same = (r: Row) => !!r.failure?.defect && r.failure.kind === kind;
      const again = await retry(1);
      row.repeatImage = again.image;
      if (same(again)) {
        row.status = "confirmed";
        row.detail += " Repeated 2 of 2.";
      } else if (same(await retry(2))) {
        // Something else on the page can hide it in a single load.
        row.status = "confirmed";
        row.detail += " It happened 2 of 3 times.";
      } else {
        row.failure.defect = false;
        row.detail += " It did not happen again.";
      }
    }
    let repeatedErrors = row.runtime?.pageErrors ?? [];
    if (row.geometry) {
      // Compare evidence as sets in a consistent order. The first check supplies
      // the baseline even when an intermediate attempt changes the page.
      const controlKey = (
        p: NonNullable<Row["geometry"]>["problems"][number],
      ) =>
        JSON.stringify([
          p.id,
          p.kind,
          p.receiverPath ?? p.receiver,
          p.confidence,
          p.centerIntercepted,
          p.cause,
        ]);
      const signature = (r: Row) => ({
        controls: JSON.stringify(r.geometry?.problems.map(controlKey).sort()),
        layout: JSON.stringify(
          r.findings
            ?.map((f) => JSON.stringify([f.kind, f.selector, f.count]))
            .sort(),
        ),
        focus: JSON.stringify(r.keyboard?.issues.map(focusKey).sort()),
        list: JSON.stringify(r.list?.issues),
        assets: JSON.stringify([
          r.assets?.stable,
          r.assets?.failed,
          r.assets?.pending,
        ]),
        errors: JSON.stringify([...(r.runtime?.pageErrors ?? [])].sort()),
        status: r.status,
      });
      // Zero measured controls is missing evidence, not a passing verdict.
      if (row.geometry.evaluated)
        row.controlsStatus = row.geometry.problems.length ? "review" : "pass";
      const initial = signature(row);
      const layoutChanges: string[] = [];
      const differences = new Set<string>();
      const repeat =
        input.repeat ??
        (row.geometry.problems.some((p) => p.confidence === "high") ||
        // Styling notes are advice. Anything else needs a second look.
        row.keyboard?.issues.some((i) => !i.startsWith("Check focus")) ||
        row.runtime?.pageErrors
          ? 2
          : 1);
      if (repeat > 1) {
        const keys = row.geometry.problems.map(controlKey);
        const controlMatches: number[] = keys.map(() => 1);
        let attemptsMade = 1;
        let matches = 1,
          failed = false;
        for (let i = 1; i < repeat; i++) {
          await notify(check.name, i + 1);
          const next = await attempt(browser, project, dir, input, check, i);
          attemptsMade++;
          row.repeatImage ??= next.row.image;
          repeatedErrors = repeatedErrors.filter((e) =>
            next.row.runtime?.pageErrors?.includes(e),
          );
          mergeRuntime(row, next.row);
          if (next.row.windowFiles)
            (row.windowFiles ??= []).push(...next.row.windowFiles);
          if (next.row.status === "incomplete") {
            failed = true;
            row.readiness = next.row.readiness;
            row.detail = "Repeat incomplete. " + next.row.detail;
            break;
          }
          const receivers = new Set(
            next.row.geometry?.problems.map(controlKey),
          );
          keys.forEach((key, index) => {
            if (receivers.has(key)) controlMatches[index]++;
          });
          if (row.keyboard && next.row.keyboard) {
            const { issues, unstable } = row.keyboard;
            const now = next.row.keyboard.issues;
            const has = (list: string[], issue: string) =>
              list.some((v) => focusKey(v) === focusKey(issue));
            for (const issue of [
              ...issues.filter((v) => !has(now, v)),
              ...now.filter((v) => !has(issues, v)),
            ])
              if (!has(unstable, issue)) unstable.push(issue);
            row.keyboard.issues = issues.filter((v) => has(now, v));
          }
          const observed = signature(next.row);
          const changed = (
            Object.keys(initial) as (keyof typeof initial)[]
          ).filter((k) => initial[k] !== observed[k]);
          if (changed.includes("layout")) {
            const totals = (r: Row) => {
              const map = new Map<string, number>();
              for (const f of r.findings ?? [])
                map.set(f.kind, (map.get(f.kind) ?? 0) + f.count);
              return map;
            };
            const before = totals(row),
              after = totals(next.row);
            const deltas = [...new Set([...before.keys(), ...after.keys()])]
              .sort()
              .filter((k) => (before.get(k) ?? 0) !== (after.get(k) ?? 0))
              .map(
                (k) =>
                  k + " " + (before.get(k) ?? 0) + " → " + (after.get(k) ?? 0),
              );
            layoutChanges.push(
              "Attempt " +
                (i + 1) +
                " vs first · " +
                (deltas.join(", ") ||
                  "affected elements changed with unchanged totals"),
            );
          }
          if (!changed.length) matches++;
          for (const k of changed) differences.add(k);
        }
        row.reproduction = {
          controlMatches,
          differences: [...differences],
          explanation:
            !failed && differences.size
              ? [
                  differences.has("controls")
                    ? controlMatches.filter((n) => n === attemptsMade).length +
                      " of " +
                      keys.length +
                      " original control findings repeated. Check added or changed targets."
                    : keys.length
                      ? "All " + keys.length + " control findings repeated."
                      : "No control findings in any attempt.",
                  differences.has("layout")
                    ? "Layout measurements varied. " + layoutChanges.join(". ")
                    : "",
                  differences.has("assets")
                    ? "Asset readiness varied. Check pending or failed resources."
                    : "",
                  differences.has("focus")
                    ? "Keyboard focus findings changed between attempts, so treat them as unstable · " +
                      (row.keyboard?.unstable.slice(0, 2).join(", ") ?? "") +
                      "."
                    : "",
                  differences.has("list")
                    ? "Virtual list findings changed."
                    : "",
                  differences.has("errors")
                    ? "Uncaught exceptions varied."
                    : "",
                  differences.has("status") ? "Check verdict changed." : "",
                ]
                  .filter(Boolean)
                  .join(" ")
              : undefined,
          layoutChanges: layoutChanges.length ? layoutChanges : undefined,
          attempts: attemptsMade,
          matches,
          result: failed
            ? "incomplete"
            : matches !== repeat
              ? "intermittent"
              : row.status === "pass"
                ? "passed"
                : "reproduced",
        };
        if (failed) row.controlsStatus = row.status = "incomplete";
        else if (matches !== repeat) {
          row.status = "review";
          row.detail +=
            " Repeat varied in " + [...differences].join(", ") + ".";
        }
        if (
          !failed &&
          row.geometry.problems.some(
            (p, i) =>
              p.confidence === "high" && controlMatches[i] === attemptsMade,
          )
        ) {
          row.status = row.controlsStatus = "confirmed";
          row.detail +=
            " High-confidence control failure repeated across all attempts.";
        }
      }
    }
    if (row.recovery) {
      if (
        row.status === "pass" &&
        ![
          "ready",
          "recovered",
          "transient-alert-cleared",
          "unchanged-alert",
          "error-shown",
          "content-kept",
          "not-retried",
        ].includes(row.recovery)
      )
        row.status = "review";
      row.detail +=
        row.recovery === "unchanged-alert"
          ? " A generic alert was already visible before the response and stayed unchanged."
          : " UI samples · " + row.recovery + ".";
    }
    if ((row.reproduction?.attempts ?? 1) < 2) repeatedErrors = [];
    applyCoverage(
      row,
      repeatedErrors,
      persistent || check.name.startsWith("retry-") || check.name === "slow",
    );
    if (prior && baseline) row.comparison = compareRow(row, old);
    if (
      result.held &&
      (row.status === "confirmed" ||
        row.controlsStatus === "confirmed" ||
        old?.status === "confirmed")
    ) {
      row.image = check.name + ".png";
      save(join(dir, row.image), result.held);
    }
    if (prior && baseline && setting !== "off") {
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
    if (row.image && row.geometry)
      annotate(
        dir,
        row,
        await annotationFont(browser),
        old?.geometry?.problems,
      );
    rows.push(row);
    save(join(dir, "check-" + row.name + ".json"), json(row));
    failures = row.readiness ? failures + 1 : 0;
    if (limit && failures >= limit && rows.length < checks.length) {
      stopped = {
        reason:
          "Stopped after " +
          failures +
          " consecutive readiness failures. Check the ready marker or set readyFailureLimit to 0 for full coverage.",
        skipped: checks.length - rows.length,
      };
      break;
    }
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
  // A repeated defect is a result, even if another check could not finish.
  const status = rows.some((r) => r.status === "confirmed")
    ? "confirmed"
    : rows.some((r) => r.status === "incomplete")
      ? "incomplete"
      : rows.some((r) => r.status === "review")
        ? "review"
        : "pass";
  const report: ScanReport = {
    stopped,
    ...triage(rows, stopped?.skipped),
    controlGroups: groupControls(rows),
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
    false,
    false,
    project.allowOrigins,
    project.postReads,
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
          project.allowOrigins,
          project.postReads,
        )!,
      );
    report.standalone = "standalone.spec.mjs.txt";
    save(
      join(dir, report.standalone),
      geometrySpec(
        rows,
        input,
        project.origin,
        !!project.storageState,
        true,
        false,
        project.allowOrigins,
        project.postReads,
      )!,
    );
  }
  save(join(dir, "report.html"), renderScan(report));
  save(join(dir, "report.json.tmp"), JSON.stringify(report));
  renameSync(join(dir, "report.json.tmp"), join(dir, "report.json"));
  unlinkSync(partial);
  await progress?.({
    dir,
    completed: rows.length,
    total: checks.length,
    check: stopped ? "stopped" : "finished",
    attempt: 0,
  });
  return report;
}

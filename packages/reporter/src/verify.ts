import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { availableParallelism } from "node:os";
import type { Browser } from "playwright";
import { z } from "zod/v4";
import {
  parseScenario,
  problemOf,
  sendsData,
  testsDoubleClick,
  testsFailedSave,
  verifySchema,
  type ScenarioPlan,
  type VerifyInput,
} from "@frontend-chaos/core";
import { classify } from "./campaign.js";
import {
  hashFile,
  isUi,
  mapPages,
  matchesRoute,
  readChange,
  type Change,
  type PageMap,
} from "./change.js";
import { checkPath } from "./check-path.js";
import { checklistFile, isApproved, readChecklist } from "./checklist.js";
import { discover, type Read } from "./discover.js";
import {
  checkClick,
  checkForm,
  discoverClicks,
  findForms,
  type ClickRead,
  type Outcome,
  type SimpleForm,
  type Visit,
} from "./interact.js";
import { checkAction, checkEmptyFlash, findActions } from "./actions.js";
import { checkAdded, checkFocus, checkScroll } from "./areas.js";
import { checkAccessibility } from "./accessibility.js";
import { checkOffline, checkSearch, findSearch } from "./harder.js";
import { configFile, type ProjectConfig } from "./project.js";
import {
  closeups,
  scan,
  scanProject,
  type ProgressHandler,
  type Row,
  type ScanReport,
} from "./scan.js";
import type { SaveProblem } from "@frontend-chaos/playwright";
import { execute, json, newDir, save } from "./index.js";
import { renderVerify } from "./verify-report.js";

export type ItemStatus = "passed" | "broke" | "look-at" | "not-checked";
export type VerifyItem = {
  id: string;
  source: "built-in" | "scenario" | "request";
  page?: string;
  title: string;
  status: ItemStatus;
  reason?: string;
  next?: string;
  evidence: string[];
  before?: ItemStatus;
};
export type Verdict = "PASS" | "FAIL" | "INCOMPLETE";
export type VerifyResult = {
  schemaVersion: 1;
  dir: string;
  verdict: Verdict;
  finishedAt: string;
  previous?: string;
  base?: string;
  // Content of every changed file and of the inputs that shaped the checks.
  files: Record<string, string>;
  inputs: Record<string, string>;
  pages: string[];
  fixed: number;
  checklist: "none" | "approved" | "not-approved";
  items: VerifyItem[];
};
export const exitCode = { PASS: 0, FAIL: 1, INCOMPLETE: 2 } as const;

// The order matters. A failure is never hidden behind an unfinished check.
export function judge(items: VerifyItem[], pagesChecked: number): Verdict {
  if (items.some((i) => i.status === "broke")) return "FAIL";
  if (!pagesChecked || items.some((i) => i.status === "not-checked"))
    return "INCOMPLETE";
  return "PASS";
}
const sentence = (text: string) => text.trim().replace(/[.\s]*$/, ".");
const localResult = /^\.frontend-chaos\/verify-[\w-]+$/;
export function readResult(dir: string): VerifyResult {
  if (!localResult.test(dir)) throw Error("Expected a local verify result");
  checkPath(join(dir, "result.json"));
  const result = JSON.parse(readFileSync(join(dir, "result.json"), "utf8"));
  if (result.schemaVersion !== 1 || result.dir !== dir)
    throw Error("Unsupported verify result");
  return result;
}

type Loaded = { file?: string; plan: ScenarioPlan };
function loadScenarios(input: (string | Record<string, unknown>)[]) {
  const found: Loaded[] = [],
    problems: { file: string; reason: string }[] = [];
  const files = new Set<string>();
  const add = (file: string, chosen: boolean) => {
    const name = file.replace(/^\.\//, "");
    if (files.has(name)) return;
    files.add(name);
    try {
      checkPath(name);
      const plan = parseScenario(JSON.parse(readFileSync(name, "utf8")));
      // Built-in checks already cover layout. Setup writes strict layout starters
      // that would turn every advisory measurement into a failure.
      if (!chosen && "maxIssues" in plan.expect) return;
      found.push({ file: name, plan });
    } catch (error) {
      problems.push({
        file: name,
        reason:
          error instanceof SyntaxError
            ? "It is not valid JSON."
            : (error as NodeJS.ErrnoException).code === "ENOENT"
              ? "The file does not exist."
              : error instanceof z.ZodError
                ? "It is not a valid scenario. " +
                  sentence(
                    [error.issues[0].path.join("."), error.issues[0].message]
                      .filter(Boolean)
                      .join(" · "),
                  )
                : error instanceof Error
                  ? sentence(error.message)
                  : "It could not be read.",
      });
    }
  };
  for (const item of input)
    if (typeof item === "string") add(item, true);
    else found.push({ plan: parseScenario(item) });
  if (lstatSync("chaos", { throwIfNoEntry: false })?.isDirectory())
    for (const entry of readdirSync("chaos", { withFileTypes: true }))
      if (entry.isFile() && entry.name.endsWith(".json"))
        add("chaos/" + entry.name, false);
  return { found, problems };
}

export function planVerify(
  raw: VerifyInput,
  { startPath = "/", app }: Pick<ProjectConfig, "startPath" | "app"> = {},
) {
  const input = verifySchema.parse(raw);
  let change: Change = { base: "", files: {} };
  let map: PageMap = { pages: [], dynamic: [], unmapped: [], ignored: [] };
  let gitProblem: string | undefined;
  try {
    change = readChange(input.base);
    map = mapPages(Object.keys(change.files), app);
  } catch (error) {
    if (!input.pages.length || input.base) throw error;
    gitProblem = error instanceof Error ? error.message : "Git is unavailable.";
  }
  const pathOf = (p: string) => p.split("?")[0];
  const pages = input.pages.map((page) => ({
    ...page,
    named: true,
    files: [...map.pages, ...map.dynamic]
      .filter((r) => matchesRoute(r.path, page.path))
      .flatMap((r) => r.files),
  }));
  const extra = map.pages.filter(
    (r) => !pages.some((p) => pathOf(p.path) === r.path),
  );
  // Without file routes, look at the start page and see what it really loads.
  const probe =
    !pages.length &&
    !extra.length &&
    !map.dynamic.length &&
    map.unmapped.length > 0;
  const room = Math.max(0, input.maxPages - pages.length);
  return {
    input,
    change,
    gitProblem,
    probe,
    pages: [
      ...pages,
      ...extra
        .slice(0, room)
        .map((r) => ({ path: r.path, files: r.files, named: false })),
      ...(probe ? [{ path: startPath, files: [], named: false }] : []),
    ] as (VerifyInput["pages"] extends (infer P)[] | undefined
      ? P & { files: string[]; named: boolean }
      : never)[],
    skipped: extra.slice(room).map((r) => r.path),
    dynamic: map.dynamic.filter(
      (r) => !input.pages.some((p) => matchesRoute(r.path, p.path)),
    ),
    unmapped: map.unmapped,
    ignored: map.ignored,
  };
}

export async function verifyChange(
  browser: Browser,
  config: ProjectConfig,
  raw: VerifyInput,
  {
    previous,
    progress,
  }: { previous?: string; progress?: ProgressHandler } = {},
): Promise<VerifyResult> {
  const plan = planVerify(raw, config);
  const { input, change } = plan;
  const before = previous ? readResult(previous) : undefined;
  const { found: scenarios, problems } = loadScenarios(input.scenarios);
  const checklistPath = input.checklist ?? checklistFile;
  const checklist = readChecklist(checklistPath);
  if (input.checklist && !checklist)
    throw Error("No checklist at " + input.checklist);
  const inputs = Object.fromEntries(
    [
      configFile,
      ...(checklist ? [checklistPath] : []),
      ...scenarios.flatMap((s) => (s.file ? [s.file] : [])),
    ]
      .filter((f) => existsSync(f))
      .map((f) => [f, hashFile(f)]),
  );
  const dir = newDir("verify");
  save(
    join(dir, "plan.json"),
    json({
      ...input,
      base: change.base && input.base ? change.base : undefined,
    }),
  );
  const items: VerifyItem[] = [];
  type NewItem = Omit<VerifyItem, "evidence"> & { evidence?: string[] };
  const add = (item: NewItem, to = items) =>
    to.push({
      ...item,
      reason: item.reason && sentence(item.reason),
      evidence: item.evidence ?? [],
    });
  // A development server names files from the folder of the app.
  const uses = (file: string) => {
    const app = config.app?.replace(/^\.\/|\/+$/g, "");
    const own = app && file.startsWith(app + "/") && file.slice(app.length);
    return [...loaded].some((m) => m.endsWith("/" + file) || m === own);
  };
  let done = 0,
    checked = 0;
  const step = async (check: string) =>
    progress?.({
      dir,
      completed: done++,
      total: done + 1,
      check,
      attempt: 1,
    });
  const loaded = new Set<string>();
  const authPages: string[] = [];

  for (const page of plan.pages) {
    await step(page.path + " · opening");
    const base = { source: "built-in" as const, page: page.path };
    const id = (name: string) => page.path + "#" + name;
    const opens = "Opens without errors";
    if (page.auth) authPages.push(page.path.split("?")[0]);
    let project: ProjectConfig, seen;
    try {
      project = await scanProject(config, {
        path: page.path,
        auth: page.auth,
        ready: page.ready ?? "body",
      });
      seen = await discover(browser, project, {
        path: page.path,
        ready: page.ready,
        loading: page.loading,
        timeoutMs: input.timeoutMs,
        limit: input.maxReads,
        other: [
          ...(config.startPath ? [config.startPath] : []),
          "/",
          ...plan.pages.map((p) => p.path),
        ].find((p) => p.split("?")[0] !== page.path.split("?")[0]),
        keep: (read) =>
          !!before?.items.some((i) => i.id === id("failed-" + read.id)),
      });
    } catch (error) {
      add({
        ...base,
        id: id("opens"),
        title: opens,
        status: "not-checked",
        reason: problemOf(error, "Could not open it."),
      });
      continue;
    }
    if (seen.problem) {
      add({
        ...base,
        id: id("opens"),
        title: opens,
        status: "not-checked",
        reason: seen.problem,
      });
      continue;
    }
    checked++;
    // Every error that a check made the page show.
    const heard = { silent: new Map<string, string[]>(), spoken: false };
    // Requests that travel together fail together and show the same message.
    const listen =
      (name: string, message = name) =>
      (announced: boolean | undefined) => {
        if (announced === false)
          heard.silent.set(message, [
            ...(heard.silent.get(message) ?? []),
            name,
          ]);
        else if (announced) heard.spoken = true;
      };
    for (const m of seen.modules) loaded.add(m);
    // Saved state needs a marker that only a signed-in page shows.
    const ready =
      seen.ready ??
      (project.storageState || page.auth ? undefined : page.ready);
    if (!ready && (project.storageState || page.auth)) {
      add({
        ...base,
        id: id("opens"),
        title: opens,
        status: "not-checked",
        reason: "Nothing on the page was found that only a signed-in user sees",
        next: "Add --ready=SELECTOR with something that only shows after sign-in, such as the title of the page.",
      });
      continue;
    }
    const common = {
      path: page.path,
      ready,
      auth: page.auth,
      timeoutMs: input.timeoutMs,
    };
    const run = (extra: object) =>
      scan(browser, config, { ...common, ...extra }, undefined, (event) =>
        event.attempt === 0
          ? undefined
          : progress?.({
              dir,
              completed: done,
              total: done + 1,
              check: page.path + " · " + event.check,
              attempt: event.attempt,
            }),
      );
    try {
      await layoutChecks(
        await run({ profiles: ["desktop", "mobile", "expand"] }),
      );
    } catch (error) {
      add({
        ...base,
        id: id("opens"),
        title: opens,
        status: "not-checked",
        reason: problemOf(error, "The scan failed."),
      });
      continue;
    }
    const visit = { ...page, ready, timeoutMs: input.timeoutMs };
    const report = (name: string, title: string, found: Outcome) =>
      add({ ...base, id: id(name), title, ...advise(found, input.strict) });
    // Most of the time goes into waiting for retries to end, so test several
    // requests at once. Each one has its own browser context.
    const reads = seen.reads.slice(0, input.maxReads);
    const found: VerifyItem[][] = reads.map(() => []);
    const again: number[] = [];
    let next = 0;
    const work = async () => {
      while (next < reads.length) {
        const i = next++;
        await step(page.path + " · " + reads[i].label);
        if (!(await readChecks(reads[i], found[i], reads.length > 1)))
          again.push(i);
      }
    };
    const at = items.length;
    await Promise.all([
      ...Array.from({ length: availableParallelism() >= 4 ? 3 : 2 }, work),
      (async () => {
        if (input.clicks) await interactions();
        if (input.accessibility) await accessibility();
      })(),
    ]);
    // Anything doubtful gets the browser to itself before it counts.
    for (const i of again.sort((a, b) => a - b)) {
      await step(page.path + " · " + reads[i].label);
      found[i] = [];
      await readChecks(reads[i], found[i], false);
    }
    items.splice(at, 0, ...found.flat());
    const rest = seen.reads.slice(input.maxReads);
    if (rest.length)
      add({
        ...base,
        id: id("reads"),
        title: "Slow and failed requests, " + rest.length + " more",
        status: "not-checked",
        reason:
          "The page makes " +
          seen.reads.length +
          " requests and the limit is " +
          input.maxReads +
          ". Not tested: " +
          rest
            .slice(0, 5)
            .map((r) => r.label)
            .join(", ") +
          (rest.length > 5 ? " and " + (rest.length - 5) + " more" : "") +
          (rest.every((r) => r.shared)
            ? ". Other pages make these requests too"
            : ""),
        next:
          "Run again with --max-reads=" + Math.min(40, seen.reads.length) + ".",
      });
    if (input.accessibility && (heard.silent.size || heard.spoken))
      report(
        "announced",
        "Screen readers are told about errors",
        heard.silent.size
          ? {
              status: "broke",
              reason:
                "The page shows an error that a screen reader does not announce · " +
                [...heard.silent.values()]
                  .slice(0, 3)
                  .map(([first, ...more]) =>
                    more.length
                      ? first +
                        " (" +
                        more.length +
                        " more " +
                        (more.length === 1
                          ? "request shows"
                          : "requests show") +
                        " the same message)"
                      : first,
                  )
                  .join(" · "),
              next: 'Put the message in an element with role="alert".',
            }
          : { status: "passed" },
      );

    async function accessibility() {
      await step(page.path + " · labels and contrast");
      try {
        const found = await checkAccessibility(browser, project, visit);
        if (found) {
          report("labels", "Controls and images have names", found.names);
          report("contrast", "Text can be read", found.contrast);
          report("keyboard", "Works without a mouse", found.keyboard);
        }
      } catch (error) {
        report("labels", "Labels and contrast", {
          status: "look-at",
          reason:
            error instanceof Error ? error.message : "They could not be tested",
        });
      }
    }
    async function interactions() {
      try {
        if (seen!.reads.length) {
          await step(page.path + " · text while loading");
          const flash = await checkEmptyFlash(browser, project, visit);
          if (flash) report("empty", "Says it is loading", flash);
        }
        await step(page.path + " · scrolling and focus");
        const scroll = await checkScroll(browser, project, visit);
        if (scroll) report("scroll", "Areas scroll to their end", scroll);
        const focus = await checkFocus(browser, project, visit);
        if (focus) report("focus", "Fields can be left", focus);
        await step(page.path + " · clicks");
        // A click that repeats a request of the page itself adds nothing.
        const clicks = await discoverClicks(browser, project, visit);
        for (const click of clicks.slice(0, maxClicks)) {
          await step(page.path + " · " + click.name);
          report(
            "click-" + click.id,
            "Failed " + click.read.label + " after " + click.name,
            await checkClick(
              browser,
              project,
              visit,
              click,
              listen(click.name),
            ),
          );
        }
        // One control shows how the page handles a lost connection.
        const offline = clicks[0] && (await lostConnection(clicks[0]));
        if (offline)
          report("offline", "Works again after going offline", offline);
        if (clicks.length > maxClicks)
          report("clicks", "More controls that load data", {
            status: "look-at",
            reason:
              clicks.length -
              maxClicks +
              " more were found and not tested. The limit is " +
              maxClicks,
          });
        const fields = await findSearch(browser, project, visit);
        for (const [i, field] of fields.entries()) {
          await step(page.path + " · " + field.name);
          const found = await checkSearch(browser, project, visit, field);
          if (found)
            report("search-" + (i + 1), "Fast typing in " + field.name, found);
        }
        const forms = await findForms(browser, project, visit);
        for (const form of forms.slice(0, maxForms)) await saves(form, visit);
        const actions = await findActions(browser, project, visit);
        let opened = 0;
        for (const action of actions.slice(0, maxActions)) {
          await step(page.path + " · " + action.name);
          const { outcome, forms = [] } = await checkAction(
            browser,
            project,
            visit,
            action,
            saveFixes,
          );
          if (outcome)
            report(
              "action-" + action.id,
              "Failed request after " + action.name,
              outcome,
            );
          for (const form of forms.slice(0, maxForms - opened)) {
            opened++;
            await saves(
              form,
              { ...visit, opener: action.selector },
              "dialog-" + action.id + "-",
            );
          }
        }
        if (actions.length > maxActions)
          report("actions", "More buttons that change something", {
            status: "look-at",
            reason:
              actions.length -
              maxActions +
              " more were found and not tested. The limit is " +
              maxActions,
          });
      } catch (error) {
        report("clicks", "Clicks and forms", {
          status: "look-at",
          reason:
            error instanceof Error ? error.message : "They could not be tested",
        });
      }
    }
    async function saves(form: SimpleForm, where: Visit, prefix = "") {
      await step(page.path + " · " + form.name);
      const { failed, double, sent, session, rejected, silent } =
        await checkForm(
          browser,
          project,
          where,
          form,
          saveFixes,
          listen(form.name),
        );
      const name = prefix + "form-" + (form.index + 1);
      if (failed)
        report(name + "-failed", "Failed save with " + form.name, failed);
      if (double)
        report(name + "-double", "Double click on " + form.name, double);
      if (sent)
        report(name + "-sent", "Typed text is sent with " + form.name, sent);
      if (session)
        report(
          name + "-session",
          "Session expires before " + form.name,
          session,
        );
      if (rejected)
        report(
          name + "-rejected",
          "Refused values with " + form.name,
          rejected,
        );
      const added = failed && (await checkAdded(browser, project, where, form));
      if (added)
        report(name + "-added", "New entry shows after " + form.name, added);
      if (silent)
        report(name, form.name, {
          status: "look-at",
          reason:
            "The form sent nothing when it was filled with made-up values, so its save was not tested",
        });
    }
    async function lostConnection(click: ClickRead) {
      await step(page.path + " · offline");
      return checkOffline(browser, project, visit, click);
    }
    async function layoutChecks(report: ScanReport) {
      const link = report.dir + "/report.html";
      const names: Record<string, string> = {
        desktop: "Controls work at 1280px",
        mobile: "Controls work at 375px",
        expand: "Long text fits",
      };
      const errors = [
        ...new Set(report.rows.flatMap((r) => r.confirmedErrors ?? [])),
      ];
      const blocked = report.rows
        .flatMap((r) => r.runtime?.blocked ?? [])
        .find((b) => b.impact === "incomplete");
      const seenErrors = report.rows.flatMap(
        (r) => r.runtime?.pageErrors ?? [],
      );
      const server = report.rows
        .flatMap((r) => r.runtime?.failedResponses ?? [])
        .find((r) => r.status >= 500);
      add({
        ...base,
        id: id("opens"),
        title: opens,
        status: errors.length
          ? "broke"
          : blocked
            ? "not-checked"
            : seenErrors.length || server
              ? "look-at"
              : "passed",
        reason: errors.length
          ? "Uncaught exception on every load · " + errors[0]
          : blocked
            ? blocked.method +
              " " +
              blocked.target +
              " was blocked, so the page did not get all of its data"
            : seenErrors.length
              ? "Uncaught exception on some loads · " + seenErrors[0]
              : server
                ? server.method +
                  " " +
                  server.target +
                  " returned " +
                  server.status
                : undefined,
        next: blocked && !errors.length ? report.summary?.next : undefined,
        evidence: [link],
      });
      for (const row of report.rows)
        add({
          ...base,
          id: id(row.name),
          title: names[row.name] ?? row.name,
          ...judgeLayout(row, report, input.strict),
        });
    }
    // Returns false when a result that was found next to other checks needs a
    // second look.
    async function readChecks(read: Read, to: VerifyItem[], busy: boolean) {
      const title = {
        slow: "Slow " + read.label,
        failed: "Failed " + read.label,
      };
      const scanRead = () =>
        run({
          ...read.input,
          networkOnly: true,
          slowMs: input.slowMs,
          loading: page.loading,
          errorMarker: page.errorMarker,
          profiles: ["desktop"],
        });
      let first: ScanReport;
      try {
        first = await scanRead();
      } catch (error) {
        add(
          {
            ...base,
            id: id("read-" + read.id),
            title: "Slow and failed " + read.label,
            status: "not-checked",
            reason: problemOf(error, "The scan failed."),
          },
          to,
        );
        return !busy;
      }
      const context = {
        ready: !!ready,
        optional: page.optionalReads?.includes(read.path) ?? false,
        notices: seen!.notices,
        bound: !!seen!.ready,
      };
      const judgeBoth = (report: ScanReport) => ({
        slow: judgeRead(
          report.rows.find((r) => r.name === "slow"),
          context,
        ),
        failed: judgeFailed(report.rows),
      });
      // One failure can hide what happens when the retries run out as well.
      function judgeFailed(rows: Row[]) {
        const forGood = judgeRead(
          rows.find((r) => r.name.startsWith("fails-")),
          context,
        );
        const retry = rows.find((r) => r.name.startsWith("retry-"));
        return forGood.status === "passed" && retry?.recovery !== "not-retried"
          ? judgeRead(retry, context)
          : forGood;
      }
      const results = judgeBoth(first);
      // A scan repeats a request that fails for good.
      const twice = first.rows.some((r) => r.status === "confirmed");
      const suspicious =
        results.slow.status === "broke" ||
        (results.failed.status === "broke" && !twice);
      if (
        busy &&
        (suspicious || first.rows.some((r) => r.status === "incomplete"))
      )
        return false;
      const shown = first.rows.find((r) =>
        r.name.startsWith("fails-"),
      )?.failure;
      if (shown?.kind === "error-shown")
        listen(
          read.label,
          shown.message,
        )(shown.announced ?? shown.via === "alert");
      // A failure only counts when it happens again.
      const again = suspicious ? judgeBoth(await scanRead()) : undefined;
      for (const kind of ["slow", "failed"] as const) {
        let found: Judged = results[kind];
        if (
          found.status === "broke" &&
          !(kind === "failed" && twice) &&
          again?.[kind].status !== "broke"
        )
          found = {
            status: "not-checked",
            reason: "It failed once and not the second time. " + found.reason,
            next: "Run verify again.",
          };
        add(
          {
            ...base,
            id: id(kind + "-" + read.id),
            title: title[kind],
            ...found,
            evidence: [first.dir + "/report.html"],
          },
          to,
        );
      }
      return true;
    }
  }

  // Development servers that serve modules one by one show what a page uses.
  const unproven = plan.unmapped.filter((f) => !uses(f));
  const named = plan.pages.some((p) => p.named);
  if (unproven.length)
    add({
      id: "change#unmapped",
      source: "built-in",
      title:
        unproven.length === 1
          ? unproven[0]
          : unproven.length + " changed files, such as " + unproven[0],
      status: named ? "look-at" : "not-checked",
      reason: named
        ? "No page could be matched to it. Only the pages you named were checked"
        : "No checked page uses it",
      next: named
        ? undefined
        : "Name the page that shows it, for example frontend-chaos verify /orders.",
    });
  for (const route of plan.dynamic)
    add({
      id: route.path + "#opens",
      source: "built-in",
      page: route.path,
      title: "Opens without errors",
      status: "not-checked",
      reason: "This page needs a real address",
      next: "Name one that exists in your test data.",
    });
  if (plan.skipped.length)
    add({
      id: "change#limit",
      source: "built-in",
      title: plan.skipped.length + " more affected pages",
      status: "not-checked",
      reason:
        "The limit is " +
        input.maxPages +
        " pages. Skipped " +
        plan.skipped.slice(0, 5).join(", "),
      next:
        "Run again with --max-pages=" +
        Math.min(50, plan.pages.length + plan.skipped.length) +
        ".",
    });
  if (plan.gitProblem)
    add({
      id: "change#git",
      source: "built-in",
      title: "Changed files",
      status: "look-at",
      reason: plan.gitProblem + " Only the named pages were checked",
    });
  if (!plan.pages.length && !plan.dynamic.length)
    add({
      id: "change#none",
      source: "built-in",
      title: "Pages affected by the change",
      status: "not-checked",
      reason: "No changed UI file was found",
      next: "Name a page, or choose another base with --base.",
    });

  // Scenarios run once, and again if they do not pass.
  const paths = plan.pages.map((p) => p.path.split("?")[0]);
  const changed = Object.keys(change.files);
  const touches = (s: ScenarioPlan) =>
    s.files.some((x) =>
      changed.some((f) => (x.endsWith("/") ? f.startsWith(x) : f === x)),
    );
  const linked = new Set(checklist?.items.flatMap((i) => i.scenarios) ?? []);
  const chosen = scenarios.filter(
    (s) =>
      !s.file ||
      input.scenarios.includes(s.file) ||
      (!linked.has(s.file) &&
        (paths.includes(s.plan.path.split("?")[0]) || touches(s.plan))),
  );
  const outcomes = new Map<Loaded, Judged>();
  async function runScenario(s: Loaded) {
    const old = outcomes.get(s);
    if (old) return old;
    await step("scenario · " + s.plan.name);
    const auth =
      authPages.includes(s.plan.path.split("?")[0]) && !config.storageState;
    const project = auth
      ? { ...config, storageState: ".frontend-chaos/session/state.json" }
      : config;
    let result: Judged;
    try {
      const trials = [];
      for (let i = 0; i < 2; i++) {
        trials.push(
          await execute(
            browser,
            new URL(config.origin).origin,
            s.plan as unknown as object,
            { project },
          ),
        );
        if (trials[0].status === "pass") break;
      }
      const evidence = [trials[0].dir + "/report.html"];
      const verdict = trials[0].status === "pass" ? "pass" : classify(trials);
      const failed = trials.find((t) => t.status === "fail");
      const stuck = trials.find((t) => t.status === "error");
      result =
        verdict === "pass"
          ? { status: "passed", evidence }
          : verdict === "fail"
            ? {
                status: "broke",
                reason:
                  failed && "saveProblems" in failed
                    ? failed.actual + ". The save failed 2 of 2 times"
                    : failed && "expected" in failed
                      ? "Expected " +
                        String(failed.expected) +
                        ("count" in s.plan.expect
                          ? " " + s.plan.expect.method + " " + s.plan.expect.url
                          : "") +
                        ", got " +
                        String(failed.actual) +
                        ". Repeated 2 of 2"
                      : "The assertion failed twice",
                next:
                  failed && "saveProblems" in failed
                    ? failed.saveProblems?.map((p) => saveFixes[p]).join(" ")
                    : undefined,
                evidence,
              }
            : {
                status: "not-checked",
                reason:
                  stuck && "error" in stuck
                    ? "It stopped at " + stuck.stage + ". " + stuck.error
                    : "The result changed between two runs",
                next: "Fix the scenario or the page, then run verify again.",
                evidence,
              };
    } catch (error) {
      result = {
        status: "not-checked",
        reason: error instanceof Error ? error.message : "It could not run.",
      };
    }
    outcomes.set(s, result);
    return result;
  }
  for (const s of chosen)
    add({
      id: "scenario#" + s.plan.name,
      source: "scenario",
      page: s.plan.path,
      title: s.plan.name,
      ...(await runScenario(s)),
    });
  for (const p of problems)
    add({
      id: "scenario#" + basename(p.file, ".json"),
      source: "scenario",
      title: p.file,
      status: "not-checked",
      reason: p.reason,
    });

  // Ask for both save tests wherever changed code sends data.
  for (const file of changed) {
    if (change.files[file] === "deleted") continue;
    const users = plan.pages.filter(
      (p) => p.files.includes(file) || uses(file),
    );
    if (!isUi(file) && !users.length) continue;
    if (!/\.([cm]?[jt]sx?|vue|svelte|astro|html)$/i.test(file)) continue;
    const sends = sendsData(readFileSync(file, "utf8"));
    if (sends === "no") continue;
    const related = [...outcomes.keys()].filter(
      (s) =>
        s.plan.files.includes(file) ||
        users.some((p) => p.path.split("?")[0] === s.plan.path.split("?")[0]),
    );
    for (const test of saveTests)
      if (!related.some((s) => test.covers(s.plan)))
        add({
          id: file + "#" + test.id,
          source: "built-in",
          page: users[0]?.path,
          title: test.title,
          status: sends === "yes" ? "not-checked" : "look-at",
          reason:
            sends === "yes"
              ? file + " sends data and no scenario " + test.missing
              : file +
                " contains a form. If it sends data, nothing tests " +
                test.subject,
          next:
            test.next +
            (users.length ? "." : ', and list "' + file + '" under files.'),
        });
  }

  if (checklist) {
    if (!isApproved(checklist))
      add({
        id: "request#approval",
        source: "request",
        title: "Checklist approval",
        status: "not-checked",
        reason: checklist.approval
          ? "The checklist changed after it was approved"
          : "The developer has not approved the checklist",
        next: "The developer runs frontend-chaos checklist approve.",
      });
    for (const item of checklist.items) {
      const results: Judged[] = [];
      for (const file of item.scenarios) {
        const name = file.replace(/^\.\//, "");
        const known =
          scenarios.find((s) => s.file === name) ??
          loadScenarios([name]).found.find((s) => s.file === name);
        results.push(
          known
            ? await runScenario(known)
            : { status: "not-checked", reason: name + " could not be read" },
        );
      }
      const worst =
        results.find((r) => r.status === "broke") ??
        results.find((r) => r.status === "not-checked");
      add({
        id: "request#" + item.id,
        source: "request",
        title: item.text,
        status: !results.length ? "not-checked" : (worst?.status ?? "passed"),
        reason: results.length ? worst?.reason : "No scenario tests it",
        next: results.length ? worst?.next : "Link a scenario to this item.",
        evidence: results.flatMap((r) => r.evidence ?? []),
      });
    }
  }

  let fixed = 0;
  if (before) {
    for (const item of items) {
      item.before = before.items.find((i) => i.id === item.id)?.status;
      // Passing after the test itself was edited is not evidence of a fix.
      const file = scenarios.find(
        (s) => item.id === "scenario#" + s.plan.name,
      )?.file;
      if (
        item.before === "broke" &&
        item.status === "passed" &&
        file &&
        before.inputs[file] !== inputs[file]
      ) {
        item.status = "look-at";
        item.reason = "It failed last time, and the scenario was edited since.";
      }
      if (item.before === "broke" && item.status === "passed") fixed++;
    }
    const wanted = (id: string) =>
      /#(?:labels|contrast|announced)$/.test(id)
        ? input.accessibility
        : input.clicks;
    // A check that vanished proves nothing. Missing advice is not a gap.
    for (const old of before.items)
      if (
        !items.some((i) => i.id === old.id) &&
        (input.strict || !isInteraction(old.id)) &&
        !(isInteraction(old.id) && !wanted(old.id)) &&
        (old.status === "passed" || old.status === "broke")
      )
        add({
          ...old,
          status: "not-checked",
          before: old.status,
          reason: "This check ran last time but not now",
          next: "If it was removed on purpose, start a new verify without the old result.",
          evidence: [],
        });
  }
  const result: VerifyResult = {
    schemaVersion: 1,
    dir,
    verdict: judge(items, checked),
    finishedAt: new Date().toISOString(),
    previous,
    base: change.base || undefined,
    files: change.files,
    inputs,
    pages: plan.pages.map((p) => p.path),
    fixed,
    checklist: !checklist
      ? "none"
      : isApproved(checklist)
        ? "approved"
        : "not-approved",
    items,
  };
  // An edit during the run would make the result describe code that never ran.
  if (!plan.gitProblem) {
    const now = readChange(input.base ? change.base : undefined);
    if (JSON.stringify(now.files) !== JSON.stringify(change.files)) {
      add({
        id: "change#edited",
        source: "built-in",
        title: "Changed files",
        status: "not-checked",
        reason: "Files changed while the checks were running",
        next: "Run verify again.",
      });
      result.verdict = judge(items, checked);
    }
  }
  save(join(dir, "result.json"), json(result));
  save(join(dir, "report.html"), renderVerify(result));
  await progress?.({
    dir,
    completed: done,
    total: done,
    check: result.verdict,
    attempt: 0,
  });
  return result;
}

const isInteraction = (id: string) =>
  /#(?:click-|clicks$|action-|actions$|dialog-|form-\d|search-\d|offline$|empty$|scroll$|focus$|labels$|contrast$|keyboard$|announced$)/.test(
    id,
  );
const maxClicks = 4,
  maxForms = 3,
  maxActions = 6;
// A project that passed before must not fail only because it was upgraded.
function advise(found: Outcome, strict: boolean): Outcome {
  if (strict || found.status !== "broke") return found;
  return {
    status: "look-at",
    reason: found.reason,
    next: [found.next, "Use --strict to let this fail the change."]
      .filter(Boolean)
      .join(" "),
  };
}
const saveTests = [
  {
    id: "double-click",
    title: "Double click on save",
    covers: testsDoubleClick,
    missing: "double-clicks it",
    subject: "a double click",
    next: "Add a scenario in chaos/ with a doubleClick step that expects one request",
  },
  {
    id: "failed-save",
    title: "Failed save",
    covers: testsFailedSave,
    missing: "makes that request fail",
    subject: "a failed save",
    next: "Add a scenario in chaos/ that makes the request fail and expects failedSave",
  },
];
const saveFixes: Record<SaveProblem, string> = {
  "false-success": "Show the success message only after the request succeeded.",
  "no-error": "Show an error message when the save fails.",
  "still-loading": "Stop the loading state and show an error message.",
  "lost-text": "Keep what the user entered until the save succeeds.",
  "dead-retry": "Make the retry button send the request again.",
};
type Judged = {
  status: ItemStatus;
  reason?: string;
  next?: string;
  evidence?: string[];
};
// Controls in web components and iframes were not measured before 1.6.
const isNested = (id: string) => id.startsWith("frame ") || id.includes(">>");
export function judgeLayout(
  row: Row,
  report: ScanReport,
  strict = true,
): Judged {
  const evidence = [report.dir + "/report.html"];
  const defects = (report.defects ?? []).filter(
    (d) => d.confirmed && d.checks.includes(row.name),
  );
  const crops = closeups(report, 20)
    .filter((f) => row.crops?.some((c) => join(report.dir, c) === f))
    .slice(0, 3);
  const repeated = row.reproduction?.attempts ?? 2;
  const onlyNested = row.geometry?.problems.every(
    (p, i) =>
      isNested(p.id) ||
      p.confidence !== "high" ||
      row.reproduction?.controlMatches?.[i] !== repeated,
  );
  if (row.controlsStatus === "confirmed")
    return {
      status: onlyNested && !strict ? "look-at" : "broke",
      reason:
        defects
          .slice(0, 3)
          .map((d) => d.title)
          .join(". ") +
        " at " +
        row.width +
        "px. Repeated " +
        repeated +
        " of " +
        repeated,
      next:
        onlyNested && !strict
          ? [defects[0]?.fix, "Use --strict to let this fail the change."]
              .filter(Boolean)
              .join(" ")
          : defects[0]?.fix,
      evidence: [...evidence, ...crops],
    };
  if (row.status === "incomplete")
    return { status: "not-checked", reason: row.detail, evidence };
  if (row.geometry && !row.geometry.evaluated)
    return {
      status: "not-checked",
      reason: "No controls were found on the page",
      next: "Give a ready marker that appears once the page has loaded.",
      evidence,
    };
  // Exceptions are reported by the page check.
  const layout =
    row.geometry?.errors.length || row.findings?.length || row.unmeasured;
  if (row.status === "review" || row.status === "confirmed")
    return layout || !row.runtime?.pageErrors
      ? { status: "look-at", reason: row.detail, evidence }
      : { status: "passed", evidence };
  return { status: "passed", evidence };
}
export function judgeRead(
  row: Row | undefined,
  {
    ready,
    optional,
    notices,
    bound = false,
  }: {
    ready: boolean;
    optional: boolean;
    notices: string[];
    // The ready marker was seen to appear only with the data.
    bound?: boolean;
  },
): Judged {
  if (!row) return { status: "not-checked", reason: "The check did not run." };
  const slow = row.name === "slow";
  const soften = (found: Judged): Judged =>
    optional
      ? {
          ...found,
          status: "look-at",
          reason: "Marked as optional. " + found.reason,
        }
      : found;
  let failure = row.failure;
  // Words that are always on the page say nothing about this failure. The check
  // that keeps failing has already left them out.
  if (failure?.via === "text" && !row.name.startsWith("fails-")) {
    const lines = failure.lines?.filter((l) => !notices.includes(l)) ?? [];
    failure = lines.length ? { ...failure, lines } : { kind: "silent" };
  }
  if (failure && row.name.startsWith("fails-")) {
    if (failure.data === "kept" && row.status === "pass")
      return { status: "passed" };
    if (failure.retrying) return { status: "look-at", reason: row.detail };
    if (failure.kind !== "error-shown" && failure.data === "unknown")
      return { status: "not-checked", reason: row.detail };
    if (
      (failure.kind === "blank" || failure.kind === "stuck-loading") &&
      row.status !== "confirmed"
    )
      return { status: "not-checked", reason: row.detail };
  }
  // Every request on the page is tested, including ones users never notice.
  // Without a marker that depends on the data, silence stays an open question.
  if (
    failure?.kind === "silent" &&
    bound &&
    failure.readyGone &&
    row.status === "confirmed"
  )
    return soften({
      status: "broke",
      reason: failure.saysEmpty
        ? "The request kept failing, and the page said that there is nothing to show instead of showing an error"
        : "The page showed no data and no error message after the request kept failing",
      next: failure.saysEmpty
        ? "Show an error message with a way to try again instead of the empty state."
        : "Show a message with a way to try again when the request fails.",
    });
  if (failure)
    switch (failure.kind) {
      case "blank":
        return {
          status: "broke",
          reason: "The page went blank after the request failed",
          next: "Catch the error and show a message with a way to try again.",
        };
      case "stuck-loading":
        return soften({
          status: "broke",
          reason: "The page kept loading and never showed an error",
          next: "Show a message when the request fails.",
        });
      case "silent":
        return soften({
          status: "not-checked",
          reason: "The request failed, and no error message was found",
          next: "Show a message. If it already does, give its selector as the error marker. If users do not need to know, list the request under optionalReads.",
        });
      case "error-shown":
        return row.runtime?.pageErrors
          ? {
              status: "look-at",
              reason:
                "It shows an error, but also throws · " +
                row.runtime.pageErrors[0],
            }
          : { status: "passed" };
    }
  if (slow && !ready)
    return {
      status: "not-checked",
      reason: "Nothing on the page proves that the data arrived",
      next: "Give a ready marker that appears once the data is shown.",
    };
  if (row.status === "incomplete")
    return { status: "not-checked", reason: row.detail };
  if (row.recovery === "persistent-loading")
    return soften({
      status: "broke",
      reason: "The page was still loading after the data had arrived",
    });
  if (row.status === "pass") return { status: "passed" };
  return { status: "look-at", reason: row.detail };
}

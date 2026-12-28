import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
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
  isInert,
  isUi,
  mapPages,
  matchesRoute,
  readChange,
  type Change,
  type PageMap,
} from "./change.js";
import { findAddresses } from "./addresses.js";
import { testsOf, type Tested } from "./linked.js";
import { checkPath } from "./check-path.js";
import { checklistFile, isApproved, readChecklist } from "./checklist.js";
import { discover, type Discovery, type Read } from "./discover.js";
import {
  checkClick,
  checkForm,
  discoverClicks,
  findForms,
  nothingAlone,
  watchAlone,
  type Outcome,
  type SimpleForm,
  type Visit,
} from "./interact.js";
import { checkAction, checkEmptyFlash, findActions } from "./actions.js";
import { checkAdded, checkFocus, checkScroll } from "./areas.js";
import { checkAccessibility } from "./accessibility.js";
import { checkOffline, checkSearch, findSearch } from "./harder.js";
import { configFile, type ProjectConfig } from "./project.js";
import { atOnce, Queue, type Group } from "./queue.js";
import {
  closeups,
  messagesOf,
  normalPage,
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
// SKIPPED means that the change cannot reach a page, so there was nothing to do.
export type Verdict = "PASS" | "FAIL" | "INCOMPLETE" | "SKIPPED";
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
export const exitCode = {
  PASS: 0,
  FAIL: 1,
  INCOMPLETE: 2,
  SKIPPED: 0,
} as const;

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
  let map: PageMap = {
    pages: [],
    dynamic: [],
    related: [],
    routes: [],
    unmapped: [],
    ignored: [],
  };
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
  const others = map.pages.filter(
    (r) => !pages.some((p) => pathOf(p.path) === r.path),
  );
  const extra = input.only ? [] : others;
  const dynamic = map.dynamic.filter(
    (r) => !input.pages.some((p) => matchesRoute(r.path, p.path)),
  );
  // Whoever signs in to check a page means the other changed pages as well.
  const auth =
    (input.pages.length > 0 && input.pages.every((p) => p.auth)) || undefined;
  const room = Math.max(0, input.maxPages - pages.length);
  // A few pages that show data from changed server code.
  const related = input.only
    ? []
    : map.related.filter(
        (r) => !pages.some((p) => matchesRoute(r.path, p.path)),
      );
  const tried = related.slice(
    0,
    Math.min(maxRelated, Math.max(0, room - extra.length)),
  );
  const nothing =
    !input.only &&
    !pages.length &&
    !extra.length &&
    !map.dynamic.length &&
    !tried.length;
  const files = Object.keys(change.files);
  // Without file routes, look at the start page and see what it really loads.
  // Code or settings that lead to no page can still break every page.
  const general =
    nothing && !map.unmapped.length ? files.filter((f) => !isInert(f)) : [];
  const probe = nothing && (map.unmapped.length > 0 || general.length > 0);
  return {
    input,
    change,
    gitProblem,
    probe,
    general,
    inert: nothing && files.length > 0 && !probe,
    routes: map.routes,
    startPath,
    pages: [
      ...pages,
      ...extra
        .slice(0, room)
        .map((r) => ({ path: r.path, files: r.files, named: false, auth })),
      ...tried.map((r) => ({
        path: r.path,
        files: r.files,
        named: false,
        auth,
      })),
      ...(probe ? [{ path: startPath, files: [], named: false }] : []),
    ] as (VerifyInput["pages"] extends (infer P)[] | undefined
      ? P & { files: string[]; named: boolean }
      : never)[],
    skipped: extra.slice(room).map((r) => r.path),
    untried: related.slice(tried.length).map((r) => r.path),
    dynamic: input.only ? [] : dynamic,
    left: input.only
      ? [...others, ...dynamic].map((r) => r.path)
      : ([] as string[]),
    unmapped: map.unmapped,
    ignored: map.ignored,
  };
}

// Pages often share most of their files, so name only some of them.
export const shortFiles = <T extends { files: string[] }>(page: T) => ({
  ...page,
  files: page.files.slice(0, 5),
  ...(page.files.length > 5 ? { moreFiles: page.files.length - 5 } : {}),
});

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
  // Shows where the time went.
  const started = Date.now();
  const timing: { check: string; from: number; seconds: number }[] = [];
  const timed = async <T>(check: string, run: () => Promise<T>) => {
    const from = Date.now();
    await step(check);
    try {
      return await run();
    } finally {
      timing.push({
        check,
        from: Math.round((from - started) / 1000),
        seconds: Math.round((Date.now() - from) / 100) / 10,
      });
    }
  };
  const loaded = new Set<string>();
  // Saves that the built-in checks tried, to match them with the changed files.
  const tested: Tested[] = [];
  const sending = Object.keys(change.files).some(
    (f) =>
      change.files[f] !== "deleted" &&
      sourceFile.test(f) &&
      sendsData(readFileSync(f, "utf8")) !== "no",
  );
  const authPages: string[] = [];

  // A marker that a named page shows after sign-in may be on other pages too.
  const markers = [
    ...new Set(input.pages.flatMap((p) => (p.auth && p.ready) || [])),
  ];
  // Pages such as /orders/[id] need the address of a real order.
  const seekers = plan.dynamic.slice(0, 20);
  let looked: string[] = [],
    signedOut: string | undefined;
  if (seekers.length) {
    const auth =
      input.pages.length > 0 && input.pages.every((p) => p.auth)
        ? true
        : undefined;
    const found = new Map<string, string>();
    // The same address as last time keeps the results comparable.
    for (const { path } of seekers) {
      const old = before?.pages.find((p) => matchesRoute(path, p));
      if (old) found.set(path, old);
    }
    const wanted = seekers.map((r) => r.path).filter((p) => !found.has(p));
    if (wanted.length)
      await timed("addresses for " + wanted.length + " pages", async () => {
        const project = await scanProject(config, {
          path: plan.startPath,
          auth,
          ready: "body",
        });
        const result = await findAddresses(browser, project, {
          wanted,
          routes: plan.routes,
          first: [...input.pages.map((p) => p.path), plan.startPath],
          timeoutMs: input.timeoutMs,
        });
        looked = result.looked;
        signedOut = result.signedOut;
        for (const [route, address] of result.found) found.set(route, address);
      }).catch((error) => {
        // Without a usable session, no page was opened at all.
        if (/session|cookies|storage/i.test(String(error?.message)))
          signedOut = error.message;
      });
    for (const route of seekers) {
      const address = found.get(route.path);
      if (!address) continue;
      plan.dynamic.splice(plan.dynamic.indexOf(route), 1);
      if (plan.pages.length < input.maxPages)
        plan.pages.push({
          path: address,
          files: route.files,
          named: false,
          auth,
        } as (typeof plan.pages)[number]);
      else plan.skipped.push(address);
    }
  }
  for (let page of plan.pages) {
    const base = { source: "built-in" as const, page: page.path };
    const id = (name: string) => page.path + "#" + name;
    const opens = "Opens without errors";
    const missed = (reason: string, next?: string) =>
      add({
        ...base,
        id: id("opens"),
        title: opens,
        status: "not-checked",
        reason,
        next,
      });
    const look = async (auth?: boolean) => {
      const project = await scanProject(config, {
        path: page.path,
        auth,
        ready: page.ready ?? "body",
      });
      const seen = await timed(page.path + " · opening", () =>
        discover(browser, project, {
          path: page.path,
          ready: page.ready,
          loading: page.loading,
          timeoutMs: input.timeoutMs,
          limit: input.maxReads,
          markers: auth ? markers : [],
          other: [
            ...(config.startPath ? [config.startPath] : []),
            "/",
            ...plan.pages.map((p) => p.path),
          ].find((p) => p.split("?")[0] !== page.path.split("?")[0]),
          keep: (read) =>
            !!before?.items.some((i) => i.id === id("failed-" + read.id)),
        }),
      );
      return { project, seen };
    };
    let project: ProjectConfig, seen: Discovery;
    try {
      ({ project, seen } = await look(page.auth));
      // A page that nobody asked to sign in for can be public.
      if (page.auth && !page.named && (seen.problem || !seen.ready)) {
        const open = await look();
        if (!open.seen.problem) {
          ({ project, seen } = open);
          page = { ...page, auth: undefined };
          add({
            ...base,
            id: id("signed-out"),
            title: "Checked without the sign-in",
            status: "look-at",
            reason:
              "Nothing on the page was found that only a signed-in user sees",
            next: "If it needs the sign-in, name it with --auth and --ready=SELECTOR.",
          });
        }
      }
    } catch (error) {
      missed(problemOf(error, "Could not open it."));
      continue;
    }
    if (page.auth) authPages.push(page.path.split("?")[0]);
    if (seen.problem) {
      missed(seen.problem);
      continue;
    }
    checked++;
    // Every error that a check made the page show.
    const heard = { silent: new Map<string, string[]>(), spoken: false };
    // Several requests can lead to the same message. Report it once.
    const listen =
      (name: string, message = name) =>
      (announced: boolean | undefined) => {
        if (announced === false)
          heard.silent.set(message, [
            ...new Set([...(heard.silent.get(message) ?? []), name]),
          ]);
        else if (announced) heard.spoken = true;
      };
    for (const m of seen.modules) loaded.add(m);
    // Saved state needs a marker that only a signed-in page shows.
    const ready =
      seen.ready ??
      (project.storageState || page.auth ? undefined : page.ready);
    if (!ready && (project.storageState || page.auth)) {
      missed(
        "Nothing on the page was found that only a signed-in user sees",
        "Add --ready=SELECTOR with something that only shows after sign-in, such as the title of the page.",
      );
      continue;
    }
    const common = {
      path: page.path,
      ready,
      auth: page.auth,
      timeoutMs: input.timeoutMs,
    };
    // The page can save something or show a notice by itself. Learn that next to
    // other checks.
    const alone = input.clicks
      ? watchAlone(browser, project, {
          ...page,
          ready,
          timeoutMs: input.timeoutMs,
        }).catch(nothingAlone)
      : Promise.resolve(nothingAlone());
    // Every failed request is compared with the same normal page.
    let normal: ReturnType<typeof normalPage> | undefined;
    const usual = () =>
      (normal ??= normalPage(browser, project, {
        ...common,
        loading: page.loading,
      }).then(async (p) => p && { ...p, own: (await alone).lines }));
    const run = (extra: object) =>
      scan(
        browser,
        config,
        { ...common, ...extra },
        undefined,
        (event) =>
          event.attempt === 0
            ? undefined
            : progress?.({
                dir,
                completed: done,
                total: done + 1,
                check: page.path + " · " + event.check,
                attempt: event.attempt,
              }),
        usual,
      );
    try {
      await timed(page.path + " · layout", async () =>
        layoutChecks(
          await Promise.all(
            ["desktop", "mobile", "expand"].map((p) => run({ profiles: [p] })),
          ),
        ),
      );
    } catch (error) {
      await alone;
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
    type Report = (name: string, title: string, found: Outcome) => void;
    const reportTo =
      (to: VerifyItem[]): Report =>
      (name, title, found) =>
        add(
          { ...base, id: id(name), title, ...advise(found, input.strict) },
          to,
        );
    // Most of the time goes into waiting, so run several checks at once. Each
    // one has its own browser context. The report keeps their order.
    const tasks = new Queue(atOnce());
    const interactive = tasks.group(),
      readable = tasks.group();
    if (input.clicks) interactions(interactive);
    if (input.accessibility) accessibility(readable);
    const reads = seen.reads.slice(0, input.maxReads);
    const spare = seen.reads.slice(input.maxReads);
    const leaders = new Map<string, Read>();
    const slowOf = new Map<Read, Judged>();
    const results = new Map<Read, ReadResult>();
    const test = (read: Read) => {
      // Requests that are sent as one are also slow as one.
      const leader = read.batch && leaders.get(read.batch);
      if (read.batch && !leader) leaders.set(read.batch, read);
      tasks.add(() =>
        timed(page.path + " · " + read.label, async () => {
          const result = await readChecks(read, !leader);
          results.set(read, result);
          // A page can send a request only sometimes. Test another one instead.
          const next = result.unsent && spare.shift();
          if (next) {
            reads.push(next);
            test(next);
          }
        }),
      );
    };
    reads.slice().forEach(test);
    // Every untested request fails at once, to see which messages they lead to.
    // The ones that other pages make too can take the whole page down.
    if (input.accessibility)
      for (const group of [
        spare.filter((r) => !r.shared),
        spare.filter((r) => r.shared),
      ])
        if (group.length)
          tasks.add(() =>
            timed(page.path + " · messages of untested requests", async () => {
              const found = await messagesOf(
                browser,
                project,
                { ...common, loading: page.loading },
                group.map((r) => r.input),
                await usual(),
              ).catch(() => []);
              for (const { line, announced } of found)
                listen(
                  group.length === 1
                    ? group[0].label
                    : "one of " + group.length + " untested requests",
                  config.pageText === "off" ? undefined : line,
                )(announced);
            }),
          );
    await tasks.done();
    await alone;
    // Repeat what is doubtful with little else running next to it.
    const repeat = async (list: Read[]) => {
      const queue = new Queue(2);
      for (const read of list)
        queue.add(() =>
          timed(page.path + " · " + read.label + " · again", async () =>
            results.set(
              read,
              await readChecks(
                read,
                !read.batch || leaders.get(read.batch) === read,
                results.get(read),
              ),
            ),
          ),
        );
      await queue.done();
    };
    const doubtful = reads.filter((r) => results.get(r)!.doubtful);
    const failing = (r: Read) =>
      [results.get(r)!.slow, results.get(r)!.failed].some(
        (j) => j?.status === "broke",
      );
    const open = (r: Read) => {
      const { problem, unsent, slow, failed } = results.get(r)!;
      return (
        !!problem ||
        (!unsent &&
          [slow, failed].filter((j) => j?.status === "not-checked").length)
      );
    };
    const unfinished = doubtful.filter((r) => !failing(r));
    const sample = unfinished.slice(0, 2);
    const earlier = sample.map(open);
    await repeat([...doubtful.filter(failing), ...sample]);
    // If a second try helps none of them, it was not the load on the computer.
    if (sample.some((r, i) => Number(open(r)) < Number(earlier[i])))
      await repeat(unfinished.slice(2));
    for (const read of reads) {
      const { slow } = results.get(read)!;
      if (slow) slowOf.set(read, slow);
    }
    for (const read of reads) addRead(read, results.get(read)!);
    items.push(...interactive.items(), ...readable.items());
    const report = reportTo(items);
    const rest = spare;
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
    if (input.accessibility && rest.length && !heard.silent.size)
      add({
        ...base,
        id: id("announced"),
        title: "Screen readers are told about errors",
        status: "not-checked",
        reason:
          (heard.spoken
            ? "The messages that were seen are announced"
            : "No error message was seen") +
          ", but " +
          rest.length +
          (rest.length === 1
            ? " request was not tested"
            : " requests were not tested one by one"),
        next:
          "Run again with --max-reads=" + Math.min(40, seen.reads.length) + ".",
      });
    else if (input.accessibility && (heard.silent.size || heard.spoken))
      report(
        "announced",
        "Screen readers are told about errors",
        heard.silent.size
          ? {
              status: "broke",
              reason:
                "The page shows an error that a screen reader does not announce · " +
                [...heard.silent]
                  .slice(0, 3)
                  .map(
                    ([message, [first, ...more]]) =>
                      (message === first
                        ? first
                        : "“" + message + "” after " + first + " fails") +
                      (more.length
                        ? " (" +
                          more.length +
                          " more " +
                          (more.length === 1
                            ? "request shows"
                            : "requests show") +
                          " the same message)"
                        : ""),
                  )
                  .join(" · "),
              next: 'Put the message in an element with role="alert".',
            }
          : { status: "passed" },
      );

    function accessibility(group: Group) {
      group.add((to) =>
        timed(page.path + " · labels and contrast", async () => {
          const report = reportTo(to);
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
              reason: problemOf(error, "They could not be tested"),
            });
          }
        }),
      );
    }
    function interactions(all: Group) {
      let failed = false;
      const check = (
        group: Group,
        name: string,
        run: (report: Report) => Promise<void>,
      ) =>
        group.add((to) =>
          timed(page.path + " · " + name, async () => {
            const report = reportTo(to);
            try {
              await run(report);
            } catch (error) {
              if (!failed)
                report("clicks", "Clicks and forms", {
                  status: "look-at",
                  reason: problemOf(error, "They could not be tested"),
                });
              failed = true;
            }
          }),
        );
      if (seen!.reads.length)
        check(all, "text while loading", async (report) => {
          const flash = await checkEmptyFlash(browser, project, visit);
          if (flash) report("empty", "Says it is loading", flash);
        });
      check(all, "scrolling", async (report) => {
        const scroll = await checkScroll(browser, project, visit);
        if (scroll) report("scroll", "Areas scroll to their end", scroll);
      });
      check(all, "focus", async (report) => {
        const focus = await checkFocus(browser, project, visit);
        if (focus) report("focus", "Fields can be left", focus);
      });
      const clicked = all.group();
      check(clicked, "clicks", async () => {
        // A click that repeats a request of the page itself adds nothing.
        const clicks = await discoverClicks(browser, project, visit);
        for (const click of clicks.slice(0, maxClicks))
          check(clicked, click.name, async (report) =>
            report(
              "click-" + click.id,
              "Failed " + click.read.label + " after " + click.name,
              await checkClick(
                browser,
                project,
                visit,
                click,
                listen(click.name),
                (await alone).lines,
              ),
            ),
          );
        // One control shows how the page handles a lost connection.
        if (clicks[0])
          check(clicked, "offline", async (report) => {
            const offline = await checkOffline(
              browser,
              project,
              visit,
              clicks[0],
            );
            if (offline)
              report("offline", "Works again after going offline", offline);
          });
        if (clicks.length > maxClicks)
          clicked.add(async (to) =>
            reportTo(to)("clicks", "More controls that load data", {
              status: "look-at",
              reason:
                clicks.length -
                maxClicks +
                " more were found and not tested. The limit is " +
                maxClicks,
            }),
          );
      });
      const searches = all.group();
      check(searches, "search fields", async () => {
        const fields = await findSearch(browser, project, visit);
        for (const [i, field] of fields.entries())
          check(searches, field.name, async (report) => {
            const found = await checkSearch(browser, project, visit, field);
            if (found)
              report(
                "search-" + (i + 1),
                "Fast typing in " + field.name,
                found,
              );
          });
      });
      const filled = all.group();
      check(filled, "forms", async () => {
        const forms = await findForms(browser, project, visit);
        for (const form of forms.slice(0, maxForms)) saves(filled, form, visit);
        moreForms(filled, forms.length, "forms");
      });
      const pressed = all.group();
      check(pressed, "buttons that change something", async () => {
        const actions = await findActions(browser, project, visit);
        const chosen = actions.slice(0, maxActions);
        const opened = new Map<string, SimpleForm[]>();
        const groups = new Map(chosen.map((a) => [a.id, pressed.group()]));
        let left = chosen.length;
        for (const action of chosen)
          check(groups.get(action.id)!, action.name, async (report) => {
            try {
              const {
                outcome,
                forms = [],
                request,
                double,
              } = await checkAction(
                browser,
                project,
                visit,
                action,
                saveFixes,
                sending,
                await alone,
              );
              if (outcome && request)
                tested.push({
                  page: page.path,
                  request,
                  label: action.label,
                  marks: [],
                  failed: outcome,
                  double,
                });
              opened.set(action.id, forms);
              if (outcome)
                report(
                  "action-" + action.id,
                  "Failed request after " + action.name,
                  outcome,
                );
            } finally {
              // The first forms of the page count, not the fastest ones.
              if (!--left) {
                const all = chosen.flatMap((a) =>
                  (opened.get(a.id) ?? []).map((form) => ({ a, form })),
                );
                moreForms(pressed, all.length, "dialog-forms");
                all
                  .slice(0, maxForms)
                  .forEach(({ a, form }) =>
                    saves(
                      groups.get(a.id)!,
                      form,
                      { ...visit, opener: a.selector },
                      "dialog-" + a.id + "-",
                    ),
                  );
              }
            }
          });
        if (actions.length > maxActions)
          pressed.add(async (to) =>
            reportTo(to)("actions", "More buttons that change something", {
              status: "look-at",
              reason:
                actions.length -
                maxActions +
                " more were found and not tested. The limit is " +
                maxActions,
            }),
          );
      });
      function moreForms(group: Group, count: number, name: string) {
        if (count > maxForms)
          group.add(async (to) =>
            reportTo(to)(name, "More forms", {
              status: "look-at",
              reason:
                count -
                maxForms +
                " more were found and not tested. The limit is " +
                maxForms,
            }),
          );
      }
      function saves(
        group: Group,
        form: SimpleForm,
        where: Visit,
        prefix = "",
      ) {
        check(group, form.name, async (report) => {
          const {
            failed,
            double,
            sent,
            session,
            rejected,
            untested,
            silent,
            mixed,
            request,
          } = await checkForm(
            browser,
            project,
            where,
            form,
            saveFixes,
            listen(form.name),
            await alone,
          );
          if (request)
            tested.push({
              page: page.path,
              request,
              label: form.label,
              marks: form.marks,
              failed,
              double,
            });
          const name = prefix + "form-" + (form.index + 1);
          if (failed)
            report(name + "-failed", "Failed save with " + form.name, failed);
          if (double)
            report(name + "-double", "Double click on " + form.name, double);
          if (sent)
            report(
              name + "-sent",
              "Typed text is sent with " + form.name,
              sent,
            );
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
          const added =
            failed && (await checkAdded(browser, project, where, form));
          if (added)
            report(
              name + "-added",
              "New entry shows after " + form.name,
              added,
            );
          if (untested)
            report(name, form.name, {
              status: "look-at",
              reason:
                "The form was found but could not be opened and filled again, so its save was not tested",
              next: "Run verify again, or add a scenario for it.",
            });
          if (mixed)
            report(name, form.name, {
              status: "look-at",
              reason:
                "Only requests were seen that the page also sends by itself, so its save was not tested",
              next: "Add a scenario for it.",
            });
          if (silent)
            report(name, form.name, {
              status: "look-at",
              reason:
                "The form sent nothing when it was filled with made-up values, so its save was not tested",
            });
        });
      }
    }
    async function layoutChecks(reports: ScanReport[]) {
      const rows = reports.flatMap((r) => r.rows);
      const names: Record<string, string> = {
        desktop: "Controls work at 1280px",
        mobile: "Controls work at 375px",
        expand: "Long text fits",
      };
      const errors = [...new Set(rows.flatMap((r) => r.confirmedErrors ?? []))];
      const blocked = rows
        .flatMap((r) => r.runtime?.blocked ?? [])
        .find((b) => b.impact === "incomplete");
      const seenErrors = rows.flatMap((r) => r.runtime?.pageErrors ?? []);
      const server = rows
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
        next:
          blocked && !errors.length
            ? reports.find((r) =>
                r.rows.some((row) => row.runtime?.blocked?.includes(blocked)),
              )?.summary?.next
            : undefined,
        evidence: reports.map((r) => r.dir + "/report.html"),
      });
      for (const report of reports)
        for (const row of report.rows)
          add({
            ...base,
            id: id(row.name),
            title: names[row.name] ?? row.name,
            ...judgeLayout(row, report, input.strict, seen!.settled),
          });
    }
    // Make the request slow, then make it fail. An earlier doubtful result
    // only counts if it happens again.
    async function readChecks(
      read: Read,
      withSlow: boolean,
      earlier?: ReadResult,
    ): Promise<ReadResult> {
      let report: ScanReport;
      try {
        report = await run({
          ...read.input,
          networkOnly: true,
          slowMs: withSlow ? input.slowMs : undefined,
          loading: page.loading,
          errorMarker: page.errorMarker,
          profiles: ["desktop"],
        });
      } catch (error) {
        return {
          problem: problemOf(error, "The scan failed."),
          doubtful: !earlier,
        };
      }
      const { rows } = report;
      if (rows.length && rows.every((r) => r.network?.attempts === 0))
        return { unsent: true };
      const context = {
        ready: !!ready,
        optional: page.optionalReads?.includes(read.path) ?? false,
        notices: seen!.notices,
        bound: !!seen!.ready,
      };
      const slowRow = rows.find((r) => r.name === "slow"),
        forGoodRow = rows.find((r) => r.name.startsWith("fails-")),
        retryRow = rows.find((r) => r.name.startsWith("retry-"));
      // One failure can hide what happens when the retries run out as well.
      let failedRow = forGoodRow;
      let failed = judgeRead(forGoodRow, context);
      if (failed.status === "passed" && retryRow?.recovery !== "not-retried") {
        failedRow = retryRow;
        failed = judgeRead(retryRow, context);
      }
      let slow = withSlow ? judgeRead(slowRow, context) : undefined;
      // A scan repeats a request that fails for good.
      const twice = failedRow?.status === "confirmed";
      const evidence = [(earlier?.dir ?? report.dir) + "/report.html"];
      if (earlier) {
        const settle = (old: Judged | undefined, now: Judged): Judged =>
          (old?.status === "broke") === (now.status === "broke")
            ? now
            : old?.status !== "broke" && old?.status !== "not-checked"
              ? (old ?? now)
              : old.status === "broke"
                ? {
                    status: "not-checked",
                    reason:
                      "It failed once and not the second time. " + old.reason,
                    next: "Run verify again.",
                  }
                : {
                    status: "not-checked",
                    reason:
                      "It could not be checked the first time and failed the second time. " +
                      now.reason,
                    next: "Run verify again.",
                  };
        if (!twice) failed = settle(earlier.failed, failed);
        if (slow) slow = settle(earlier.slow, slow);
      }
      const doubtful =
        !earlier &&
        (slow?.status === "broke" ||
          (failed.status === "broke" && !twice) ||
          (failed.status === "not-checked" &&
            failedRow?.status === "incomplete") ||
          (slow?.status === "not-checked" && slowRow?.status === "incomplete"));
      const shown = forGoodRow?.failure;
      if (!doubtful && shown?.kind === "error-shown")
        listen(
          read.label +
            (shown.together
              ? ", which is sent together with " +
                shown.together +
                (shown.together === 1 ? " other," : " others,")
              : ""),
          config.pageText === "off" ? undefined : shown.message,
        )(shown.announced ?? shown.via === "alert");
      return {
        dir: earlier?.dir ?? report.dir,
        doubtful,
        slow: slow && { ...slow, evidence },
        failed: { ...failed, evidence },
      };
    }
    function addRead(read: Read, result: ReadResult) {
      if (result.unsent || result.problem) {
        add({
          ...base,
          id: id("read-" + read.id),
          title: "Slow and failed " + read.label,
          status: result.unsent ? "look-at" : "not-checked",
          reason: result.unsent
            ? "The page sent this request once and not again, so it was not tested"
            : result.problem,
        });
        return;
      }
      const leader = read.batch && leaders.get(read.batch);
      add({
        ...base,
        id: id("slow-" + read.id),
        title: "Slow " + read.label,
        ...(result.slow ??
          (leader ? slowOf.get(leader) : undefined) ?? {
            status: "not-checked",
            reason: "The check did not run",
          }),
      });
      add({
        ...base,
        id: id("failed-" + read.id),
        title: "Failed " + read.label,
        ...result.failed!,
      });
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
      reason:
        "This page needs a real address" +
        (signedOut
          ? ", and the pages that may link to one need a sign-in. " + signedOut
          : looked.length
            ? ", and no link to one was found on " + looked.join(", ")
            : ""),
      next: signedOut
        ? "Sign in again, or name one that exists in your test data."
        : "Name one that exists in your test data.",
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
  if (plan.left.length)
    add({
      id: "change#only",
      source: "built-in",
      title:
        plan.left.length === 1
          ? "1 more changed page"
          : plan.left.length + " more changed pages",
      status: "look-at",
      reason:
        "Only the named pages were checked, as asked. Left out " +
        plan.left.slice(0, 5).join(", "),
    });
  if (plan.gitProblem)
    add({
      id: "change#git",
      source: "built-in",
      title: "Changed files",
      status: "look-at",
      reason: plan.gitProblem + " Only the named pages were checked",
    });
  if (plan.general.length)
    add({
      id: "change#general",
      source: "built-in",
      title:
        plan.general.length === 1
          ? plan.general[0]
          : plan.general.length + " changed files, such as " + plan.general[0],
      status: "look-at",
      reason:
        "No page could be matched to it, so only " +
        plan.startPath +
        " was checked",
      next: "Name the pages that depend on it.",
    });
  if (plan.untried.length)
    add({
      id: "change#related",
      source: "built-in",
      title:
        plan.untried.length === 1
          ? "1 more page with data from changed server code"
          : plan.untried.length +
            " more pages with data from changed server code",
      status: "look-at",
      reason: "They were not checked. " + plan.untried.slice(0, 5).join(", "),
      next: "Name the ones that matter.",
    });
  if (plan.inert)
    add({
      id: "change#none",
      source: "built-in",
      title: "Pages affected by the change",
      status: "look-at",
      reason:
        "Only files that no page shows were changed, such as " +
        Object.keys(change.files)[0] +
        ", so no page was opened",
    });
  else if (!plan.pages.length && !plan.dynamic.length && !plan.left.length)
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
    if (!sourceFile.test(file)) continue;
    const source = readFileSync(file, "utf8");
    const sends = sendsData(source);
    if (sends === "no") continue;
    // The double click and the message belong to the form that calls it.
    if (serverActions.test(source)) {
      add({
        id: file + "#server",
        source: "built-in",
        page: users[0]?.path,
        title: file,
        status: "look-at",
        reason:
          "It runs on the server. The forms that use it got made-up answers, so its own code was not tested",
      });
      continue;
    }
    // The built-in checks may have tried every save of this file already.
    const own = testsOf(
      file,
      source,
      tested.filter((t) => users.some((p) => p.path === t.page)),
    );
    const related = [...outcomes.keys()].filter(
      (s) =>
        s.plan.files.includes(file) ||
        users.some((p) => p.path.split("?")[0] === s.plan.path.split("?")[0]),
    );
    for (const test of saveTests)
      if (
        !related.some((s) => test.covers(s.plan)) &&
        !own?.every((t) => t[test.result]?.status === "passed")
      )
        add({
          id: file + "#" + test.id,
          source: "built-in",
          page: users[0]?.path,
          title: test.title,
          status: sends === "yes" ? "not-checked" : "look-at",
          reason:
            sends === "yes"
              ? file +
                " sends data and no scenario " +
                test.missing +
                (own?.some((t) => t[test.result]?.status === "broke")
                  ? ". The built-in check of its form found a problem"
                  : "")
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
  const decide = (): Verdict =>
    plan.inert && items.every((i) => i.status === "look-at")
      ? "SKIPPED"
      : judge(items, checked);
  const result: VerifyResult = {
    schemaVersion: 1,
    dir,
    verdict: decide(),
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
      result.verdict = decide();
    }
  }
  save(join(dir, "result.json"), json(result));
  save(join(dir, "report.html"), renderVerify(result));
  save(join(dir, "timing.json"), json(timing));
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
  /#(?:click-|clicks$|action-|actions$|forms$|dialog-|form-\d|search-\d|offline$|empty$|scroll$|focus$|labels$|contrast$|keyboard$|announced$)/.test(
    id,
  );
const sourceFile = /\.([cm]?[jt]sx?|vue|svelte|astro|html)$/i;
const serverActions = /^(?:\s|\/\/[^\n]*\n|\/\*[^]*?\*\/)*["']use server["']/;
const maxRelated = 3,
  maxClicks = 4,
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
    result: "double",
    title: "Double click on save",
    covers: testsDoubleClick,
    missing: "double-clicks it",
    subject: "a double click",
    next: "Add a scenario in chaos/ with a doubleClick step that expects one request",
  },
  {
    id: "failed-save",
    result: "failed",
    title: "Failed save",
    covers: testsFailedSave,
    missing: "makes that request fail",
    subject: "a failed save",
    next: "Add a scenario in chaos/ that makes the request fail and expects failedSave",
  },
] as const;
const saveFixes: Record<SaveProblem, string> = {
  "false-success": "Show the success message only after the request succeeded.",
  "no-error": "Show an error message when the save fails.",
  "still-loading": "Stop the loading state and show an error message.",
  "lost-text": "Keep what the user entered until the save succeeds.",
  "dead-retry": "Make the retry button send the request again.",
};
type ReadResult = {
  dir?: string;
  slow?: Judged;
  failed?: Judged;
  // The page did not send it again.
  unsent?: boolean;
  problem?: string;
  doubtful?: boolean;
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
  // The page has loaded, so missing controls are not late ones.
  settled = false,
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
    if (settled)
      return {
        status: "look-at",
        reason:
          "The page has text but no buttons, links or fields, so there was nothing to measure",
        evidence,
      };
    else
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
          reason: failure.zero
            ? "The request failed, and the page showed 0 where it usually shows another number, without an error message"
            : "The request failed, and no error message was found",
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

import { readFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "playwright";
import { explore, exploration } from "@frontend-chaos/core";
import {
  compare,
  execute,
  digest,
  json,
  newDir,
  save,
  spec,
  type ProjectConfig,
  type ProgressHandler,
} from "./index.js";

type Trial = Awaited<ReturnType<typeof execute>>;
type Verdict = "pass" | "fail" | "incomplete" | "intermittent";
export function classify(trials: Trial[]): Verdict {
  if (trials.length < 2 || trials.some((t) => t.status === "error"))
    return "incomplete";
  if (trials.every((t) => t.status === "pass")) return "pass";
  const signatures = new Set(
    trials.map((t) =>
      t.status === "fail"
        ? digest([
            t.actual,
            t.issues
              .filter(
                (i) => t.controlPolicy !== "error" || i.severity === "error",
              )
              .map((i) => [i.kind, i.location, i.severity, i.group, i.with])
              .sort(),
          ])
        : t.status,
    ),
  );
  return signatures.size === 1 ? "fail" : "intermittent";
}
export function trialEvidence(trials: Trial[]) {
  const valid = trials.filter((t) => t.status !== "error");
  const controls = valid.filter((t) => t.controlPolicy);
  const keys = controls.map(
    (t) =>
      new Set(
        t.issues
          .filter((i) => i.severity === "error")
          .map((i) => digest([i.kind, i.location, i.group, i.with])),
      ),
  );
  const confirmed =
    trials.length >= 2 && keys.length === trials.length
      ? [...keys[0]].filter((k) => keys.every((set) => set.has(k))).length
      : 0;
  const isolation = valid.flatMap((t) =>
    t.requests.flatMap((r) =>
      r.isolation ? [{ run: t.dir, id: r.id, ...r.isolation }] : [],
    ),
  );
  const blocked = [
    ...new Set(
      trials.flatMap((t) =>
        (t.blocked ?? [])
          .filter((b) => b.impact !== "note")
          .map((b) => b.method + " " + b.target),
      ),
    ),
  ];
  const pageErrors = [...new Set(trials.flatMap((t) => t.pageErrors ?? []))];
  return {
    ...(blocked.length ? { blocked } : {}),
    ...(pageErrors.length ? { pageErrors } : {}),
    ...(controls.length
      ? {
          controls: {
            policy: controls[0].controlPolicy,
            confirmed,
            advisoryObservations: controls.reduce(
              (n, t) =>
                n + t.issues.filter((i) => i.severity === "warning").length,
              0,
            ),
            errorObservations: controls.reduce(
              (n, t) =>
                n + t.issues.filter((i) => i.severity === "error").length,
              0,
            ),
          },
        }
      : {}),
    ...(isolation.length ? { isolation } : {}),
    ...(classify(trials) === "intermittent"
      ? {
          variation:
            trials
              .map(
                (t, i) =>
                  "Attempt " +
                  (i + 1) +
                  " " +
                  t.status +
                  (t.status === "error"
                    ? ""
                    : " (" + t.issues.length + " findings)"),
              )
              .join(", ") +
            (trials.every((t) => t.status === "fail")
              ? ". Failure values or affected targets changed."
              : ". Verdict changed across attempts."),
        }
      : {}),
  };
}
type Options = {
  project?: ProjectConfig;
  progress?: ProgressHandler;
  baseline?: string;
};
type Result = ReturnType<typeof trialEvidence> & {
  label: string;
  status: Verdict;
  runs: string[];
  regression?: string;
  comparison?: string;
  before?: Verdict;
  change?: string;
};
const localRun = /^\.frontend-chaos\/[\w-]+$/;
function read(dir: string, file: string) {
  if (
    !localRun.test(dir) ||
    lstatSync(".frontend-chaos").isSymbolicLink() ||
    !lstatSync(dir).isDirectory() ||
    !lstatSync(join(dir, file)).isFile()
  )
    throw Error("Invalid local evidence");
  return JSON.parse(readFileSync(join(dir, file), "utf8"));
}
export async function campaign(
  browser: Browser,
  origin: string,
  input: unknown,
  { project, progress, baseline }: Options = {},
) {
  const config = exploration.parse(input);
  const { cases, repeat, screenshot } = explore(config);
  if (config.auth)
    project = {
      ...project,
      origin: project?.origin ?? origin,
      storageState: ".frontend-chaos/session/state.json",
    };
  const fingerprint = digest({
    session: project?.storageState,
    origin,
    cases,
    repeat,
    screenshot,
    browser: browser.version(),
  });
  const previous: Result[] = [];
  const targets: string[][] = [];
  if (baseline) {
    const old = read(baseline, "campaign.json");
    if (
      old.schemaVersion !== 1 ||
      old.fingerprint !== fingerprint ||
      old.results?.length !== cases.length
    )
      throw Error("Baseline must match origin, browser and complete plan");
    for (const [i, { scenario }] of cases.entries()) {
      const prior = old.results[i];
      if (
        !Array.isArray(prior.runs) ||
        prior.runs.length !== repeat ||
        new Set(prior.runs).size !== repeat
      )
        throw Error("Missing baseline repeats");
      const trials = prior.runs.map((dir: string) => {
        const report = read(dir, "report.json");
        if (
          report.dir !== dir ||
          report.origin !== origin ||
          report.browser !== browser.version() ||
          report.fingerprint !== digest(scenario) ||
          digest(read(dir, "scenario.json")) !== report.fingerprint
        )
          throw Error("Baseline evidence changed");
        return report;
      });
      const assertion = scenario.expect;
      targets.push(
        trials.flatMap((t: Trial) =>
          t.status === "fail" && "maxControlIssues" in assertion
            ? t.issues.flatMap((issue) =>
                issue.location &&
                (assertion.minSeverity !== "error" ||
                  issue.severity === "error")
                  ? [issue.location]
                  : [],
              )
            : [],
        ),
      );
      previous.push({
        label: prior.label,
        runs: prior.runs,
        status: classify(trials),
      });
    }
  }
  const dir = newDir("explore"),
    results: Result[] = [];
  const total = cases.length * repeat;
  save(join(dir, "plan.json"), json(config));
  for (const [i, { label, scenario }] of cases.entries()) {
    const trials: Trial[] = [];
    for (let attempt = 1; attempt <= repeat; attempt++) {
      await progress?.({
        dir,
        check: scenario.name,
        completed: i * repeat + attempt - 1,
        total,
        attempt,
      });
      trials.push(
        await execute(browser, origin, scenario, {
          project,
          // One image is enough for a repeated failure, plus one after a repair.
          screenshot:
            screenshot || (attempt === 1 && previous[i]?.status === "fail"),
          captureOnFailure: attempt === 1,
        }),
      );
    }
    const status = classify(trials);
    const row: Result = {
      ...trialEvidence(trials),
      label,
      status,
      runs: trials.map((r) => r.dir),
    };
    const old = previous[i];
    if (old) {
      if (
        old.status === "fail" &&
        status === "pass" &&
        trials.some(
          (t) =>
            t.status === "pass" &&
            targets[i].some((id) => !t.measuredControls?.includes(id)),
        )
      ) {
        row.status = "incomplete";
        row.variation =
          "A previously failing control was not measured in every repeat.";
      }
      row.before = old.status;
      row.change =
        old.status === "fail" && row.status === "pass"
          ? "fixed"
          : old.status === "pass" && status === "fail"
            ? "regressed"
            : old.status + " → " + row.status;
      if (old.status !== "pass" || status !== "pass")
        row.comparison = compare(old.runs[0], row.runs[0]).file;
    }
    if (status === "fail" || row.change === "fixed") {
      row.regression = join(dir, scenario.name + ".spec.mjs");
      save(row.regression, spec(scenario, true, !!project?.storageState));
    }
    results.push(row);
  }
  const fixed = results.filter((r) => r.change === "fixed").length;
  const clean = results.every((r) => r.status === "pass");
  const verified =
    !!baseline &&
    fixed > 0 &&
    clean &&
    previous.every((r) => r.status === "pass" || r.status === "fail");
  const status = results.some(
    (r) => r.status === "incomplete" || r.status === "intermittent",
  )
    ? "incomplete"
    : !clean
      ? "fail"
      : baseline && !verified
        ? "unverified"
        : "pass";
  const result = {
    schemaVersion: 1,
    dir,
    baseline,
    fingerprint,
    status,
    verified,
    fixed,
    total,
    results,
  };
  save(join(dir, "campaign.json"), json(result));
  await progress?.({ dir, check: status, completed: total, total, attempt: 0 });
  return result;
}

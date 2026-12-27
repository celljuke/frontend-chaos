import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import type { VerifyInput } from "@frontend-chaos/core";
import {
  approveChecklist,
  checklistDigest,
  checklistFile,
  checklistText,
  exitCode,
  isApproved,
  json,
  planVerify,
  shortFiles,
  readableVerify,
  readChecklist,
  launchBrowser,
  parseBrowser,
  readProject,
  readResult,
  verifyChange,
} from "@frontend-chaos/reporter";
import { guessProject, scanProgress } from "./scan.js";

const single = [
  "base",
  "ready",
  "error-marker",
  "loading",
  "checklist",
  "max-pages",
  "max-reads",
  "from",
  "origin",
  "storage-state",
  "browser",
];
export async function verify(args: string[]) {
  const flags = new Map<string, string>();
  const paths: string[] = [],
    scenarios: string[] = [],
    optionalReads: string[] = [];
  let previous: string | undefined;
  for (const arg of args) {
    if (!arg.startsWith("--")) {
      if (/^(?:\.frontend-chaos\/)?verify-[\w-]+$/.test(arg)) {
        if (previous) throw Error("Supply one earlier result.");
        previous = arg.startsWith("verify-") ? ".frontend-chaos/" + arg : arg;
      } else if (arg.startsWith("/")) paths.push(arg);
      else
        throw Error(
          "Expected a page such as /orders, or an earlier verify-ID. Got " +
            arg,
        );
      continue;
    }
    const [key, ...rest] = arg.slice(2).split("=");
    const value = rest.join("=");
    if (key === "scenario" && value) scenarios.push(value);
    else if (key === "optional-read" && value) optionalReads.push(value);
    else if (
      flags.has(key) ||
      !(
        ([
          "auth",
          "json",
          "plan",
          "strict",
          "only",
          "no-clicks",
          "no-accessibility",
        ].includes(key) &&
          !rest.length) ||
        (single.includes(key) && value)
      )
    )
      throw Error("Invalid or duplicate option --" + key);
    else flags.set(key, value);
  }
  const opt = (key: string) => flags.get(key);
  const perPage = {
    ready: opt("ready"),
    loading: opt("loading"),
    errorMarker: opt("error-marker"),
    auth: flags.has("auth") || undefined,
    optionalReads: optionalReads.length ? optionalReads : undefined,
  };
  const hasPageOptions = Object.values(perPage).some((v) => v !== undefined);
  if (hasPageOptions && !paths.length)
    throw Error(
      "Page options need a page, for example verify /orders --ready=SELECTOR.",
    );
  if (flags.has("only") && !paths.length && !previous && !opt("from"))
    throw Error("--only needs a page, for example verify /orders --only.");
  let input: VerifyInput;
  if (previous || opt("from")) {
    if (previous && opt("from")) throw Error("Choose one saved plan.");
    if (previous) readResult(previous);
    const saved = JSON.parse(
      readFileSync(previous ? previous + "/plan.json" : opt("from")!, "utf8"),
    ) as VerifyInput;
    // Adding evidence is fine. Dropping an earlier page or test is not possible here.
    input = {
      ...saved,
      pages: [
        ...(saved.pages ?? []).filter((p) => !paths.includes(p.path)),
        ...paths.map((path) => ({
          ...(saved.pages ?? []).find((p) => p.path === path),
          path,
          ...Object.fromEntries(
            Object.entries(perPage).filter(([, v]) => v !== undefined),
          ),
        })),
      ],
      scenarios: [...(saved.scenarios ?? []), ...scenarios],
    };
  } else
    input = { pages: paths.map((path) => ({ path, ...perPage })), scenarios };
  if (opt("base")) input.base = opt("base");
  if (opt("checklist")) input.checklist = opt("checklist");
  if (opt("max-pages")) input.maxPages = Number(opt("max-pages"));
  if (flags.has("strict")) input.strict = true;
  if (flags.has("only")) input.only = true;
  if (flags.has("no-clicks")) input.clicks = false;
  if (flags.has("no-accessibility")) input.accessibility = false;
  if (opt("browser")) input.browser = parseBrowser(opt("browser"));
  if (opt("max-reads")) input.maxReads = Number(opt("max-reads"));

  const current = readProject();
  if (
    current &&
    opt("origin") &&
    new URL(current.origin).origin !== opt("origin")
  )
    throw Error("Origin differs from frontend-chaos.config.ts");
  const config = current ?? guessProject(opt("origin"));
  if (opt("storage-state")) {
    if (flags.has("auth") || config.storageState)
      throw Error("Choose only one session source.");
    config.storageState = opt("storage-state");
  }
  if (flags.has("plan")) {
    const { pages, dynamic, unmapped, ignored, skipped, change } = planVerify(
      input,
      config,
    );
    return console.log(
      json({
        origin: config.origin,
        base: change.base,
        pages: pages.map(({ path, files }) => shortFiles({ path, files })),
        needAddress: dynamic.map(shortFiles),
        skipped,
        unmapped,
        ignored,
      }),
    );
  }
  const browser = await launchBrowser(undefined, input.browser);
  try {
    const result = await verifyChange(browser, config, input, {
      previous,
      progress: scanProgress,
    });
    console.log(flags.has("json") ? json(result) : readableVerify(result));
    process.exitCode = exitCode[result.verdict];
  } finally {
    await browser.close();
  }
}
export async function checklist(args: string[]) {
  const [action = "show", file = checklistFile, ...rest] = args;
  if (!["show", "approve"].includes(action) || rest.length)
    throw Error(
      "Use checklist show or checklist approve, with an optional file.",
    );
  const list = readChecklist(file);
  if (!list) throw Error("No checklist at " + file);
  console.log(checklistText(list));
  if (action === "show")
    return console.log(isApproved(list) ? "\nApproved" : "\nNot approved");
  if (isApproved(list)) return console.log("\nAlready approved");
  // The person who asked for the change approves it, so a script cannot.
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw Error(
      "Approval needs a person at a terminal. Ask the developer to run this command.",
    );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(
      "\nDoes this list describe what you asked for? [y/N] ",
    );
    if (!/^y(es)?$/i.test(answer.trim())) return console.log("Not approved.");
  } finally {
    rl.close();
  }
  approveChecklist(checklistDigest(list), file);
  console.log("Approved.");
}

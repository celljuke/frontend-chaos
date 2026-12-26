import { existsSync, readFileSync } from "node:fs";
import { planScan } from "@frontend-chaos/core";
import {
  scan,
  readableScan,
  json,
  launchBrowser,
  parseBrowser,
  readProject,
  scanProject,
  type ProjectConfig,
} from "@frontend-chaos/reporter";
import { discover } from "./workspace.js";
import { login, logout } from "./login.js";

export const scanProgress: import("@frontend-chaos/reporter").ProgressHandler =
  (event) => {
    console.error(
      "[" +
        event.completed +
        "/" +
        event.total +
        " complete] " +
        event.check +
        (event.attempt > 1 ? " · attempt " + event.attempt : "") +
        " · " +
        event.dir,
    );
  };

export function guessProject(origin?: string): ProjectConfig {
  const app = existsSync("package.json") ? discover() : undefined;
  return {
    origin:
      origin ??
      (app ? app.scheme + "://localhost:" + app.port : "http://localhost:3000"),
    nextDebug: app?.framework === "Next.js",
  };
}
export async function workflow(command: string, args: string[]) {
  if (command === "logout") {
    if (args.length) throw Error("logout takes no arguments");
    return logout();
  }
  if (args.includes("--changed")) {
    const plan = (await import("./review.js")).changedRoutes();
    console.log(json(plan));
    if (args.includes("--plan")) return;
    // Nothing tested is not a pass. This matches an empty suite selection.
    if (!plan.routes.length) {
      console.error(
        "No page checked. Changed files did not map to a route. Pass a path, for example frontend-chaos scan /orders.",
      );
      process.exitCode = 2;
      return;
    }
    if (plan.unmapped.length || plan.truncated || plan.routes.length > 10)
      console.error(
        "Partial coverage. " +
          plan.unmapped.length +
          " changed files were not mapped and " +
          Math.max(0, plan.routes.length - 10) +
          " routes were skipped.",
      );
    const codes: number[] = [];
    for (const route of plan.routes.slice(0, 10)) {
      await workflow("scan", [route, ...args.filter((a) => a !== "--changed")]);
      codes.push(Number(process.exitCode ?? 0));
    }
    // A confirmed defect outranks a route that could not be checked.
    process.exitCode = codes.includes(1) ? 1 : Math.max(...codes);
    return;
  }
  const flags = new Map<string, string>();
  const masks: string[] = [];
  let route: string | undefined;
  for (const arg of args) {
    if (!arg.startsWith("--")) {
      if (route !== undefined) throw Error("Supply one path, e.g. /cases");
      route = arg;
      continue;
    }
    if (arg.startsWith("--mask=")) {
      masks.push(arg.slice(7));
      continue;
    }
    const [key, ...parts] = arg.slice(2).split("=");
    const bool =
      command === "login"
        ? ["replace", "manual"]
        : [
            "auth",
            "screenshot",
            "screenshots",
            "keyboard",
            "virtualized",
            "window-screenshots",
            "controls-only",
            "json",
            "plan",
          ];
    const values =
      command === "login"
        ? ["origin", "ready", "verify"]
        : [
            "origin",
            "ready",
            "depth",
            "height",
            "max-probes",
            "ready-failure-limit",
            "repeat",
            "max-rows",
            "fault",
            "failures",
            "loading",
            "error-marker",
            "profiles",
            "widths",
            "trpc",
            "graphql",
            "api",
            "endpoint",
            "expect",
            "text",
            "timeout",
            "slow",
            "from",
            "compare",
            "storage-state",
            "browser",
          ];
    if (
      flags.has(key) ||
      !(
        (bool.includes(key) && !parts.length) ||
        (values.includes(key) && parts.length && parts.join("="))
      )
    )
      throw Error("Invalid or duplicate option --" + key);
    flags.set(key, parts.join("="));
  }
  const opt = (key: string) => flags.get(key);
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
  const path = route ?? current?.startPath ?? "/";
  if (command === "login") {
    if (masks.length) throw Error("login does not accept masks");
    return login(
      config,
      path,
      flags.has("replace"),
      opt("ready"),
      opt("verify"),
      flags.has("manual"),
    );
  }
  if (
    opt("from") &&
    (route ||
      masks.length ||
      [...flags.keys()].some(
        (k) =>
          ![
            "from",
            "origin",
            "json",
            "plan",
            "storage-state",
            "compare",
            "browser",
          ].includes(k),
      ))
  )
    throw Error("Use scan --from=plan.json without scenario overrides.");
  const raw = opt("from")
    ? JSON.parse(readFileSync(opt("from")!, "utf8"))
    : {
        path,
        ready: opt("ready"),
        auth: flags.has("auth"),
        screenshot:
          flags.has("screenshot") ||
          flags.has("screenshots") ||
          flags.has("controls-only") ||
          undefined,
        depth: opt("depth"),
        height: opt("height") ? Number(opt("height")) : undefined,
        readyFailureLimit: opt("ready-failure-limit")
          ? Number(opt("ready-failure-limit"))
          : undefined,
        maxProbes: opt("max-probes") ? Number(opt("max-probes")) : undefined,
        repeat: opt("repeat") ? Number(opt("repeat")) : undefined,
        keyboard: flags.has("keyboard"),
        virtualized: flags.has("virtualized"),
        windowScreenshots: flags.has("window-screenshots") || undefined,
        controlsOnly: flags.has("controls-only"),
        maxRows: opt("max-rows") ? Number(opt("max-rows")) : undefined,
        fault: opt("fault"),
        failures: opt("failures") ? Number(opt("failures")) : undefined,
        loading: opt("loading"),
        errorMarker: opt("error-marker"),
        mask: masks,
        widths:
          opt("widths") === "auto"
            ? "auto"
            : opt("widths")?.split(",").map(Number),
        profiles: opt("profiles")?.split(","),
        slowMs: opt("slow") ? Number(opt("slow")) : undefined,
        timeoutMs: opt("timeout") ? Number(opt("timeout")) : undefined,
        trpc: opt("trpc"),
        graphql: opt("graphql"),
        api: opt("api"),
        endpoint: opt("endpoint"),
        expect: opt("expect"),
        text: opt("text"),
      };
  const { input } = planScan(raw);
  const engine = parseBrowser(opt("browser"));
  if (flags.has("plan")) {
    if (opt("compare")) throw Error("Use --compare when executing a scan.");
    if (opt("storage-state"))
      throw Error(
        "Keep session paths out of plans. Pass --storage-state only at execution.",
      );
    return console.log(json(input));
  }
  await scanProject(config, input);
  if (config.screenshots === "off" && input.screenshot)
    console.error(
      'No images will be saved. screenshots is "off" in frontend-chaos.config.ts.',
    );
  const browser = await launchBrowser(undefined, engine);
  try {
    const report = await scan(
      browser,
      config,
      input,
      opt("compare"),
      scanProgress,
    );
    console.log(flags.has("json") ? json(report) : readableScan(report));
    process.exitCode =
      report.status === "incomplete"
        ? 2
        : report.status === "confirmed"
          ? 1
          : 0;
  } finally {
    await browser.close();
  }
}

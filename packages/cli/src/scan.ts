import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { planScan } from "@frontend-chaos/core";
import {
  scan,
  readableScan,
  json,
  readProject,
  scanProject,
} from "@frontend-chaos/reporter";
import { discover } from "./workspace.js";
import { login, logout } from "./login.js";

export async function workflow(command: string, args: string[]) {
  if (command === "logout") {
    if (args.length) throw Error("logout takes no arguments");
    return logout();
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
        ? ["replace"]
        : ["auth", "screenshot", "json", "plan"];
    const values =
      command === "login"
        ? ["origin", "ready"]
        : [
            "origin",
            "ready",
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
  const app = !current && existsSync("package.json") ? discover() : undefined;
  const config = current ?? {
    origin:
      opt("origin") ??
      (app ? app.scheme + "://localhost:" + app.port : "http://localhost:3000"),
    nextDebug: app?.framework === "Next.js",
  };
  if (opt("storage-state")) {
    if (flags.has("auth") || config.storageState)
      throw Error("Choose only one session source.");
    config.storageState = opt("storage-state");
  }
  const path = route ?? current?.startPath ?? "/";
  if (command === "login") {
    if (masks.length) throw Error("login does not accept masks");
    return login(config, path, flags.has("replace"), opt("ready"));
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
        screenshot: flags.has("screenshot"),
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
  if (flags.has("plan")) {
    if (opt("compare")) throw Error("Use --compare when executing a scan.");
    if (opt("storage-state"))
      throw Error(
        "Keep session paths out of plans. Pass --storage-state only at execution.",
      );
    return console.log(json(input));
  }
  await scanProject(config, input);
  const browser = await chromium.launch();
  try {
    const report = await scan(browser, config, input, opt("compare"));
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

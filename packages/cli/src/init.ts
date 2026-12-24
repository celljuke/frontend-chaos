import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  appendFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import {
  readProject,
  verifyProject,
  configFile,
  type ProjectConfig,
} from "@frontend-chaos/reporter";
import { discover } from "./workspace.js";
import { parseScenario } from "@frontend-chaos/core";
import {
  all,
  clients,
  type Client,
  skillTargets,
  installSkill,
  configuration,
  checkPath,
} from "./setup-files.js";

import { cursorSetup, cursorMode } from "./cursor.js";
import { stopHookMode, stopHookSetup } from "./stop-setup.js";
import { apply } from "./sync.js";
const help = `frontend-chaos init [--cursor-mode=natural|explicit|automatic] [--stop-hook=on|off] [--yes] [--dry-run] [--agent=claude,cursor,codex|all]
  [--app=apps/web] [--write-config] [--next-debug|--no-next-debug] [--ca=local.crt] [--storage-state=auth.json]
  [--origin=http://localhost:3000] [--skip-browser] [--no-mcp]
Run in an app with package.json. Review changes before confirming.
For skills only use frontend-chaos init claude | cursor | codex | agents | all`;

export function select(value: string): Client[] {
  if (value === "all") return all;
  const selected = value.split(",").map((x) => (x === "agents" ? "codex" : x));
  if (!selected.every((x) => all.includes(x as Client))) throw Error(help);
  return [...new Set(selected)] as Client[];
}
function detect() {
  const markers = {
    claude: ["CLAUDE.md", ".claude"],
    cursor: [".cursor", ".cursorrules"],
    codex: ["AGENTS.md", ".codex", ".agents"],
  };
  const found = all.filter(
    (c) =>
      markers[c].some((p) => existsSync(p)) ||
      existsSync(join(homedir(), "." + c)),
  );
  return found.length ? found : ["codex" as const];
}
export function project() {
  if (!existsSync("package.json"))
    throw Error(
      "Run init in the app directory containing package.json. For skills only use init all.",
    );
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  if (pkg.name === "frontend-chaos")
    throw Error(
      "Run init in your frontend app. Run pnpm demo in the library checkout.",
    );
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const manager =
    String(pkg.packageManager ?? "").split("@")[0] ||
    (existsSync("pnpm-lock.yaml")
      ? "pnpm"
      : existsSync("yarn.lock")
        ? "yarn"
        : existsSync("bun.lock") || existsSync("bun.lockb")
          ? "bun"
          : "npm");
  return { manager, declared: !!deps["frontend-chaos"] };
}
export function addDependency(manager: string, version: string) {
  const pkg = "frontend-chaos@" + version;
  const args =
    manager === "npm"
      ? ["install", "--save-dev", "--save-exact", "--ignore-scripts", pkg]
      : [
          "add",
          ...(existsSync("pnpm-workspace.yaml") ? ["-w"] : []),
          "-D",
          "-E",
          "--ignore-scripts",
          pkg,
        ];
  if (
    !/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(version) ||
    !["npm", "pnpm"].includes(manager)
  )
    throw Error(
      "Install " + pkg + " using your package manager, then rerun init.",
    );
  execFileSync(manager, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}
function starter(name: string, width: number, stress: boolean, path = "/") {
  const input = {
    name,
    path,
    steps: [
      { op: "viewport", width, height: 800 },
      ...(stress
        ? [{ op: "stress", selector: "body", profile: "expand" }]
        : []),
    ],
    expect: { selector: "body", maxIssues: 0 },
  };
  parseScenario(input);
  return {
    file: "chaos/" + name + ".json",
    body: JSON.stringify(input, null, 2) + "\n",
  };
}
export async function initialize(root: string, args: string[]) {
  if (args.includes("--help") || args.includes("-h")) return console.log(help);
  if (args.length === 1 && !args[0].startsWith("-")) {
    for (const c of select(args[0]))
      for (const [i, target] of skillTargets(c).entries())
        installSkill(root, target, args[0] !== "all" && i === 0);
    return;
  }
  for (const a of args)
    if (
      ![
        "--yes",
        "-y",
        "--dry-run",
        "--no-mcp",
        "--skip-browser",
        "--write-config",
        "--next-debug",
        "--no-next-debug",
      ].includes(a) &&
      !/^--(agent|cursor-mode|stop-hook|origin|app|ca|storage-state|start-path)=.+$/.test(
        a,
      )
    )
      throw Error(help);
  const option = (key: string) =>
    args.find((a) => a.startsWith("--" + key + "="))?.slice(key.length + 3);
  if (args.includes("--next-debug") && args.includes("--no-next-debug"))
    throw Error("Choose only one Next.js debug setting");
  const current = readProject();
  if (
    current &&
    (args.includes("--next-debug") ||
      args.includes("--no-next-debug") ||
      ["app", "origin", "ca", "storage-state", "start-path"].some(
        (k) => option(k) !== undefined,
      ))
  )
    throw Error(
      "Edit " + configFile + " directly. Existing settings are preserved.",
    );
  const app = { ...project(), ...discover(current?.app ?? option("app")) };
  const config: ProjectConfig = current ?? {
    origin: option("origin") ?? app.scheme + "://localhost:" + app.port,
    app: app.dir === "." ? undefined : app.dir,
    caFile: option("ca"),
    storageState: option("storage-state"),
    nextDebug: args.includes("--no-next-debug")
      ? false
      : args.includes("--next-debug") ||
        app.framework === "Next.js" ||
        undefined,
    startPath: option("start-path"),
  };
  const { origin } = await verifyProject(config);
  const writeConfig =
    !current &&
    (args.includes("--write-config") ||
      !!option("origin") ||
      app.dir !== "." ||
      !!config.caFile ||
      config.nextDebug !== undefined ||
      !!config.storageState ||
      !!config.startPath ||
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname));
  if (writeConfig) checkPath(configFile);
  const requested = option("agent");
  const selected = requested
    ? select(requested)
    : option("cursor-mode")
      ? select("cursor")
      : detect();
  const version: string = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  ).version;
  const local = "node_modules/frontend-chaos";
  const installed = existsSync(local + "/src/cli.js");
  if (
    installed &&
    JSON.parse(readFileSync(local + "/package.json", "utf8")).version !==
      version
  )
    throw Error(
      "Another version is installed. Update frontend-chaos in your app first.",
    );
  if (!installed && app.declared)
    throw Error("Restore the app dependencies first, then rerun init.");
  const mode = cursorMode(args, selected);
  const integration = selected.includes("cursor")
    ? cursorSetup(mode)
    : undefined;
  const stopMode = stopHookMode(args, selected);
  const stopEdits = stopMode
    ? selected.flatMap((c) => stopHookSetup(c, stopMode))
    : [];
  const paths = selected.flatMap(skillTargets);
  const plans = [
    starter("mobile-layout", 375, false, config.startPath),
    starter("long-labels", 1280, true, config.startPath),
  ];
  for (const f of [...paths, ...plans.map((p) => p.file), ".gitignore"])
    checkPath(f);
  const configs = args.includes("--no-mcp")
    ? []
    : selected.map((c) => {
        const edit = configuration(c, origin);
        if (!edit)
          console.log(
            "Keeping existing frontend-chaos MCP entry in " +
              clients[c].config +
              " (check its origin)",
          );
        return edit;
      });
  const ignored = existsSync(".gitignore")
    ? readFileSync(".gitignore", "utf8")
    : "";
  const addIgnore = !/^\/?\.frontend-chaos\/?\s*$/m.test(ignored);
  const browser = !args.includes("--skip-browser");
  console.log(
    [
      "Frontend Chaos " +
        version +
        " · " +
        app.framework +
        " · " +
        app.manager +
        " · " +
        app.dir,
      "Target " +
        origin +
        (current ? " (project config)" : " (override with --origin=URL)"),
      ...(writeConfig ? ["Create " + configFile] : []),
      ...(config.nextDebug ? ["Receive local Next.js React debug frames"] : []),
      ...(config.caFile ? ["Use project CA " + config.caFile] : []),
      ...(config.storageState
        ? [
            "Use saved browser state from " +
              config.storageState +
              " for this project origin",
          ]
        : []),
      installed
        ? "Use local package"
        : "Add frontend-chaos@" + version + " as a dev dependency",
      "Skills for " + selected.map((c) => clients[c].name).join(", "),
      ...(integration
        ? [
            integration.custom
              ? "Preserve customized Cursor rule"
              : "Cursor mode " + integration.mode,
            ...integration.edits.map((e) => "Configure " + e.file),
          ]
        : []),
      ...stopEdits.map(
        (e) => "Turn verify stop hook " + stopMode + " in " + e.file,
      ),
      ...configs.flatMap((c) => (c ? ["Configure " + c.file] : [])),
      ...plans.map((p) => (existsSync(p.file) ? "Keep " : "Create ") + p.file),
      ...(addIgnore ? ["Ignore .frontend-chaos/ in Git"] : []),
      ...(browser ? ["Install Playwright Chromium if missing"] : []),
    ].join("\n"),
  );
  if (args.includes("--dry-run")) return;
  if (!args.includes("--yes") && !args.includes("-y")) {
    if (!process.stdin.isTTY)
      throw Error("Review the plan and pass --yes to apply it.");
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      if (!/^y(es)?$/i.test((await rl.question("Apply setup? [y/N] ")).trim()))
        return console.log("Cancelled.");
    } finally {
      rl.close();
    }
  }
  if (!installed) addDependency(app.manager, version);
  if (!existsSync(local + "/src/cli.js"))
    throw Error(
      "Expected a local node_modules install. Check workspace hoisting or Plug'n'Play.",
    );
  if (browser) {
    const pw = dirname(
      createRequire(import.meta.url).resolve("playwright/package.json"),
    );
    execFileSync(
      process.execPath,
      [join(pw, "cli.js"), "install", "chromium"],
      { stdio: "inherit" },
    );
  }
  if (writeConfig)
    writeFileSync(
      configFile,
      "export default " + JSON.stringify(config, null, 2) + ";\n",
      { flag: "wx", mode: 0o600 },
    );
  for (const path of paths) installSkill(root, path, false);
  if (integration) apply(integration.edits);
  apply(stopEdits);
  for (const edit of configs) {
    if (!edit) continue;
    const { file, before, after } = edit;
    checkPath(file);
    mkdirSync(dirname(file), { recursive: true });
    if (before !== undefined && readFileSync(file, "utf8") !== before)
      throw Error(file + " changed. Rerun init.");
    writeFileSync(file, after, {
      flag: before === undefined ? "wx" : "w",
      mode: 0o600,
    });
  }
  for (const { file, body } of plans) {
    checkPath(file);
    if (existsSync(file)) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body, { flag: "wx" });
  }
  if (addIgnore) {
    checkPath(".gitignore");
    appendFileSync(
      ".gitignore",
      (ignored && !ignored.endsWith("\n") ? "\n" : "") + ".frontend-chaos/\n",
    );
  }
  console.log(
    "Setup complete. Start your app at " +
      origin +
      " and run:\nnpx frontend-chaos scan " +
      (config.startPath ?? "/") +
      "\nReload your editor and approve any new MCP server. Review layout warnings visually.",
  );
}
